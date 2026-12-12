import logger from '@adonisjs/core/services/logger'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import queueConfig from '#config/queue'
import type Video from '#models/video'
import type { JobData } from '#jobs/types'

export async function enqueueVideoJob(
  key: keyof typeof queueConfig.queues,
  data: JobData,
  jobId: string
) {
  const connection = new Redis({
    ...queueConfig.connection,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 4000,
    commandTimeout: 5000,
    retryStrategy: () => null,
  })
  let queue: Queue | undefined
  try {
    // Don't hand BullMQ a connection that is still negotiating with Redis.
    await connection.connect()
    const { name, opts } = queueConfig.queues[key]
    queue = new Queue(name, { ...opts, connection })
    await queue.add(name, data, { jobId })
  } finally {
    try {
      await queue?.close()
    } finally {
      connection.disconnect()
    }
  }
}

export async function dispatchVideoProcessing(video: Video, transcribe: boolean) {
  const data = { videoId: video.id, filePath: video.filePath }
  const enqueue = async (key: 'videoProcessing' | 'transcription') => {
    try {
      await enqueueVideoJob(key, data, 'upload-' + video.id)
    } catch (err) {
      // The upload/render is already committed. A producer failure must never
      // roll it back or prevent the independent job from being submitted.
      logger.warn({ videoId: video.id, key, err }, 'Video processing queue unavailable')
    }
  }
  await Promise.all([enqueue('videoProcessing'), transcribe && enqueue('transcription')])
}
