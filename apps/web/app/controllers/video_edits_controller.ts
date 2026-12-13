import { createHash, randomUUID } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import Video from '#models/video'
import VideoEdit from '#models/video_edit'
import { canManageVideo, canViewVideo, coverVersion, mediaVersion } from '#services/video_access'
import { enqueueVideoJob } from '#services/video_processing_queue'
import {
  coverValidator,
  editValidator,
  invalidSelection,
  keyValidator,
} from '#validators/video_selection'

function status(edit: VideoEdit) {
  return {
    id: edit.id,
    status: edit.status,
    videoId: edit.status === 'ready' ? edit.videoId : null,
    error: edit.error,
  }
}

export default class VideoEditsController {
  store(ctx: HttpContext) {
    return this.enqueue(ctx, false)
  }

  cover(ctx: HttpContext) {
    return this.enqueue(ctx, true)
  }

  private async enqueue({ auth, params, request, response }: HttpContext, coverOnly: boolean) {
    response.header('Cache-Control', 'private, no-store')
    const user = auth.user!
    const { key } = await keyValidator.validate({ key: request.header('Idempotency-Key') })
    const data = coverOnly
      ? { ...(await request.validateUsing(coverValidator)), startMs: 0, crop: undefined }
      : await request.validateUsing(editValidator)
    const error = coverOnly
      ? data.coverMs! >= data.endMs
        ? 'Choisis une image dans la vidéo.'
        : null
      : invalidSelection(data, true)
    if (error) return response.unprocessableEntity({ error })

    const fingerprint = createHash('sha256')
      .update(JSON.stringify([params.id, data]))
      .digest('hex')
    const reservation = await db.transaction(async (client) => {
      const video = await Video.query({ client }).where('id', params.id).forUpdate().first()
      if (!video || !canViewVideo(video, user.id)) return 'missing'
      if (!canManageVideo(video, user)) return 'forbidden'

      const criteria = { requesterId: user.id, idempotencyKey: key.toLowerCase() }
      const previous = await VideoEdit.query({ client }).where(criteria).first()
      if (previous) return previous.fingerprint === fingerprint ? previous : 'conflict'
      const version = 'coverVersion' in data ? data.coverVersion : data.mediaVersion
      if (version !== (coverOnly ? coverVersion(video) : mediaVersion(video))) return 'conflict'

      await client.knexClient
        .table('video_edits')
        .insert({
          id: randomUUID(),
          video_id: video.id,
          requester_id: user.id,
          idempotency_key: criteria.idempotencyKey,
          fingerprint,
          private_disk: video.skipAutoTranscription,
          source_version: version,
          cover_only: coverOnly,
          start_ms: data.startMs,
          end_ms: data.endMs,
          crop: data.crop ? JSON.stringify(data.crop) : null,
          cover_ms: data.coverMs ?? null,
          created_at: new Date(),
          updated_at: new Date(),
        })
        .onConflict(['requester_id', 'idempotency_key'])
        .ignore()
      const edit = await VideoEdit.query({ client }).where(criteria).firstOrFail()
      return edit.fingerprint === fingerprint ? edit : 'conflict'
    })

    if (reservation === 'missing') return response.notFound()
    if (reservation === 'forbidden') return response.forbidden()
    if (reservation === 'conflict') {
      return response.conflict({
        error: 'Cette vidéo a changé. Rouvre sa fiche avant de la modifier.',
      })
    }
    if (reservation.status === 'queued') {
      try {
        await enqueueVideoJob('remix', { editId: reservation.id }, 'video-edit-' + reservation.id)
      } catch {
        return response.serviceUnavailable({
          error: 'Le montage est indisponible. Réessaie dans un instant.',
        })
      }
    }
    return response.status(202).send(status(reservation))
  }

  async show({ auth, params, response }: HttpContext) {
    response.header('Cache-Control', 'private, no-store')
    const edit = await VideoEdit.query()
      .where({ id: params.id, requesterId: auth.user!.id })
      .first()
    return edit ? response.ok(status(edit)) : response.notFound()
  }
}
