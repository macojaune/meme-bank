import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Job } from 'bullmq'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import User from '#models/user'
import { fingerprintFile, rememberEdit } from '#services/zikak/ledger'
import Video from '#models/video'
import VideoEdit from '#models/video_edit'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { canManageVideo, coverVersion, mediaVersion } from '#services/video_access'
import { excerptTranscript } from '#services/remix_transcription'
import { extractThumbnail, reachesSourceEnd, videoDuration } from '#services/video_media'
import { enqueueVideoJob } from '#services/video_processing_queue'
import { downloadSource, extract, InvalidRemix, uploadOutput } from '#services/video_render'
import { uploadThumbnail, videoDisk } from '#services/video_storage'
import type { JobData, JobResult } from './types.js'

function processingError(edit: VideoEdit) {
  return edit.coverOnly
    ? 'Impossible d’enregistrer la couverture. Réessaie.'
    : 'Le montage a échoué. La vidéo a été conservée.'
}

async function claim(id: string, token: string) {
  return db.transaction(async (client) => {
    const edit = await VideoEdit.query({ client }).where('id', id).forUpdate().first()
    if (!edit || edit.status === 'ready' || edit.status === 'failed') return null
    const previous = edit.processingToken
    await edit.merge({ status: 'processing', processingToken: token, error: null }).save()
    return { edit, previous }
  })
}

async function source(edit: VideoEdit, client?: TransactionClientContract) {
  const query = Video.query({ client }).where('id', edit.videoId)
  if (client) query.forUpdate()
  const video = await query.first()
  const user = edit.requesterId && (await User.find(edit.requesterId, { client }))
  if (
    !video ||
    !user ||
    !canManageVideo(video, user) ||
    video.skipAutoTranscription !== edit.privateDisk ||
    (edit.coverOnly ? coverVersion(video) : mediaVersion(video)) !== edit.sourceVersion
  ) {
    throw new InvalidRemix('La vidéo a changé ou n’est plus disponible. Rouvre sa fiche.')
  }
  return video
}

function paths({ id, coverOnly }: VideoEdit, token: string) {
  return {
    filePath: `videos/edits/${id}-${token}.mp4`,
    thumbnailPath: `thumbnails/${coverOnly ? 'covers' : 'edits'}/${id}-${token}.jpg`,
  }
}

function discardAttempt(edit: VideoEdit, token: string) {
  const { filePath, thumbnailPath } = paths(edit, token)
  return discard(edit.privateDisk, {
    filePath: edit.coverOnly ? undefined : filePath,
    thumbnailPath,
  })
}

async function discard(
  privateDisk: boolean,
  files: Partial<Pick<Video, 'filePath' | 'thumbnailPath'>>
) {
  for (const key of [files.filePath, files.thumbnailPath]) {
    if (!key || !/^(videos|thumbnails)\/[\w./-]+$/.test(key) || key.includes('..')) continue
    try {
      // The commit may have succeeded even if its acknowledgement was lost.
      const attached = await Video.query()
        .where('file_path', key)
        .orWhere('thumbnail_path', key)
        .first()
      if (!attached) await videoDisk(privateDisk).delete(key)
    } catch (err) {
      logger.warn({ err, key }, 'Could not remove unused edit asset')
    }
  }
}

// Keep corrections intact for spatial changes. For a cut, retain the previous
// revision as history, never as searchable speech from outside the excerpt.
async function updateTranscript(
  edit: VideoEdit,
  fullLength: boolean,
  client: TransactionClientContract
) {
  const current = await VideoTranscription.query({ client })
    .where({ videoId: edit.videoId, isCurrent: true })
    .first()
  if (!current || current.status === TranscriptionStatus.FAILED) return true
  if (fullLength) return false
  const retained = excerptTranscript(current, edit.startMs, edit.endMs)
  await current.merge({ isCurrent: false }).save()
  await VideoTranscription.create(
    {
      videoId: edit.videoId,
      revisionNumber: current.revisionNumber + 1,
      isCurrent: true,
      status: retained ? TranscriptionStatus.AUTO_GENERATED : TranscriptionStatus.FAILED,
      transcriptionText: retained?.text ?? '',
      language: current.language,
      segmentsJson: retained?.segments ? JSON.stringify(retained.segments) : null,
      pointsAwarded: 0,
      generatedAt: DateTime.now(),
    },
    { client }
  )
  return !retained
}

async function replace(
  edit: VideoEdit,
  token: string,
  render: { durationSeconds: number; fullLength: boolean; before: string; after: string } | null
) {
  return db.transaction(async (client) => {
    const video = await source(edit, client)
    const locked = await VideoEdit.query({ client })
      .where({ id: edit.id, status: 'processing', processingToken: token })
      .forUpdate()
      .first()
    if (!locked) return null
    const files = paths(locked, token)
    const old = {
      filePath: render ? video.filePath : undefined,
      thumbnailPath: video.thumbnailPath,
    }
    if (!render && !locked.coverOnly) throw new Error('Missing video render')
    const needsTranscript = render && (await updateTranscript(locked, render.fullLength, client))
    if (render) {
      await rememberEdit(client, video, render.before, render.after)
      await video.merge({ ...files, durationSeconds: render.durationSeconds }).save()
    } else await video.merge({ thumbnailPath: files.thumbnailPath }).save()
    await locked
      .merge({ outputPath: video.filePath, status: 'ready', processingToken: null })
      .save()
    return { old, transcribe: needsTranscript && (!edit.privateDisk || !!video.remixedFromVideoId) }
  })
}

export async function processVideoEdit(id: string, job: Job<JobData>): Promise<JobResult> {
  const token = randomUUID()
  const claimed = await claim(id, token)
  if (!claimed) return { success: true }
  const { edit, previous } = claimed
  const files = paths(edit, token)
  let directory: string | undefined
  let pending = false
  try {
    if (previous) await discardAttempt(edit, previous)
    const video = await source(edit)
    directory = await mkdtemp(join(tmpdir(), 'memebank-edit-'))
    const input = join(directory, 'source')
    const output = join(directory, 'output.mp4')
    await downloadSource(video, input)
    const disk = videoDisk(edit.privateDisk)
    let render = null
    let jpeg: Buffer
    if (edit.coverOnly) {
      // Read the original frame directly. No video encoder, MP4 write or transcription.
      const duration = await videoDuration(input)
      if (
        edit.coverMs === null ||
        edit.coverMs < 0 ||
        edit.coverMs >= Math.round(duration * 1000)
      ) {
        throw new InvalidRemix('Choisis une image dans la vidéo.')
      }
      jpeg = await extractThumbnail(input, duration, edit.coverMs / 1000)
    } else {
      const { size, duration, durationSeconds } = await extract(edit, input, output, true)
      const fullLength = edit.startMs === 0 && (await reachesSourceEnd(input, edit.endMs))
      render = {
        durationSeconds,
        fullLength,
        before: await fingerprintFile(input),
        after: await fingerprintFile(output),
      }
      jpeg = await extractThumbnail(
        output,
        duration,
        edit.coverMs === null ? undefined : (edit.coverMs - edit.startMs) / 1000
      )
      pending = true
      await uploadOutput(files.filePath, output, size, edit.privateDisk)
      const stored = await disk.getMetaData(files.filePath)
      if (stored.contentLength !== size) throw new Error('Edit storage verification failed')
    }
    pending = true
    await uploadThumbnail(files.thumbnailPath, jpeg, edit.privateDisk)
    const result = await replace(edit, token, render)
    if (!result) return { success: false }
    pending = false
    await discard(edit.privateDisk, result.old)
    if (result.transcribe) {
      await enqueueVideoJob(
        'transcription',
        { videoId: edit.videoId, filePath: files.filePath },
        'edit-transcription-' + id
      ).catch((err) => logger.warn({ err, id }, 'Could not queue edit transcription'))
    }
    return { success: true }
  } catch (err) {
    const invalid = err instanceof InvalidRemix
    const retry = !invalid && job.attemptsMade + 1 < (job.opts.attempts ?? 1)
    const error = invalid ? err.message : processingError(edit)
    await VideoEdit.query()
      .where({ id, status: 'processing', processingToken: token })
      .update({
        status: retry ? 'queued' : 'failed',
        error: retry ? null : error,
        processingToken: retry ? token : null,
      })
    if (!invalid) throw err
    return { success: false, error }
  } finally {
    if (pending) await discardAttempt(edit, token)
    if (directory)
      await rm(directory, { force: true, recursive: true }).catch((err) =>
        logger.warn({ err, id }, 'Edit temporary cleanup failed')
      )
  }
}

export async function recordExhaustedEdit(id: string) {
  const abandoned = await db.transaction(async (client) => {
    const edit = await VideoEdit.query({ client }).where('id', id).forUpdate().first()
    if (!edit || edit.status === 'ready' || edit.status === 'failed') return null
    const token = edit.processingToken
    await edit
      .merge({ status: 'failed', error: processingError(edit), processingToken: null })
      .save()
    return token && { token, edit }
  })
  if (abandoned) await discardAttempt(abandoned.edit, abandoned.token)
}
