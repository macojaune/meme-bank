import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type Video from '#models/video'
import {
  extractThumbnail,
  thumbnailReadable,
  videoDuration,
  withLocalVideo,
} from '#services/video_media'
import { videoAssetBytes, videoDisk } from '#services/video_storage'

export type MediaGaps = { duration: boolean; thumbnail: boolean }

export async function inspectMedia(video: Video): Promise<MediaGaps> {
  const duration = !(Number(video.durationSeconds) > 0)
  if (!video.thumbnailPath?.trim()) return { duration, thumbnail: true }
  try {
    const bytes = await videoAssetBytes(video.thumbnailPath, video.skipAutoTranscription)
    const readable = await thumbnailReadable(bytes)
    return { duration, thumbnail: !readable }
  } catch (error) {
    // A transient error or an authorization failure is not proof of a missing image.
    const cause = (error as { cause?: { name?: string; $metadata?: { httpStatusCode?: number } } })
      .cause
    if (cause?.name === 'NoSuchKey' || cause?.$metadata?.httpStatusCode === 404)
      return { duration, thumbnail: true }
    throw error
  }
}

export function coverPosition(remix?: {
  cover_ms?: number | null
  start_ms: number
  end_ms: number
}) {
  if (!remix || typeof remix.cover_ms !== 'number') return undefined
  return (Math.min(remix.end_ms, Math.max(remix.start_ms, remix.cover_ms)) - remix.start_ms) / 1000
}

async function saveThumbnail(video: Video, jpeg: Buffer) {
  const disk = videoDisk(video.skipAutoTranscription)
  // Unique keys allow concurrent workers to race without overwriting a chosen cover.
  const key = 'thumbnails/' + video.id + '-' + randomUUID() + '.jpg'
  let attached = false
  try {
    await disk.put(key, jpeg, { contentType: 'image/jpeg', visibility: 'private' })
    if (!jpeg.equals(await disk.getBytes(key))) throw new Error('Thumbnail verification failed')
    const updated = await db
      .from('videos')
      .where({ id: video.id, file_path: video.filePath, thumbnail_path: video.thumbnailPath })
      .update({ thumbnail_path: key })
      .returning('id')
    attached = updated.length > 0
    return attached
  } finally {
    if (!attached) {
      // A lost database acknowledgement can also mean the update committed.
      try {
        if (!(await db.from('videos').where('thumbnail_path', key).first())) await disk.delete(key)
      } catch {
        logger.warn({ videoId: video.id }, 'Could not clean up unattached thumbnail')
      }
    }
  }
}

export async function completeVideoMedia(video: Video, gaps: MediaGaps, regenerate = false) {
  const changed = { duration: false, thumbnail: false }
  if (!gaps.duration && !gaps.thumbnail && !regenerate) return changed
  // The latest successful cover selection belongs to this exact media file.
  const selection =
    (await db
      .from('video_edits')
      .where({ video_id: video.id, output_path: video.filePath, status: 'ready' })
      .orderBy('created_at', 'desc')
      .orderBy('updated_at', 'desc')
      .first()) ??
    (await db.from('video_remixes').where({ video_id: video.id, status: 'ready' }).first())
  const cover = coverPosition(selection)
  const thumbnail = gaps.thumbnail || (regenerate && cover === undefined)
  if (!gaps.duration && !thumbnail) return changed
  return withLocalVideo(video, async (path) => {
    const duration = await videoDuration(path)
    if (gaps.duration) {
      const updated = await db
        .from('videos')
        .where({ id: video.id, file_path: video.filePath })
        .where((q) => q.whereNull('duration_seconds').orWhere('duration_seconds', '<=', 0))
        .update({ duration_seconds: Math.max(1, Math.round(duration)) })
        .returning('id')
      changed.duration = updated.length > 0
    }
    if (thumbnail) {
      const jpeg = await extractThumbnail(path, duration, cover)
      changed.thumbnail = await saveThumbnail(video, jpeg)
    }
    return changed
  })
}
