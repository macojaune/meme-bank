import { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import logger from '@adonisjs/core/services/logger'
import emitter from '@adonisjs/core/services/emitter'
import db from '@adonisjs/lucid/services/db'
import { notifyMember } from '#services/member_notification'
import { recordCorrectionForDigest } from '#services/correction_digest'
import { canViewVideo, mediaVersion } from '#services/video_access'
import Video from '#models/video'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { excerptTranscript } from '#services/remix_transcription'
import TranscriptionCorrected from '#events/transcription_corrected'

function isEmpty(transcription: VideoTranscription) {
  return (
    transcription.status === TranscriptionStatus.FAILED ||
    !transcription.transcriptionText.trim() ||
    transcription.transcriptionText.startsWith('[Transcription placeholder')
  )
}

function present(transcription: VideoTranscription) {
  const canAdd = isEmpty(transcription)
  return {
    id: transcription.id,
    text: transcription.transcriptionText,
    canAdd,
    segments: canAdd
      ? []
      : (excerptTranscript(transcription, 0, Number.MAX_SAFE_INTEGER)?.segments ?? []),
    language: transcription.language,
    status: transcription.status,
    confidence: transcription.confidence ?? null,
    revisionNumber: transcription.revisionNumber,
    pointsAwarded: transcription.pointsAwarded,
    correctedByUserId: transcription.correctedByUserId,
    createdAt: transcription.createdAt,
  }
}

export default class TranscriptionsController {
  /**
   * Get current transcription for a video
   */
  async show({ params, response, auth }: HttpContext) {
    try {
      const video = await Video.find(params.videoId)
      if (!video || !canViewVideo(video, auth.user?.id)) return response.notFound()

      const transcription = await VideoTranscription.query()
        .where('videoId', video.id)
        .where('isCurrent', true)
        .first()

      if (!transcription) {
        return response.notFound({
          error: 'Transcription not found',
          message: 'This video has not been transcribed yet',
        })
      }

      return response.ok({ data: present(transcription) })
    } catch (error) {
      return response.internalServerError({
        error: 'Failed to fetch transcription',
        message: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }

  async store({ params, request, response, auth }: HttpContext) {
    const actor = auth.user!
    const input = request.input('text')
    if (
      typeof input !== 'string' ||
      !input.trim() ||
      input.includes('\0') ||
      input.trim().startsWith('[Transcription placeholder') ||
      Buffer.byteLength(input) > 65536
    ) {
      return response.unprocessableEntity({
        message: 'Saisis une transcription valide de 64 Kio maximum.',
      })
    }
    const text = input.trim()
    return db.transaction(async (client) => {
      // Share the lock with corrections, the transcription worker and video edits.
      const video = await Video.query({ client }).where('id', params.videoId).forUpdate().first()
      if (!video || !canViewVideo(video, actor.id)) return response.notFound()
      if (request.input('mediaVersion') !== mediaVersion(video)) {
        return response.conflict({
          message: 'La vidéo a changé. Rouvre sa fiche avant de la transcrire.',
        })
      }
      const current = await VideoTranscription.query({ client })
        .where({ videoId: video.id, isCurrent: true })
        .first()
      if (current && !isEmpty(current)) {
        if (current.transcriptionText === text) return response.ok({ data: present(current) })
        return response.conflict({
          message:
            'Une transcription vient d’être ajoutée. Ton texte n’a pas remplacé la version enregistrée.',
          data: present(current),
        })
      }
      if (!current && !video.skipAutoTranscription) {
        return response.conflict({ message: 'La transcription automatique est encore en cours.' })
      }
      if (current) await current.merge({ isCurrent: false }).save()
      const now = DateTime.now()
      const revision = await VideoTranscription.create(
        {
          videoId: video.id,
          revisionNumber: (current?.revisionNumber ?? 0) + 1,
          status: TranscriptionStatus.COMMUNITY_CORRECTED,
          transcriptionText: text,
          language: current?.language || 'fr',
          correctedByUserId: actor.id,
          isCurrent: true,
          pointsAwarded: 0,
          generatedAt: now,
          correctedAt: now,
        },
        { client }
      )
      return response.created({ data: present(revision) })
    })
  }

  /**
   * Submit a community correction
   */
  async correct({ params, request, response, auth }: HttpContext) {
    try {
      if (!auth.user) {
        return response.unauthorized({ error: 'Authentication required' })
      }

      const actor = auth.user
      const { text, reason } = request.only(['text', 'reason'])
      if (typeof text !== 'string' || !text.trim()) {
        return response.badRequest({ error: 'Text is required' })
      }
      const result = await db.transaction(async (trx) => {
        const video = await Video.query({ client: trx })
          .where('id', params.videoId)
          .forUpdate()
          .first()
        if (!video || !canViewVideo(video, actor.id)) return { missing: true } as const
        const current = await VideoTranscription.query({ client: trx })
          .where('video_id', video.id)
          .where('is_current', true)
          .first()
        if (!current) return { missing: true } as const
        if (current.transcriptionText === text.trim()) return { changed: false } as const
        await current.merge({ isCurrent: false }).save()
        const revision = await VideoTranscription.create(
          {
            videoId: video.id,
            revisionNumber: current.revisionNumber + 1,
            status: TranscriptionStatus.COMMUNITY_CORRECTED,
            transcriptionText: text.trim(),
            language: current.language,
            correctedByUserId: actor.id,
            isCurrent: true,
            pointsAwarded: 10,
            correctionReason: reason || null,
            generatedAt: current.generatedAt,
            correctedAt: DateTime.now(),
          },
          { client: trx }
        )
        await notifyMember(trx, {
          type: 'correction',
          recipientId: video.userId,
          actorId: actor.id,
          videoId: video.id,
        })
        await recordCorrectionForDigest(trx, {
          ownerId: video.userId,
          actorId: actor.id,
          revisionId: revision.id,
        })
        return { changed: true, revision } as const
      })
      if ('missing' in result)
        return response.notFound({ error: 'No visible transcription to correct' })
      if (result.changed) {
        await emitter.emit(
          TranscriptionCorrected,
          new TranscriptionCorrected(result.revision, actor)
        )
      }

      // Redirect back for Inertia (stay in modal, page will reload via router.reload())
      return response.redirect().back()
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : 'Unknown error' },
        'Failed to submit correction'
      )
      return response.internalServerError({
        error: 'Failed to submit correction',
        message: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }

  /**
   * Get all revisions for a video
   */
  async history({ params, response, auth }: HttpContext) {
    try {
      const video = await Video.find(params.videoId)
      if (!video || !canViewVideo(video, auth.user?.id)) return response.notFound()

      const transcriptions = await VideoTranscription.query()
        .where('videoId', video.id)
        .orderBy('revisionNumber', 'desc')

      return response.ok({
        data: transcriptions.map((t) => ({
          id: t.id,
          text: t.transcriptionText,
          status: t.status,
          revisionNumber: t.revisionNumber,
          pointsAwarded: t.pointsAwarded,
          correctedByUserId: t.correctedByUserId,
          createdAt: t.createdAt,
        })),
      })
    } catch (error) {
      return response.internalServerError({
        error: 'Failed to fetch transcription history',
        message: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }
}
