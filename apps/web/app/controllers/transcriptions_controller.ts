import { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import logger from '@adonisjs/core/services/logger'
import emitter from '@adonisjs/core/services/emitter'
import db from '@adonisjs/lucid/services/db'
import { notifyMember } from '#services/member_notification'
import { recordCorrectionForDigest } from '#services/correction_digest'
import { canViewVideo } from '#services/video_access'
import Video from '#models/video'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { excerptTranscript } from '#services/remix_transcription'
import TranscriptionCorrected from '#events/transcription_corrected'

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

      return response.ok({
        data: {
          id: transcription.id,
          text: transcription.transcriptionText,
          segments:
            transcription.status === TranscriptionStatus.FAILED ||
            transcription.transcriptionText.startsWith('[Transcription placeholder')
              ? []
              : (excerptTranscript(transcription, 0, Number.MAX_SAFE_INTEGER)?.segments ?? []),
          language: transcription.language,
          status: transcription.status,
          confidence: transcription.confidence,
          revisionNumber: transcription.revisionNumber,
          pointsAwarded: transcription.pointsAwarded,
          correctedByUserId: transcription.correctedByUserId,
          createdAt: transcription.createdAt,
        },
      })
    } catch (error) {
      return response.internalServerError({
        error: 'Failed to fetch transcription',
        message: error instanceof Error ? error.message : 'Unknown error',
      })
    }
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
