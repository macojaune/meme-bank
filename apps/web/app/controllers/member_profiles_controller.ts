import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import User from '#models/user'
import UserFollower from '#models/user_follower'
import UserProfile from '#models/user_profile'
import Video from '#models/video'
import { videoAssetUrl } from '#utils/url_helper'

const profileValidator = vine.compile(
  vine.object({
    displayName: vine.string().trim().minLength(1).maxLength(100),
    bio: vine.string().trim().maxLength(500).nullable().optional(),
  })
)

export default class MemberProfilesController {
  async show({ auth, params, request, inertia, response }: HttpContext) {
    const member = await User.find(params.id ?? auth.user!.id)
    if (!member) return response.notFound()
    const own = member.id === auth.user!.id
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()
    const videos = Video.query().where('user_id', member.id)
    if (!own) videos.where('is_published', true)
    const [profile, totals, uploads, relationship] = await Promise.all([
      UserProfile.findBy('userId', member.id),
      videos
        .clone()
        .pojo<{ views: string | null; likes: string | null }>()
        .sum('view_count as views')
        .sum('like_count as likes')
        .first(),
      videos.orderBy('created_at', 'desc').orderBy('id', 'desc').paginate(page, 20),
      own
        ? null
        : UserFollower.query()
            .where('follower_id', auth.user!.id)
            .where('following_id', member.id)
            .first(),
    ])
    response.header('Cache-Control', 'private, no-store')
    return inertia.render('member_profile', {
      member: {
        id: member.id,
        name: profile?.displayName || member.fullName || 'Membre',
        bio: profile?.bio ?? '',
      },
      own,
      following: relationship ? (relationship.isApproved ? 'approved' : 'pending') : null,
      stats: {
        videos: uploads.total,
        views: Number(totals?.views ?? 0),
        likes: Number(totals?.likes ?? 0),
      },
      videos: uploads.all().map((v) => ({
        id: v.id,
        title: v.title,
        published: v.isPublished,
        thumbnail: videoAssetUrl(v, 'thumbnail'),
      })),
      page,
      lastPage: uploads.lastPage,
    })
  }

  async update({ auth, request, response }: HttpContext) {
    const data = await request.validateUsing(profileValidator)
    if ([data.displayName, data.bio].some((text) => text?.includes('\0')))
      return response.unprocessableEntity()
    await db.transaction(async (trx) => {
      const member = await User.query({ client: trx })
        .where('id', auth.user!.id)
        .forUpdate()
        .firstOrFail()
      const profile = await UserProfile.query({ client: trx }).where('user_id', member.id).first()
      const fields = { displayName: data.displayName, bio: data.bio || null }
      if (profile) await profile.merge(fields).save()
      else
        await UserProfile.create(
          { userId: member.id, username: member.id, ...fields },
          { client: trx }
        )
      await member.merge({ fullName: data.displayName }).save()
    })
    return response.redirect('/profile')
  }
}
