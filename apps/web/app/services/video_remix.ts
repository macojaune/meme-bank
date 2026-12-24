import { createHash, randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { eligible, rememberMedia } from '#services/zikak/ledger'
import User from '#models/user'
import Video from '#models/video'
import VideoRemix from '#models/video_remix'
import QueueService from '#services/queue_service'
import { dispatchVideoProcessing } from '#services/video_processing_queue'
import { canViewVideo, mediaVersion } from '#services/video_access'
import type { Crop } from '../../shared/remix_crop.js'

export { MIN_REMIX_DURATION_MS, MAX_REMIX_DURATION_MS } from '../../shared/remix_timeline.js'
export const SOURCE_UNAVAILABLE = 'La vidéo d’origine est indisponible.'

type RemixSelection = {
  title: string
  startMs: number
  endMs: number
  crop?: Crop
  coverMs?: number
}

export function viewRemix(remix: VideoRemix) {
  if (remix.status === 'ready' && !remix.videoId) {
    return { id: remix.id, status: 'failed', videoId: null, error: 'Cet extrait a été supprimé.' }
  }
  return { id: remix.id, status: remix.status, videoId: remix.videoId, error: remix.error }
}

export async function reserveRemix(
  requesterId: string,
  sourceVideoId: string,
  key: string,
  { title, startMs, endMs, crop, coverMs }: RemixSelection
) {
  // Preserve the deployed fingerprint for old requests. Use a fixed order for JSON fields.
  const identity: unknown[] = [sourceVideoId, title, startMs, endMs]
  if (crop || coverMs !== undefined) {
    identity.push(
      crop
        ? [
            crop.format,
            crop.sourceWidth,
            crop.sourceHeight,
            crop.x,
            crop.y,
            crop.width,
            crop.height,
          ]
        : null,
      coverMs ?? null
    )
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(identity)).digest('hex')

  return db.transaction(async (client) => {
    const criteria = { requesterId, idempotencyKey: key }
    const existing = await VideoRemix.query({ client }).where(criteria).first()
    if (!existing) {
      const source = await Video.query({ client }).where('id', sourceVideoId).forShare().first()
      if (!source || !canViewVideo(source, requesterId)) return { kind: 'not_found' } as const

      await client.rawQuery(
        `insert into video_remixes
          (id, requester_id, source_video_id, source_version, idempotency_key, fingerprint, title, start_ms, end_ms, crop, cover_ms, created_at, updated_at)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
        on conflict (requester_id, idempotency_key) do nothing`,
        [
          randomUUID(),
          requesterId,
          source.id,
          mediaVersion(source),
          key,
          fingerprint,
          title,
          startMs,
          endMs,
          crop ? JSON.stringify(crop) : client.knexRawQuery('null'),
          coverMs ?? client.knexRawQuery('null'),
        ]
      )
    }

    const remix = existing ?? (await VideoRemix.query({ client }).where(criteria).firstOrFail())
    return remix.fingerprint === fingerprint
      ? ({ kind: 'reserved', remix } as const)
      : ({ kind: 'conflict' } as const)
  })
}

export async function enqueueRemix(remixId: string) {
  const queue = new QueueService({
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 3_000,
  })
  try {
    await queue.addJob('remix', { remixId }, { jobId: `video-remix-${remixId}` })
    return true
  } catch {
    logger.warn({ remixId }, 'Remix queue unavailable')
    return false
  } finally {
    await queue.close()
  }
}

export function getRemixSource(remix: VideoRemix, client?: TransactionClientContract) {
  if (!remix.sourceVideoId) return Promise.resolve(null)
  const query = Video.query({ client }).where('id', remix.sourceVideoId)
  if (client) query.forShare()
  return query.first().then((source) => {
    if (!source || !canViewVideo(source, remix.requesterId)) return null
    if (remix.sourceVersion && mediaVersion(source) !== remix.sourceVersion) return null
    return source
  })
}

export async function completeRemix(
  remixId: string,
  token: string,
  filePath: string,
  durationSeconds: number,
  thumbnailPath: string | null,
  fingerprint: string
) {
  const completed = await db.transaction(async (client) => {
    const pending = await VideoRemix.find(remixId, { client })
    if (!pending || pending.processingToken !== token) return false

    // Lock the source first, in the same order as a delete that clears the foreign key.
    const source = await getRemixSource(pending, client)
    const current = await VideoRemix.query({ client }).where('id', remixId).forUpdate().first()
    if (!current || current.status !== 'processing' || current.processingToken !== token)
      return false

    if (!source || current.sourceVideoId !== source.id) {
      await current
        .merge({ status: 'failed', error: SOURCE_UNAVAILABLE, processingToken: null })
        .save()
      return false
    }

    const video = await Video.create(
      {
        userId: current.requesterId,
        title: current.title,
        filePath,
        thumbnailPath,
        durationSeconds,
        uploadDate: DateTime.now(),
        isPublished: false,
        skipAutoTranscription: true,
        remixedFromVideoId: source.id,
        region: source.region,
        isFeatured: false,
        viewCount: 0,
        likeCount: 0,
      },
      { client }
    )

    const requester = await User.findOrFail(current.requesterId, { client })
    await rememberMedia(client, video, fingerprint, eligible(requester))

    // Snapshot the immediate source. Each remix can then be edited independently.
    await client.rawQuery(
      `insert into video_categories (id, video_id, category_id, display_order, created_at)
       select gen_random_uuid(), ?, category_id, display_order, now()
       from video_categories where video_id = ?`,
      [video.id, source.id]
    )
    await client.rawQuery(
      `insert into video_tags (id, video_id, tag_id, created_at)
       select gen_random_uuid(), ?, tag_id, now() from video_tags where video_id = ?`,
      [video.id, source.id]
    )
    // Notes are specific to the source scene, only carry the credited people.
    await client.rawQuery(
      `insert into video_persons (id, video_id, person_id, created_at)
       select gen_random_uuid(), ?, person_id, now()
       from video_persons where video_id = ? and person_id is not null`,
      [video.id, source.id]
    )

    await current.merge({ status: 'ready', videoId: video.id, processingToken: null }).save()
    return video
  })
  if (!completed) return false
  await dispatchVideoProcessing(completed, true)
  return true
}
