import type { Job } from 'bullmq'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { TranscriptionJobData, JobResult } from './types.js'
import type { TranscriptionResult } from '#services/ai/ai_interfaces'
import { getAIServiceFactory } from '#services/ai/ai_factory'
import aiConfig from '#services/ai/ai_config'
import { extractSpeechAudio, reachesSourceEnd, withLocalVideo } from '#services/video_media'
import { getRemixSource } from '#services/video_remix'
import { excerptTranscript } from '#services/remix_transcription'
import { enqueueVideoJob } from '#services/video_processing_queue'
import QueueService from '#services/queue_service'
import Video from '#models/video'
import VideoRemix from '#models/video_remix'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'

async function target(data: TranscriptionJobData, client?: TransactionClientContract) {
  const query = Video.query({ client }).where({ id: data.videoId, filePath: data.filePath })
  if (client) query.forUpdate()
  const video = await query.first()
  if (!video?.userId) return null
  const remix = await VideoRemix.query({ client })
    .where({ videoId: video.id, status: 'ready' })
    .first()
  // CLI imports and remixes share private storage. Only the persisted, completed
  // remix owned by the requester can opt into transcription on that disk.
  if (remix) {
    if (!video.skipAutoTranscription || remix.requesterId !== video.userId) return null
  } else if (video.skipAutoTranscription || video.remixedFromVideoId) return null
  const current = await VideoTranscription.query({ client })
    .where({ videoId: video.id, isCurrent: true })
    .first()
  if (current && current.status !== TranscriptionStatus.FAILED) return null
  // An in-place cut has its own timeline. Never borrow the parent's timestamps.
  const edited = video.filePath.startsWith('videos/edits/')
  return { video, remix: edited ? null : remix, current, edited }
}

async function transcribe(video: Video, remix: VideoRemix | null, language: string) {
  return withLocalVideo(video, async (path): Promise<TranscriptionResult> => {
    const audio = await extractSpeechAudio(path)
    if (!audio) return { text: '', language, segments: [] }
    if (remix && video.remixedFromVideoId === remix.sourceVideoId) {
      const source = await getRemixSource(remix)
      if (source) {
        const revision = await VideoTranscription.query()
          .where({ videoId: source.id, isCurrent: true })
          .whereNot('status', TranscriptionStatus.FAILED)
          .first()
        const result = revision && excerptTranscript(revision, remix.startMs, remix.endMs)
        if (result) return result
        // A purely spatial crop keeps every word. The catalogue duration is rounded
        // to whole seconds and cannot distinguish even a short trim from a full take.
        if (
          remix.startMs === 0 &&
          revision?.transcriptionText.trim() &&
          [
            TranscriptionStatus.COMMUNITY_CORRECTED,
            TranscriptionStatus.ADMIN_VALIDATED,
            TranscriptionStatus.IMPORTED,
          ].includes(revision.status)
        ) {
          const full = await withLocalVideo(source, (file) =>
            reachesSourceEnd(file, remix.endMs)
          ).catch(() => false)
          if (full) {
            return { text: revision.transcriptionText, language: revision.language }
          }
        }
      }
    }

    // Only the local Whisper implementation produces real speech here. Never
    // submit a private remix to a remote provider or index placeholder output.
    if (aiConfig.provider !== 'whispercpp') throw new Error('Local Whisper required')
    const provider = getAIServiceFactory().getTranscriptionService()
    const health = await provider.healthCheck()
    if (!health.healthy) throw new Error('Whisper unavailable')
    const result = await provider.transcribe(audio, { language, includeTimestamps: true })
    if (result.error) throw new Error('Whisper transcription failed')
    return result
  })
}

async function store(data: TranscriptionJobData, result: TranscriptionResult | null) {
  return db.transaction(async (client) => {
    // Match the correction controller's lock. A late retry must not overwrite
    // a correction, recreate deleted content or add a second current revision.
    const state = await target(data, client)
    if (!state) return null
    const { video, remix, current } = state
    if (!result && current) return null
    if (current) await current.merge({ isCurrent: false }).save()
    await VideoTranscription.create(
      {
        videoId: video.id,
        revisionNumber: (current?.revisionNumber ?? 0) + 1,
        status: result ? TranscriptionStatus.AUTO_GENERATED : TranscriptionStatus.FAILED,
        transcriptionText: result?.text ?? '',
        language: result?.language ?? data.language ?? 'fr',
        confidence: result?.confidence ?? null,
        isCurrent: true,
        segmentsJson: result?.segments ? JSON.stringify(result.segments) : null,
        pointsAwarded: 0,
        generatedAt: DateTime.now(),
      },
      { client }
    )

    return {
      webUpload:
        !state.edited && !remix && !video.skipAutoTranscription && !video.remixedFromVideoId,
    }
  })
}

// Keep the web form's existing policy separate from the revision transaction.
// Both the caller and the conditional update exclude private imports and remixes.
async function publishWebUpload(videoId: string, filePath: string) {
  try {
    await Video.query()
      .where({ id: videoId, filePath })
      .whereNotNull('user_id')
      .whereNull('remixed_from_video_id')
      .where('skip_auto_transcription', false)
      .where('is_published', false)
      .update({ isPublished: true })
  } catch {
    logger.warn({ videoId }, 'Could not publish web upload')
  }
}

export async function processTranscriptionJob(job: Job<TranscriptionJobData>): Promise<JobResult> {
  const { videoId, filePath, language } = job.data
  const state = await target(job.data)
  if (!state) return { success: true, data: { skipped: true } }
  let result: TranscriptionResult
  try {
    result = await transcribe(state.video, state.remix, language || 'fr')
  } catch {
    const error = 'Video transcription failed'
    if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
      if (await store(job.data, null)) {
        await enqueueVideoJob(
          'deadLetter',
          {
            videoId,
            filePath,
            error,
            jobType: 'transcription',
            failedAt: DateTime.now().toISO(),
          },
          'transcription-' + videoId
        )
      }
    }
    throw new Error(error)
  }
  const stored = await store(job.data, result)
  if (!stored) return { success: true, data: { skipped: true } }
  // Remix search uses the current SQL revision. Keep private speech out of Redis.
  if (stored.webUpload && result.text.trim()) {
    await publishWebUpload(videoId, filePath)
    if (aiConfig.embeddingsEnabled) {
      try {
        await enqueueVideoJob(
          'embedding',
          { videoId, transcription: result.text },
          'embedding-' + videoId
        )
      } catch {
        logger.warn({ videoId }, 'Could not queue web embedding')
      }
    }
  }
  return { success: true, data: { videoId } }
}

export async function createTranscriptionWorker() {
  const queueService = new QueueService()
  return queueService.createWorker(
    'transcription',
    processTranscriptionJob as (job: any) => Promise<JobResult>
  )
}
