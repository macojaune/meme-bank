import type { HttpContext } from '@adonisjs/core/http'
import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import { notifyMember } from '#services/member_notification'

export default class MemberFollowsController {
  async store({ auth, params, response }: HttpContext) {
    if (params.id === auth.user!.id) return response.badRequest()
    if (!(await User.find(params.id))) return response.notFound()
    const actorId = auth.user!.id
    await db.transaction(async (trx) => {
      const inserted = await trx.rawQuery(
        'insert into user_followers (id, follower_id, following_id, created_at) values (?, ?, ?, now()) on conflict (follower_id, following_id) do nothing returning id',
        [randomUUID(), actorId, params.id]
      )
      if (inserted.rows.length) {
        await notifyMember(trx, { type: 'follow', actorId, recipientId: params.id })
      }
    })
    return response.redirect('/members/' + params.id)
  }

  async destroy({ auth, params, response }: HttpContext) {
    await db
      .from('user_followers')
      .where('follower_id', auth.user!.id)
      .where('following_id', params.id)
      .delete()
    return response.redirect('/members/' + params.id)
  }

  async index({ params, request, inertia, response }: HttpContext) {
    const profile = await User.query().where('id', params.id).select('id', 'full_name').first()
    if (!profile) return response.notFound()
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()
    const relation = params.kind === 'followers' ? 'followers' : 'following'
    const list = await profile
      .related(relation)
      .query()
      .select('users.id', 'users.full_name')
      .wherePivot('is_approved', true)
      .orderBy('user_followers.created_at', 'desc')
      .orderBy('users.id')
      .paginate(page, 25)
    response.header('Cache-Control', 'private, no-store')
    return inertia.render('member_connections', {
      profile: { id: profile.id, name: profile.fullName || 'Membre' },
      relation,
      members: list.all().map((user) => ({ id: user.id, name: user.fullName || 'Membre' })),
      page,
      lastPage: list.lastPage,
    })
  }
}
