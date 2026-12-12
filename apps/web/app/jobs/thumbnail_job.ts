import type { Job } from 'bullmq'
import type { VideoProcessingJobData, JobResult } from './types.js'
import Video from '#models/video'
import { completeVideoMedia, inspectMedia } from '#services/video_metadata'
import { videoDisk } from '#services/video_storage'

export async function processThumbnailJob(job: Job<VideoProcessingJobData>): Promise<JobResult> {
  const { videoId, filePath, regenerate, deleteOld } = job.data
  const video = await Video.find(videoId)
  if (!video || video.filePath !== filePath) return { success: true, data: { skipped: true } }
  const changed = await completeVideoMedia(video, await inspectMedia(video), regenerate)
  if (changed.thumbnail && deleteOld && video.thumbnailPath?.startsWith('thumbnails/' + videoId)) {
    if (!(await Video.query().where('thumbnail_path', video.thumbnailPath).first()))
      await videoDisk(video.skipAutoTranscription).delete(video.thumbnailPath)
  }
  // Errors propagate to BullMQ so the configured retry policy actually runs.
  return { success: true, data: { videoId, ...changed } }
}
