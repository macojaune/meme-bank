import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { Job } from 'bullmq'
import { fingerprintFile } from '#services/zikak/ledger'
import Video from '#models/video'
import VideoRemix from '#models/video_remix'
import { completeRemix, getRemixSource, SOURCE_UNAVAILABLE } from '#services/video_remix'
import { extractThumbnail } from '#services/video_media'
import { uploadThumbnail, videoDisk } from '#services/video_storage'
import { downloadSource, extract, InvalidRemix, uploadOutput } from '#services/video_render'
import { processVideoEdit, recordExhaustedEdit } from './video_edit_job.js'
import type { JobData, JobResult } from './types.js'

const PROCESSING_ERROR = 'Impossible de créer cet extrait. Réessaie avec un nouvel extrait.'

async function claim(remixId: string, token: string) {
  return db.transaction(async (client) => {
    const remix = await VideoRemix.query({ client }).where('id', remixId).forUpdate().first()
    if (!remix || remix.status === 'failed' || remix.status === 'ready') return null

    const previousToken = remix.processingToken
    await remix.merge({ status: 'processing', error: null, processingToken: token }).save()
    return { remix, previousToken }
  })
}

function attemptKeys(remixId: string, token: string) {
  return {
    file: `videos/remixes/${remixId}-${token}.mp4`,
    poster: `thumbnails/remixes/${remixId}-${token}.jpg`,
  }
}

async function cleanAttempt(remixId: string, token: string) {
  const { file, poster } = attemptKeys(remixId, token)
  await removeUnattached(file)
  await removeUnattached(poster)
}

async function removeUnattached(key: string) {
  try {
    // A transaction can succeed even if its acknowledgement is lost.
    if (!(await Video.query().where('file_path', key).orWhere('thumbnail_path', key).first()))
      await videoDisk(true).delete(key)
  } catch (err) {
    logger.warn({ err, key }, 'Could not clean up remix attempt')
  }
}

export async function processRemixJob(job: Job<JobData>): Promise<JobResult> {
  if ('editId' in job.data) return processVideoEdit(job.data.editId, job)
  if (!('remixId' in job.data)) throw new Error('Missing remix job ID')
  const { remixId } = job.data
  const token = randomUUID()
  const claimed = await claim(remixId, token)
  if (!claimed) return { success: true }
  const { remix, previousToken } = claimed
  const { file, poster } = attemptKeys(remixId, token)
  let directory: string | undefined
  let uploaded = false
  let finalized = false

  try {
    if (previousToken) await cleanAttempt(remixId, previousToken)
    const source = await getRemixSource(remix)
    if (!source) throw new InvalidRemix(SOURCE_UNAVAILABLE)
    directory = await mkdtemp(join(tmpdir(), 'memebank-remix-'))
    const inputPath = join(directory, 'source')
    const outputPath = join(directory, 'excerpt.mp4')

    await downloadSource(source, inputPath)
    const { size, duration, durationSeconds } = await extract(remix, inputPath, outputPath)
    // A selected cover is part of the render. Automatic covers can still arrive later.
    const jpeg =
      remix.coverMs === null
        ? null
        : await extractThumbnail(outputPath, duration, (remix.coverMs - remix.startMs) / 1000)
    uploaded = true
    await uploadOutput(file, outputPath, size)
    if (jpeg) await uploadThumbnail(poster, jpeg, true)
    finalized = await completeRemix(
      remixId,
      token,
      file,
      durationSeconds,
      jpeg ? poster : null,
      await fingerprintFile(outputPath)
    )
    return { success: finalized }
  } catch (err) {
    const invalid = err instanceof InvalidRemix
    const retry = !invalid && job.attemptsMade + 1 < (job.opts.attempts ?? 1)
    const error = invalid ? err.message : PROCESSING_ERROR
    await VideoRemix.query()
      .where({ id: remixId, status: 'processing', processingToken: token })
      .update({ status: retry ? 'queued' : 'failed', error: retry ? null : error })
    if (!invalid) throw err
    return { success: false, error }
  } finally {
    if (uploaded && !finalized) await cleanAttempt(remixId, token)
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch((err) => {
        logger.warn({ err, remixId }, 'Could not clean up temporary remix files')
      })
    }
  }
}

/** BullMQ can fail a repeatedly stalled job without invoking the processor again. */
export async function recordExhaustedRemix(job?: Job<JobData>) {
  if (!job || (await job.getState()) !== 'failed') return
  if ('editId' in job.data) return recordExhaustedEdit(job.data.editId)
  if (!('remixId' in job.data)) return
  const { remixId } = job.data
  const token = await db.transaction(async (client) => {
    const remix = await VideoRemix.query({ client }).where('id', remixId).forUpdate().first()
    if (!remix || remix.status === 'ready' || remix.status === 'failed') return null

    const abandonedToken = remix.processingToken
    await remix.merge({ status: 'failed', error: PROCESSING_ERROR, processingToken: null }).save()
    return abandonedToken
  })
  if (token) await cleanAttempt(remixId, token)
}
