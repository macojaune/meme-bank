import type { HttpContext } from '@adonisjs/core/http'
import Video from '#models/video'
import { videoAssetUrl } from '#utils/url_helper'
import Like from '#models/like'
import { homePreview } from '#services/home_preview'
import { videoAssetBytes, openVideoAsset, videoDisk } from '#services/video_storage'
import { canViewVideo } from '#services/video_access'
import logger from '@adonisjs/core/services/logger'
import emitter from '@adonisjs/core/services/emitter'
import { validatedVideo, persistWebUpload, dispatchWebVideoUpload } from '#services/video_upload'
import VideoDownloaded from '#events/video_downloaded'

export default class VideoUploadController {
  async upload({ request, response, auth, session }: HttpContext) {
    const file = validatedVideo(request)
    if (!file || !file.isValid || !file.tmpPath) {
      return response.badRequest({ error: 'Invalid video', message: file?.errors })
    }
    try {
      const user = auth.user!
      const video = await persistWebUpload(file, user, {
        title: request.input('title') ?? file.clientName,
        description: request.input('description'),
        region: request.input('region'),
        personsData: request.input('persons'),
      })
      await dispatchWebVideoUpload(video, user)
      session.flash('uploadedVideoId', video.id)
      return response.redirect().toPath('/gallery')
    } catch (error) {
      logger.error({ err: error }, 'Upload failed')
      return response.internalServerError({ error: 'Upload failed' })
    }
  }

  /**
   * Get all public videos (for public API)
   * Includes published videos + current user's unpublished videos (for processing visibility)
   */
  async publicIndex({ request, response, auth }: HttpContext) {
    const page = request.input('page', 1)
    const limit = request.input('limit', 20)
    const search = request.input('search')
    const language = request.input('language')

    const query = Video.query().where((builder) => {
      builder.where('is_published', true)
      // If user is authenticated, also show their unpublished videos
      if (auth.user) {
        builder.orWhere((subBuilder) => {
          subBuilder.where('is_published', false).where('user_id', auth.user!.id)
        })
      }
    })

    // Apply search filter
    if (search) {
      query.where((filter) => {
        filter.where('title', 'ilike', `%${search}%`).orWhere('description', 'ilike', `%${search}%`)
      })
    }

    // Apply language filter
    if (language) {
      // Without preloading for now
      // query.whereHas('metadata', (metadataQuery) => {
      //   query.where('language', language)
      // })
    }

    // Basic query without problematic preloading for now
    const videos = await query.orderBy('created_at', 'desc').paginate(page, limit)

    return response.ok({
      meta: videos.getMeta(),
      data: videos.all().map((video) => ({
        ...video.toJSON(),
        filePath: videoAssetUrl(video, 'media'),
        thumbnailPath: videoAssetUrl(video, 'thumbnail'),
      })),
    })
  }

  /**
   * Get video details (for public viewing)
   */
  async show({ params, response }: HttpContext) {
    try {
      const video = await Video.findOrFail(params.id)

      // Check if video is published
      if (!video.isPublished) {
        return response.redirect('/gallery')
      }

      // Increment view count
      video.viewCount++
      await video.save()

      return response.ok({
        ...video.toJSON(),
        filePath: videoAssetUrl(video, 'media'),
        thumbnailPath: videoAssetUrl(video, 'thumbnail'),
      })
    } catch (error) {
      return response.redirect('/gallery') // was: notFound({
    }
  }

  /**
   * Delete a video
   */
  async delete({ params, response, auth, request }: HttpContext) {
    logger.info(`[Delete] DELETE request received for video ID: ${params.id}`)
    logger.info(`[Delete] Auth user: ${auth.user?.id || 'not authenticated'}`)
    logger.info(`[Delete] Request URL: ${request.url()}`)

    try {
      logger.info(`[Delete] Starting deletion for video ${params.id}`)
      const video = await Video.findOrFail(params.id)
      logger.info(`[Delete] Found video ${video.id}, userId: ${video.userId}`)

      // Check if user owns the video or is admin
      if (video.userId !== auth.user!.id) {
        return response.forbidden({
          error: 'You do not have permission to delete this video',
        })
      }

      // Delete file from storage
      const driveService = videoDisk(video.skipAutoTranscription)
      logger.info(`[Delete] Deleting video file: ${video.filePath}`)
      await driveService.delete(video.filePath)

      if (video.thumbnailPath) {
        logger.info(`[Delete] Deleting thumbnail: ${video.thumbnailPath}`)
        await driveService.delete(video.thumbnailPath)
      }

      // Delete video record
      logger.info(`[Delete] Deleting video record from database`)
      await video.delete()
      logger.info(`[Delete] Successfully deleted video ${video.id}`)

      // Return success - Inertia compatible redirect
      return response.redirect('/gallery')
    } catch (error) {
      logger.error(`[Delete] Failed to delete video ${params.id}: ${error.message}`)
      return response.internalServerError({
        error: 'Failed to delete video',
        message: error.message,
      })
    }
  }

  async preview(ctx: HttpContext) {
    const videos = await homePreview()
    const video = videos.find((entry) => entry.id === ctx.params.id)
    if (!video) return ctx.response.notFound()
    return this.sendAsset(ctx, video)
  }

  async media(ctx: HttpContext) {
    const video = await Video.find(ctx.params.id)
    if (!video || !canViewVideo(video, ctx.auth.user?.id)) return ctx.response.notFound()
    return this.sendAsset(ctx, video)
  }

  private async sendAsset({ params, request, response }: HttpContext, video: Video) {
    const thumbnail = params.asset === 'thumbnail'
    const key = thumbnail ? video.thumbnailPath : video.filePath
    if (!key) return response.notFound()

    const asset = await openVideoAsset(key, video.skipAutoTranscription, request.header('range'))
    const ext = key.split('?')[0].split('.').pop()?.toLowerCase()
    const mimeTypes: Record<string, string> = {
      mp4: 'video/mp4',
      webm: 'video/webm',
      ogg: 'video/ogg',
      avi: 'video/x-msvideo',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      mov: 'video/quicktime',
    }
    response.header('Content-Type', mimeTypes[ext ?? ''] ?? 'application/octet-stream')
    response.header('Cache-Control', 'private, no-store')
    response.header('Accept-Ranges', 'bytes')

    if (asset.range) response.header('Content-Range', asset.range)
    if (!asset.stream) return response.status(416).send('')
    response.header('Content-Length', asset.length)
    return response.status(asset.range ? 206 : 200).stream(asset.stream)
  }

  /**
   * Get signed URL for video (for private videos)
   */
  async getSignedUrl({ params, response, auth }: HttpContext) {
    try {
      const video = await Video.findOrFail(params.id)

      if (!video.isPublished && video.userId !== auth.user!.id) {
        return response.forbidden({ error: 'This video is private' })
      }

      if (video.userId !== auth.user!.id) {
        await Video.query().where('id', video.id).increment('view_count', 1)
      }

      response.header('Cache-Control', 'private, no-store')
      return response.ok({ url: `/api/v1/videos/${video.id}/media` })
    } catch (error) {
      return response.internalServerError({
        error: 'Failed to generate signed URL',
        message: error.message,
      })
    }
  }

  /**
   * Increment video view count
   */
  async incrementViews({ params, response }: HttpContext) {
    try {
      const video = await Video.findOrFail(params.id)

      // Increment view count
      video.viewCount++
      await video.save()

      // Return redirect
      return response.redirect('/gallery')
    } catch (error) {
      return response.redirect('/gallery')
    }
  }

  /**
   * Publish a video (manual publish for pending videos)
   */
  async publish({ params, response, auth }: HttpContext) {
    try {
      if (!auth.user) {
        return response.unauthorized({ error: 'Authentication required' })
      }

      const video = await Video.findOrFail(params.id)

      // Only owner can publish
      if (video.userId !== auth.user.id) {
        return response.forbidden({ error: 'Not authorized' })
      }

      video.isPublished = true
      await video.save()

      return response.redirect('/dashboard')
    } catch (error) {
      console.error('Publish error:', error)
      return response.redirect('/dashboard')
    }
  }

  /**
   * Toggle like on/off for a video
   */
  async toggleLike({ params, response, auth }: HttpContext) {
    try {
      const video = await Video.findOrFail(params.id)

      if (!canViewVideo(video, auth.user?.id)) return response.notFound()

      // Check if user already liked the video
      const existingLike = await Like.query()
        .where('user_id', auth.user!.id)
        .where('video_id', video.id)
        .first()

      let isLiked: boolean
      if (existingLike) {
        // Unlike: remove the like and decrement likeCount
        await existingLike.delete()
        video.likeCount--
        await video.save()
        isLiked = false
      } else {
        // Like: create new like and increment likeCount
        await Like.create({
          userId: auth.user!.id,
          videoId: video.id,
        })
        video.likeCount++
        await video.save()
        isLiked = true
      }

      // Return JSON instead of redirect for AJAX requests
      return response.ok({
        success: true,
        isLiked,
        likeCount: video.likeCount,
      })
    } catch (error) {
      return response.internalServerError({
        success: false,
        error: 'Failed to toggle like',
      })
    }
  }

  /**
   * Download a video and track it
   */
  async download({ params, response, auth }: HttpContext) {
    try {
      const video = await Video.findOrFail(params.id)

      logger.info(`[Download] Starting download for video ${video.id}, filePath: ${video.filePath}`)

      // Vérifier si le fichier existe avant de tenter de le récupérer
      if (!canViewVideo(video, auth.user?.id)) return response.notFound()
      const videoBuffer = await videoAssetBytes(video.filePath, video.skipAutoTranscription)

      // Log the download
      const { default: Download } = await import('#models/download')
      await Download.create({
        userId: auth.user!.id,
        videoId: video.id,
      })

      // Emit event for points
      await emitter.emit(VideoDownloaded, new VideoDownloaded(video, auth.user!))

      // Stream the video
      logger.info(`[Download] Retrieving file from storage: ${video.filePath}`)
      response.header('Cache-Control', 'private, no-store')

      logger.info(`[Download] File retrieved successfully, size: ${videoBuffer.length} bytes`)

      response.header('Content-Type', 'video/mp4')
      response.header(
        'Content-Disposition',
        `attachment; filename="${video.skipAutoTranscription ? 'video' : video.title}.mp4"`
      )

      return response.send(videoBuffer)
    } catch (error) {
      logger.error('[Download] Error:', error)
      logger.error('[Download] Error stack:', error.stack)
      return response.internalServerError({
        error: 'Download failed',
        message: error.message,
      })
    }
  }
}
