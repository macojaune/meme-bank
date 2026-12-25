import type { HttpContext } from '@adonisjs/core/http'
import vine from '@vinejs/vine'
import { recordComment, reverseModeratedGain } from '#services/zikak/ledger'
import Comment from '#models/comment'
import type User from '#models/user'
import Video from '#models/video'
import UserSetting from '#models/user_setting'
import db from '@adonisjs/lucid/services/db'
import { notifyMember } from '#services/member_notification'
import { canViewVideo } from '#services/video_access'

const validateContent = vine.compile(
  vine.object({
    content: vine
      .string()
      .trim()
      .minLength(1)
      .maxLength(2000)
      .regex(/^[^\0]+$/u),
  })
)

async function visibleVideo(ctx: HttpContext) {
  const video = await Video.find(ctx.params.id)
  return video && canViewVideo(video, ctx.auth.user!.id) ? video : null
}

async function commentsOpen(video: Video) {
  if (!video.userId) return true
  const settings = await UserSetting.findBy('userId', video.userId)
  return settings?.allowComments !== false
}

function canDelete(comment: Comment, video: Video, actor: User) {
  return comment.userId === actor.id || (actor.isAdmin === true && video.isPublished)
}

function present(comment: Comment, video: Video, actor: User) {
  return {
    id: comment.id,
    content: comment.content,
    author: comment.user?.fullName || 'Membre',
    isMine: comment.userId === actor.id,
    canDelete: canDelete(comment, video, actor),
  }
}

export default class VideoCommentsController {
  async index(ctx: HttpContext) {
    const video = await visibleVideo(ctx)
    if (!video) return ctx.response.notFound()
    const page = Number(ctx.request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return ctx.response.badRequest()
    const rows = await Comment.query()
      .where('video_id', video.id)
      .where('is_hidden', false)
      .preload('user', (query) => query.select('id', 'full_name'))
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .paginate(page, 20)
    return {
      comments: rows.all().map((row) => present(row, video, ctx.auth.user!)),
      page,
      lastPage: rows.lastPage,
      canPost: await commentsOpen(video),
    }
  }

  async store(ctx: HttpContext) {
    const video = await visibleVideo(ctx)
    if (!video) return ctx.response.notFound()
    if (!(await commentsOpen(video))) return ctx.response.forbidden()
    const { content } = await ctx.request.validateUsing(validateContent)
    const actorId = ctx.auth.user!.id
    const comment = await db.transaction(async (trx) => {
      const current = await Video.query({ client: trx }).where('id', video.id).forUpdate().first()
      if (!current || !canViewVideo(current, actorId)) return null
      const created = await Comment.create(
        { videoId: current.id, userId: actorId, content },
        { client: trx }
      )
      await recordComment(trx, current, ctx.auth.user!, created)
      await notifyMember(trx, {
        type: 'comment',
        recipientId: current.userId,
        actorId,
        videoId: current.id,
      })
      return created
    })
    if (!comment) return ctx.response.notFound()
    await comment.load('user', (query) => query.select('id', 'full_name'))
    return ctx.response.created(present(comment, video, ctx.auth.user!))
  }

  private async ownComment(ctx: HttpContext) {
    const video = await visibleVideo(ctx)
    if (!video) return null
    return Comment.query()
      .where('id', ctx.params.commentId)
      .where('video_id', video.id)
      .where('user_id', ctx.auth.user!.id)
      .where('is_hidden', false)
      .first()
  }

  async update(ctx: HttpContext) {
    const comment = await this.ownComment(ctx)
    if (!comment) return ctx.response.notFound()
    const { content } = await ctx.request.validateUsing(validateContent)
    comment.content = content
    await comment.save()
    return ctx.response.noContent()
  }

  async destroy(ctx: HttpContext) {
    const actor = ctx.auth.user!
    const removed = await db.transaction(async (client) => {
      const video = await Video.query({ client }).where('id', ctx.params.id).forUpdate().first()
      if (!video || !canViewVideo(video, actor.id)) return false
      const comment = await Comment.query({ client })
        .where({ id: ctx.params.commentId, videoId: video.id, isHidden: false })
        .forUpdate()
        .first()
      if (!comment || !canDelete(comment, video, actor)) return false
      if (comment.userId !== actor.id) {
        await reverseModeratedGain(client, actor, 'comment', comment.id)
      }
      // Preserve replies and the first-comment slot, even after moderation.
      await comment.merge({ content: '', isHidden: true }).save()
      return true
    })
    return removed ? ctx.response.noContent() : ctx.response.notFound()
  }
}
