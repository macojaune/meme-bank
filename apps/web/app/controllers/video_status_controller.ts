import type { HttpContext } from '@adonisjs/core/http'
import vine from '@vinejs/vine'
import Video from '#models/video'
import { processingStage } from '../../shared/video_processing.js'

const ids = vine.compile(
  vine.object({ videoIds: vine.array(vine.string().uuid()).minLength(1).maxLength(100) })
)

function statuses(userId: string) {
  return Video.query()
    .where((q) => q.where('is_published', true).orWhere('user_id', userId))
    .select('id', 'isPublished', 'thumbnailPath', 'skipAutoTranscription')
    .preload('transcriptions', (q) => q.where('is_current', true).select('videoId', 'status'))
}

function status(video: Video) {
  const transcriptionStatus = video.transcriptions[0]?.status ?? null
  const stage = processingStage(
    video.skipAutoTranscription,
    transcriptionStatus,
    !!video.thumbnailPath
  )
  return {
    id: video.id,
    isPublished: video.isPublished,
    hasTranscription: !!transcriptionStatus,
    hasThumbnail: !!video.thumbnailPath,
    transcriptionStatus,
    isComplete: stage === 'ready',
    stage,
  }
}

export default class VideoStatusController {
  async checkStatus({ request, auth }: HttpContext) {
    const { videoIds } = await request.validateUsing(ids)
    const videos = await statuses(auth.user!.id).whereIn('id', videoIds)
    return { data: videos.map(status) }
  }
  async show({ params, response, auth }: HttpContext) {
    const video = await statuses(auth.user!.id).where('id', params.id).first()
    if (!video) return response.notFound()
    return { data: status(video) }
  }
}
