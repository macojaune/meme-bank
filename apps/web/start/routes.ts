/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import { publicHome, publicHost } from '../shared/public_site.js'
import { middleware } from '#start/kernel'
import { processingStage } from '../shared/video_processing.js'
import { canViewVideo } from '#services/video_access'
import { homePreview } from '#services/home_preview'
import { videoAssetBytes } from '#services/video_storage'
import router from '@adonisjs/core/services/router'
import transmit from '@adonisjs/transmit/services/main'

// Register Transmit routes for SSE
transmit.registerRoutes((route) => route.use(middleware.apiAuth()))

router.get('/health', async ({ response }) => response.ok({ status: 'ok' }))

// Only the public landing belongs in search results.
router.get('/robots.txt', ({ request, response }) => {
  response.type('text/plain')
  if (request.hostname() !== publicHost) return 'User-agent: *\nDisallow: /\n'
  return `User-agent: *\nAllow: /$\nAllow: /assets/\nAllow: /sitemap.xml\nAllow: /memebank-icon.png\nDisallow: /\nSitemap: ${publicHome}sitemap.xml\n`
})
router.get('/sitemap.xml', ({ response }) => {
  response.type('application/xml')
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${publicHome}</loc></url></urlset>`
})

// Preserve a member's shared destination across sign-in. The UUID matcher limits
// the session value to a video identifier; the details endpoint enforces visibility.
router.get('/m/:id', async ({ auth, params, response, session }) => {
  response.header('Cache-Control', 'private, no-store')
  if (!(await auth.check())) {
    session.put('sharedVideo', params.id)
    return response.redirect('/login')
  }
  return response.redirect('/gallery?video=' + params.id)
}).where('id', router.matchers.uuid())

// Public launch landing with a read-only preview of published content.
router.get('/', async ({ inertia, auth, response }) => {
  response.header('Cache-Control', 'private, no-store')
  let leaderboard: Array<{ rank: number; fullName: string; totalPoints: number }> = []
  let previewVideos: Array<{
    id: string
    title: string
    thumbnailPath: string | null
    filePath: string
    region: string | null
    durationSeconds: number | null
  }> = []

  try {
    const { default: User } = await import('#models/user')
    const { videoAssetUrl } = await import('#utils/url_helper')

    const [leaderboardData, videos] = await Promise.all([
      auth.user
        ? User.query().where('totalPoints', '>', 0).orderBy('totalPoints', 'desc').limit(5)
        : [],
      homePreview(),
    ])

    leaderboard = leaderboardData.map((user, index) => ({
      rank: index + 1,
      fullName: user.fullName ?? 'Membre MemeBank',
      totalPoints: user.totalPoints,
    }))

    previewVideos = videos.map((video) => ({
      id: video.id,
      title: video.title,
      thumbnailPath: videoAssetUrl(video, 'thumbnail', 'preview'),
      filePath: videoAssetUrl(video, 'media', 'preview')!,
      region: video.region,
      durationSeconds: video.durationSeconds,
    }))
  } catch (error) {
    console.error('Failed to load public landing data:', error)
  }

  return inertia.render('home', {
    leaderboard,
    previewVideos,
    auth: {
      isLoggedIn: auth.isAuthenticated,
      user: auth.user
        ? {
            id: auth.user.id,
            fullName: auth.user.fullName,
          }
        : null,
    },
  })
})

router.post('/waitlist', '#controllers/waitlist_controller.store')

// Authentication UI routes
router
  .group(() => {
    router.on('/login').renderInertia('auth/login')
    router.get('/register', '#controllers/auth_controller.showRegister')
    router.post('/register/invitation', '#controllers/auth_controller.acceptInvitation')
    router.on('/forgot-password').renderInertia('auth/forgot-password')
    router.get('/reset-password', '#controllers/auth_controller.showResetPassword')
  })
  .use(middleware.guest())

// Authentication API routes (no middleware - handled in controller)
router.group(() => {
  // Registration
  router.post('/register', '#controllers/auth_controller.register').as('register')

  // Login
  router.post('/login', '#controllers/auth_controller.login').as('login')

  // Social authentication
  router
    .get('/:provider/redirect', async ({ ally, params }) => {
      const driverInstance = ally.use(params.provider)

      /**
       * User has denied access by canceling
       * the login flow
       */
      if (driverInstance.accessDenied()) {
        return 'You have cancelled the login process'
      }

      /**
       * OAuth state verification failed. This happens when the
       * CSRF cookie gets expired.
       */
      if (driverInstance.stateMisMatch()) {
        return 'We are unable to verify the request. Please try again'
      }

      /**
       * GitHub responded with some error
       */
      if (driverInstance.hasError()) {
        return driverInstance.getError()
      }

      /**
       * Access user info
       */
      const user = await driverInstance.user()
      return user
    })
    .where('provider', /github|twitter/)
  // Password reset
  router.post('/forgot-password', '#controllers/auth_controller.forgotPassword')
  router.post('/reset-password', '#controllers/auth_controller.resetPassword')
})

router.post('/api/agent/video-import', '#controllers/agent_video_imports_controller.store')

// Old seed URLs can still be present in client caches and shared links.
router.get('/seed/*', ({ response }) => response.notFound())

router
  .get('/preview/:id/:asset', '#controllers/video_controller.preview')
  .where('asset', /media|thumbnail/)

router
  .group(() => {
    router.get('/search', '#controllers/search_controller.search')
    router
      .get('/videos/:id/:asset', '#controllers/video_controller.media')
      .where('asset', /media|thumbnail/)
  })
  .prefix('/api/v1')
  .use(middleware.catalogRead())

// Member-only API routes
router
  .group(() => {
    // Get published videos with pagination
    router.get('/videos', '#controllers/video_controller.publicIndex')

    // Get video details (for public viewing)
    router.get('/videos/:id', '#controllers/video_controller.show')

    // Transcription routes
    router.get('/videos/:videoId/transcription', '#controllers/transcriptions_controller.show')
    router.get(
      '/videos/:videoId/transcription/history',
      '#controllers/transcriptions_controller.history'
    )
    router.post(
      '/videos/:videoId/transcription/correct',
      '#controllers/transcriptions_controller.correct'
    )

    router
      .get('/videos/:id/details', '#controllers/video_details_controller.show')
      .where('id', router.matchers.uuid())
    router
      .patch('/videos/:id/details', '#controllers/video_details_controller.update')
      .where('id', router.matchers.uuid())

    router
      .post('/videos/:id/remixes', '#controllers/video_remixes_controller.store')
      .where('id', router.matchers.uuid())
    router
      .get('/remixes/:id', '#controllers/video_remixes_controller.show')
      .where('id', router.matchers.uuid())

    router.group(() => {
      router.get('/', '#controllers/video_comments_controller.index')
      router.post('/', '#controllers/video_comments_controller.store')
      router.patch('/:commentId', '#controllers/video_comments_controller.update').where('commentId', router.matchers.uuid())
      router.delete('/:commentId', '#controllers/video_comments_controller.destroy').where('commentId', router.matchers.uuid())
    }).prefix('/videos/:id/comments').where('id', router.matchers.uuid())

    // Person routes
    router.get('/persons/search', '#controllers/persons_controller.search')
    router.get('/videos/:videoId/persons', '#controllers/persons_controller.index')
    router.post('/videos/:videoId/persons', '#controllers/persons_controller.sync')
    router.delete('/videos/:videoId/persons', '#controllers/persons_controller.detach')

    router.get('/search/history', '#controllers/search_history_controller.index')
    router.post('/search/history', '#controllers/search_history_controller.store')
    router.delete('/search/history', '#controllers/search_history_controller.destroy')

    // Search routes
    router.get('/persons/:personId/videos', '#controllers/search_controller.byPerson')

    // Leaderboard routes
    router.get('/leaderboard', '#controllers/leaderboard_controller.index')
    router.get('/leaderboard/me', '#controllers/leaderboard_controller.me')

    // Video status routes (for polling processing state)
    router.post('/videos/status', '#controllers/video_status_controller.checkStatus')
    router.get('/videos/:id/status', '#controllers/video_status_controller.show').where('id', router.matchers.uuid())

    router.put('/videos/:id/bookmark', '#controllers/saved_videos_controller.store').where('id', router.matchers.uuid())
    router.delete('/videos/:id/bookmark', '#controllers/saved_videos_controller.destroy').where('id', router.matchers.uuid())
    router.post('/videos/:id/reports', '#controllers/video_reports_controller.store').where('id', router.matchers.uuid())

    // Like routes (API version for AJAX calls - uses apiAuth to return 401 instead of redirect)
    router.post('/videos/:id/like', '#controllers/video_controller.toggleLike')
  })
  .prefix('/api/v1')
  .use(middleware.apiAuth())

// A signed-in member explicitly creates a read-only token for their Mac.
router.post('/api/raycast/token', async ({ auth, response }) => {
  const { default: User } = await import('#models/user')
  const token = await User.catalogTokens.create(auth.user!, ['video:read'], { name: 'MemeBank Raycast' })
  response.header('Cache-Control', 'private, no-store')
  return response.created({ token: token.value!.release() })
}).use(middleware.apiAuth())

// Protected routes
router
  .group(() => {
    // Logout
    router.post('/logout', '#controllers/auth_controller.logout')

    router.get('/notifications', '#controllers/notifications_controller.index')
    router.patch('/notifications/:id/read', '#controllers/notifications_controller.read').where('id', router.matchers.uuid())
    router.get('/saved', '#controllers/saved_videos_controller.index')
    router.get('/moderation', '#controllers/video_reports_controller.index')
    router.patch('/moderation/:id', '#controllers/video_reports_controller.review').where('id', router.matchers.uuid())

    // Dashboard - with user stats
    router.group(() => {
      router.get('/', '#controllers/playlists_controller.index')
      router.post('/', '#controllers/playlists_controller.store')
      router.get('/:id', '#controllers/playlists_controller.show')
      router.patch('/:id', '#controllers/playlists_controller.update')
      router.delete('/:id', '#controllers/playlists_controller.destroy')
      router.post('/:id/videos/:videoId', '#controllers/playlists_controller.changeVideo')
      router.delete('/:id/videos/:videoId', '#controllers/playlists_controller.changeVideo')
    }).prefix('/playlists').where('id', router.matchers.uuid()).where('videoId', router.matchers.uuid())

    router.post('/members/:id/follow', '#controllers/member_follows_controller.store').where('id', router.matchers.uuid())
    router.delete('/members/:id/follow', '#controllers/member_follows_controller.destroy').where('id', router.matchers.uuid())
    router.get('/members/:id/:kind', '#controllers/member_follows_controller.index').where('id', router.matchers.uuid()).where('kind', /followers|following/)

    router.get('/settings', '#controllers/account_settings_controller.show')
    router.patch('/settings/preferences', '#controllers/account_settings_controller.preferences')
    router.patch('/settings/password', '#controllers/account_settings_controller.password')
    router.delete('/settings/account', '#controllers/account_settings_controller.destroy')
    router.get('/profile', '#controllers/member_profiles_controller.show')
    router.patch('/profile', '#controllers/member_profiles_controller.update')
    router.get('/members/:id', '#controllers/member_profiles_controller.show').where('id', router.matchers.uuid())

    router.get('/dashboard', async ({ inertia, auth }) => {
      const { default: Video } = await import('#models/video')
      const { default: Like } = await import('#models/like')
      const { videoAssetUrl } = await import('#utils/url_helper')

      // Get user's videos count
      const videoCount = await Video.query().where('user_id', auth.user!.id).count('* as total')

      // Get total views and likes for user's videos using raw query for proper aggregation
      const { default: db } = await import('@adonisjs/lucid/services/db')
      const statsResult = await db
        .from('videos')
        .where('user_id', auth.user!.id)
        .sum('view_count as totalViews')
        .sum('like_count as totalLikes')
        .first()

      // Get user's videos (both published and pending)
      const userVideos = await Video.query()
        .where('user_id', auth.user!.id)
        .orderBy('created_at', 'desc')
        .preload('transcriptions', (q) => {
          q.where('is_current', true)
        })
        .preload('persons')

      // Get user's liked videos
      const likedVideos = await Like.query()
        .where('user_id', auth.user!.id)
        .preload('video', (q) => {
          q.where('is_published', true)
        })

      const likedVideosData = likedVideos
        .filter((l) => l.video)
        .map((l) => {
          const v = l.video!
          return {
            id: v.id,
            title: v.title,
            description: v.description,
            filePath: videoAssetUrl(v, 'media'),
            thumbnailPath: videoAssetUrl(v, 'thumbnail'),
            durationSeconds: v.durationSeconds,
            isPublished: v.isPublished,
            region: v.region,
            viewCount: v.viewCount,
            likeCount: v.likeCount,
            createdAt: v.createdAt,
            userId: v.userId,
          }
        })

      return inertia.render('dashboard', {
        stats: {
          videos: Number(videoCount[0].$extras.total) || 0,
          views: Number(statsResult?.totalViews) || 0,
          likes: Number(statsResult?.totalLikes) || 0,
          points: auth.user!.totalPoints || 0,
        },
        videos: userVideos.map((v) => ({
          id: v.id,
          title: v.title,
          description: v.description,
          filePath: videoAssetUrl(v, 'media'),
          durationSeconds: v.durationSeconds,
          thumbnailPath: videoAssetUrl(v, 'thumbnail'),
          isPublished: v.isPublished,
          region: v.region,
          viewCount: v.viewCount,
          likeCount: v.likeCount,
          createdAt: v.createdAt,
          userId: v.userId,
          persons: v.persons.map((p) => ({ id: p.id, name: p.name })),
          transcription: v.transcriptions[0]?.transcriptionText || null,
          processingStage: processingStage(v.skipAutoTranscription, v.transcriptions[0]?.status ?? null, !!v.thumbnailPath),
        })),
        likedVideos: likedVideosData.map((v) => ({
          id: v.id,
          title: v.title,
          description: v.description,
          filePath: v.filePath,
          thumbnailPath: v.thumbnailPath,
          durationSeconds: v.durationSeconds,
          isPublished: v.isPublished,
          region: v.region,
          viewCount: v.viewCount,
          likeCount: v.likeCount,
          createdAt: v.createdAt,
          userId: v.userId,
          persons: [],
        })),
      })
    })

    // Gallery - with video data (published + user's pending videos)
    router.get('/gallery', async ({ inertia, auth, session }) => {
      const { default: Video } = await import('#models/video')
      const { default: Like } = await import('#models/like')
      const { videoAssetUrl } = await import('#utils/url_helper')

      // Get published videos OR user's own videos (even if pending)
      const videos = await Video.query()
        .where((query) => {
          query.where('is_published', true).orWhere('user_id', auth.user!.id)
        })
        .orderBy('created_at', 'desc')
        .paginate(1, 20)

      // Get user's likes for these videos
      const videoIds = videos.all().map((v) => v.id)
      const userLikes = await Like.query()
        .where('user_id', auth.user!.id)
        .whereIn('video_id', videoIds)

      const likedVideoIds = new Set(userLikes.map((l) => l.videoId))

      // Transform URLs from internal (minio:9000) to public (localhost:9000)
      const transformedVideos = videos.all().map((video) => ({
        ...video.toJSON(),
        filePath: videoAssetUrl(video, 'media'),
        thumbnailPath: videoAssetUrl(video, 'thumbnail'),
        isPublished: video.isPublished,
      }))

      return inertia.render('gallery', {
        uploadedVideoId: session.flashMessages.get('uploadedVideoId') ?? null,
        videos: {
          ...videos.toJSON(),
          data: transformedVideos,
        },
        userId: auth.user!.id,
        likedVideoIds: Array.from(likedVideoIds),
        auth: {
          user: {
            id: auth.user!.id,
            fullName: auth.user!.fullName,
          },
          isLoggedIn: true,
        },
      })
    })

    // Upload page
    router.on('/upload').renderInertia('upload')

    // Video streaming route (proxy through app to avoid CORS issues)
    router.get('/videos/stream/:id', async ({ params, response, auth }) => {
      const { default: Video } = await import('#models/video')

      try {
        const video = await Video.find(params.id)
        if (!video || !canViewVideo(video, auth.user?.id)) return response.notFound()

        // Increment view count when serving video (skip for owner)
        if (video.userId !== auth.user!.id) {
          video.viewCount++
          await video.save()
        }

        // Get video content from MinIO
        const videoBuffer = await videoAssetBytes(video.filePath, video.skipAutoTranscription)

        // Determine content type from file extension
        const ext = video.filePath.split('.').pop()?.toLowerCase()
        const contentType =
          ext === 'mp4'
            ? 'video/mp4'
            : ext === 'webm'
              ? 'video/webm'
              : ext === 'ogg'
                ? 'video/ogg'
                : 'video/mp4'

        // Stream the content with proper headers for video playback
        response.header('Content-Type', contentType)
        response.header('Content-Length', videoBuffer.length.toString())
        response.header('Accept-Ranges', 'bytes')
        response.header('Cache-Control', 'private, no-store')

        return response.send(videoBuffer)
      } catch (error) {
        console.error('[Stream] Error serving video:', error)
        return response.status(500).send({ error: 'Failed to stream video' })
      }
    })

    // Video upload routes
    router.post('/videos/upload', '#controllers/video_controller.upload').use(middleware.auth())
    router.get('/videos', '#controllers/video_controller.index')
    router.get('/videos/:id', '#controllers/video_controller.show')
    router.post('/videos/:id/publish', '#controllers/video_controller.publish')
    router.get('/videos/:id/url', '#controllers/video_controller.getSignedUrl')
    router.delete('/videos/:id', '#controllers/video_controller.delete')
    // Note: Like route is now only available via API at /api/v1/videos/:id/like
    router.get('/videos/:id/download', '#controllers/video_controller.download')
  })
  .use(middleware.auth())
