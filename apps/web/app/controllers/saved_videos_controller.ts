import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'

export default class SavedVideosController {
  async index({ auth, request, response, inertia }: HttpContext) {
    const userId = auth.user!.id
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()
    const items = await db
      .from('saved_videos as s')
      .join('videos as v', 'v.id', 's.video_id')
      .where('s.user_id', userId)
      .where((q) => q.where('v.is_published', true).orWhere('v.user_id', userId))
      .select('v.id', 'v.title')
      .orderBy('s.saved_at', 'desc')
      .orderBy('v.id')
      .paginate(page, 25)
    response.header('Cache-Control', 'private, no-store')
    return inertia.render('saved_videos', { videos: items.all(), page, lastPage: items.lastPage })
  }
  async store({ auth, params, response }: HttpContext) {
    const userId = auth.user!.id
    const result = await db.rawQuery(
      `insert into saved_videos (user_id,video_id)
      select ?,id from videos where id=? and (is_published or user_id=?)
      on conflict (user_id,video_id) do nothing returning video_id`,
      [userId, params.id, userId]
    )
    if (
      !result.rows.length &&
      !(await db
        .from('videos')
        .where('id', params.id)
        .where((q) => q.where('is_published', true).orWhere('user_id', userId))
        .first())
    )
      return response.notFound()
    return response.ok({ saved: true })
  }
  async destroy({ auth, params, response }: HttpContext) {
    await db.from('saved_videos').where({ user_id: auth.user!.id, video_id: params.id }).delete()
    return response.ok({ saved: false })
  }
}
