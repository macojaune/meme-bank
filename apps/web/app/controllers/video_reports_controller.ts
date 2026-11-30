import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import Report from '#models/report'
import Video from '#models/video'
import { reportReasons, type ReportReason } from '../../shared/video_reports.js'

const reportInput = vine.compile(
  vine.object({
    reason: vine.enum(Object.keys(reportReasons) as ReportReason[]),
    description: vine
      .string()
      .trim()
      .maxLength(1500)
      .regex(/^[^\u0000]*$/u)
      .optional(),
  })
)
const reviewInput = vine.compile(
  vine.object({ status: vine.enum(['resolved', 'dismissed'] as const) })
)

export default class VideoReportsController {
  async store({ auth, params, request, response }: HttpContext) {
    const { reason, description } = await request.validateUsing(reportInput)
    const reporterId = auth.user!.id
    return db.transaction(async (client) => {
      const video = await Video.query({ client })
        .where('id', params.id)
        .where('is_published', true)
        .forUpdate()
        .first()
      if (!video) return response.notFound()
      const existing = await Report.query({ client })
        .where({ reporterId, videoId: video.id, status: 'pending' })
        .first()
      if (existing) return response.ok({ received: true })
      await Report.create(
        {
          reporterId,
          videoId: video.id,
          reportType: reason,
          description: description || null,
          status: 'pending',
        },
        { client }
      )
      return response.created({ received: true })
    })
  }

  async index({ auth, request, response, inertia }: HttpContext) {
    if (!auth.user!.canReviewReports) return response.forbidden()
    const page = Number(request.input('page', 1))
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return response.badRequest()
    const status = request.input('state', 'pending')
    if (!['pending', 'resolved', 'dismissed'].includes(status)) return response.badRequest()
    const reports = await Report.query()
      .where('status', status)
      .preload('video', (q) => q.select('id', 'title', 'is_published'))
      .select('*')
      .select(
        db.raw(
          "(select count(distinct r.reporter_id) from reports r where r.video_id=reports.video_id and r.status='pending') as reporters"
        )
      )
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .paginate(page, 20)
    response.header('Cache-Control', 'private, no-store')
    return inertia.render('video_reports', {
      status,
      page,
      lastPage: reports.lastPage,
      entries: reports.all().map((r) => ({
        id: r.id,
        videoId: r.video.isPublished ? r.videoId : null,
        title: r.video.isPublished ? r.video.title || 'Sans titre' : 'Vidéo retirée de la banque',
        reason: reportReasons[r.reportType as ReportReason] ?? 'Autre motif',
        description: r.description,
        reporters: Number(r.$extras.reporters),
        date: r.createdAt.toISODate(),
      })),
    })
  }
  async review({ auth, params, request, response }: HttpContext) {
    if (!auth.user!.canReviewReports) return response.forbidden()
    const { status } = await request.validateUsing(reviewInput)
    await db.transaction(async (client) => {
      const report = await Report.query({ client }).where('id', params.id).forUpdate().firstOrFail()
      if (report.status === 'pending')
        await report.merge({ status, adminId: auth.user!.id, resolvedAt: DateTime.now() }).save()
    })
    return response.redirect('/moderation')
  }
}
