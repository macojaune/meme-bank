import { BaseCommand, args } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import Video from '#models/video'
import { enqueueVideoJob } from '#services/video_processing_queue'
import { inspectMedia } from '#services/video_metadata'

export default class GenerateMissingThumbnails extends BaseCommand {
  static commandName = 'thumbnails:generate-missing'
  static description = 'Queue missing thumbnails and durations'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'Process only specific video ID', required: false })
  declare videoId?: string

  async run() {
    await this.queueMedia(false)
  }

  protected async queueMedia(regenerate: boolean, deleteOld = false) {
    const videos = this.videoId
      ? [await Video.findOrFail(this.videoId)]
      : await Video.query().where('is_published', true)
    let queued = 0
    for (const video of videos) {
      try {
        const gaps = await inspectMedia(video)
        if (!regenerate && !gaps.thumbnail && !gaps.duration) continue
        await enqueueVideoJob(
          'videoProcessing',
          {
            videoId: video.id,
            filePath: video.filePath,
            regenerate,
            deleteOld,
          },
          'manual-' + video.id + '-' + Date.now()
        )
        queued++
      } catch {
        this.exitCode = 1
        this.logger.error('Could not queue ' + video.id)
      }
    }
    this.logger.info('Media jobs queued: ' + queued)
  }
}
