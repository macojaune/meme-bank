import type { HttpContext } from '@adonisjs/core/http'
import { totalZikak } from '#services/zikak/totals'
import Video from '#models/video'
import { remixColumn } from '#services/video_search'
import { videoAssetUrl } from '#utils/url_helper'
import { processingStage } from '../../shared/video_processing.js'

function card(video: Video) {
  return {
    id: video.id,
    isRemix: !!video.$extras.is_remix,
    title: video.title,
    description: video.description,
    filePath: videoAssetUrl(video, 'media'),
    thumbnailPath: videoAssetUrl(video, 'thumbnail'),
    durationSeconds: video.durationSeconds,
    isPublished: video.isPublished,
    skipAutoTranscription: video.skipAutoTranscription,
    region: video.region,
    viewCount: video.viewCount,
    likeCount: video.likeCount,
    createdAt: video.createdAt,
    userId: video.userId,
    persons: video.persons.map(({ id, name, socialMediaHandle }) => ({
      id,
      name,
      socialMediaHandle,
    })),
  }
}

export default class CollectionController {
  async index({ auth, inertia, response }: HttpContext) {
    response.header('Cache-Control', 'private, no-store')
    const user = auth.user!
    const [zikak, owned, favorites] = await Promise.all([
      totalZikak(user.id),
      Video.query()
        .select('videos.*', remixColumn())
        .where('user_id', user.id)
        .orderBy('created_at', 'desc')
        .preload('transcriptions', (q) => q.where('is_current', true))
        .preload('persons'),
      Video.query()
        .select('videos.*', remixColumn())
        .whereHas('likes', (q) => q.where('user_id', user.id))
        .where((q) => q.where('is_published', true).orWhere('user_id', user.id))
        .orderBy('created_at', 'desc')
        .preload('persons'),
    ])

    return inertia.render('dashboard', {
      canIssueUploadToken: user.isAdmin === true,
      stats: {
        videos: owned.length,
        views: owned.reduce((sum, video) => sum + Number(video.viewCount), 0),
        likes: owned.reduce((sum, video) => sum + Number(video.likeCount), 0),
        zikak,
      },
      videos: owned.map((video) => ({
        ...card(video),
        processingStage: processingStage(
          video.skipAutoTranscription,
          video.transcriptions[0]?.status ?? null,
          !!video.thumbnailPath
        ),
      })),
      likedVideos: favorites.map(card),
    })
  }
}
