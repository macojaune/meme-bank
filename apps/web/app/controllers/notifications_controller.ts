import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import Notification from '#models/notification'
import Video from '#models/video'

export default class NotificationsController {
  async index({ auth, request, inertia, response }: HttpContext) {
    const userId = auth.user!.id
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()

    const items = await Notification.query()
      .where('user_id', userId)
      .preload('actor', (query) => query.select('id', 'full_name'))
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .paginate(page, 25)
    const ids = items
      .all()
      .flatMap((n) => (n.resourceType === 'video' && n.resourceId ? [n.resourceId] : []))
    const videos = ids.length
      ? await Video.query()
          .select('id', 'title')
          .whereIn('id', ids)
          .where((query) => query.where('is_published', true).orWhere('user_id', userId))
      : []
    const visibleVideos = new Map(videos.map((video) => [video.id, video.title || 'Sans titre']))

    response.header('Cache-Control', 'private, no-store')
    return inertia.render('notifications', {
      notifications: items.all().map((item) => ({
        id: item.id,
        title: item.title,
        isRead: item.isRead,
        createdAt: item.createdAt.toISO(),
        actor: item.actor ? { id: item.actor.id, name: item.actor.fullName || 'Membre' } : null,
        video:
          item.resourceType === 'video' && item.resourceId && visibleVideos.has(item.resourceId)
            ? { id: item.resourceId, title: visibleVideos.get(item.resourceId) }
            : null,
      })),
      page,
      lastPage: items.lastPage,
    })
  }

  async read({ auth, params, request, response }: HttpContext) {
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()
    const updated = await db.rawQuery(
      `update notifications
       set is_read = true, is_seen = true, read_at = coalesce(read_at, current_timestamp),
           updated_at = case when is_read then updated_at else current_timestamp end
       where id = ? and user_id = ? returning id`,
      [params.id, auth.user!.id]
    )
    if (!updated.rows.length) return response.notFound()
    return response.redirect(page === 1 ? '/notifications' : '/notifications?page=' + page)
  }
}
