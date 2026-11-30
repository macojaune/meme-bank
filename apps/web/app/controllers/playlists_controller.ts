import type { HttpContext } from '@adonisjs/core/http'
import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import Playlist from '#models/playlist'
import PlaylistVideo from '#models/playlist_video'
import Video from '#models/video'
import { canViewVideo } from '#services/video_access'

const fields = vine.compile(
  vine.object({
    name: vine.string().trim().minLength(1).maxLength(120),
    description: vine.string().trim().maxLength(500).nullable().optional(),
    add: vine.string().uuid().optional(),
  })
)
function summary(p: Playlist) {
  return { id: p.id, name: p.name, description: p.description }
}
function owned(ctx: HttpContext) {
  return Playlist.query().where('user_id', ctx.auth.user!.id).where('id', ctx.params.id)
}
function pageOf(ctx: HttpContext) {
  const p = Number(ctx.request.input('page', 1))
  return Number.isSafeInteger(p) && p > 0 && p <= 100000 ? p : 0
}

export default class PlaylistsController {
  async index(ctx: HttpContext) {
    const page = pageOf(ctx)
    if (!page) return ctx.response.badRequest()
    const input = ctx.request.input('add')
    const add =
      typeof input === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input)
        ? await Video.find(input)
        : null
    if (input && (!add || !canViewVideo(add, ctx.auth.user!.id))) return ctx.response.notFound()
    const lists = await Playlist.query()
      .where('user_id', ctx.auth.user!.id)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .paginate(page, 25)
    return ctx.inertia.render('playlists', {
      lists: lists.all().map(summary),
      add: add ? { id: add.id, title: add.title } : null,
      page,
      lastPage: lists.lastPage,
    })
  }

  async show(ctx: HttpContext) {
    const list = await owned(ctx).first()
    if (!list) return ctx.response.notFound()
    const page = pageOf(ctx)
    if (!page) return ctx.response.badRequest()
    const entries = await list
      .related('videos')
      .query()
      .select('videos.id', 'videos.title')
      .where((q) => q.where('is_published', true).orWhere('videos.user_id', ctx.auth.user!.id))
      .orderBy('playlist_videos.position')
      .orderBy('videos.id')
      .paginate(page, 25)
    return ctx.inertia.render('playlist', {
      list: summary(list),
      videos: entries.all().map((v) => ({ id: v.id, title: v.title })),
      page,
      lastPage: entries.lastPage,
    })
  }

  async store(ctx: HttpContext) {
    const { name, description, add } = await ctx.request.validateUsing(fields)
    if ([name, description].some((s) => s?.includes('\0')))
      return ctx.response.unprocessableEntity()
    const video = add ? await Video.find(add) : null
    if (add && (!video || !canViewVideo(video, ctx.auth.user!.id))) return ctx.response.notFound()
    const list = await db.transaction(async (client) => {
      const created = await Playlist.create(
        {
          userId: ctx.auth.user!.id,
          name,
          description: description || null,
          slug: randomUUID(),
          visibility: 'private',
          videoCount: video ? 1 : 0,
        },
        { client }
      )
      if (video)
        await PlaylistVideo.create(
          { playlistId: created.id, videoId: video.id, position: 1 },
          { client }
        )
      return created
    })
    return ctx.response.redirect('/playlists/' + list.id)
  }

  async update(ctx: HttpContext) {
    const list = await owned(ctx).first()
    if (!list) return ctx.response.notFound()
    const { name, description } = await ctx.request.validateUsing(fields)
    if ([name, description].some((s) => s?.includes('\0')))
      return ctx.response.unprocessableEntity()
    await list.merge({ name, description: description || null }).save()
    return ctx.response.redirect('/playlists/' + list.id)
  }

  async destroy(ctx: HttpContext) {
    const list = await owned(ctx).first()
    if (!list) return ctx.response.notFound()
    await list.delete()
    return ctx.response.redirect('/playlists')
  }

  async changeVideo(ctx: HttpContext) {
    const adding = ctx.request.method() === 'POST'
    return db.transaction(async (client) => {
      const list = await Playlist.query({ client })
        .where('user_id', ctx.auth.user!.id)
        .where('id', ctx.params.id)
        .forUpdate()
        .first()
      if (!list) return ctx.response.notFound()
      const videoId = ctx.params.videoId
      const entries = () => PlaylistVideo.query({ client }).where('playlist_id', list.id)
      if (adding) {
        const video = await Video.find(videoId, { client })
        if (!video || !canViewVideo(video, ctx.auth.user!.id)) return ctx.response.notFound()
        if (!(await entries().where('video_id', videoId).first())) {
          const last = await entries().orderBy('position', 'desc').first()
          await PlaylistVideo.create(
            { playlistId: list.id, videoId, position: (last?.position ?? 0) + 1 },
            { client }
          )
        }
      } else await entries().where('video_id', videoId).delete()
      const count = await entries().count('* as total').first()
      await list.merge({ videoCount: Number(count?.$extras.total ?? 0) }).save()
      return ctx.response.redirect('/playlists/' + list.id)
    })
  }
}
