import { validate as isUuid } from 'uuid'
import type { HttpContext } from '@adonisjs/core/http'
import { videoAssetUrl } from '#utils/url_helper'
import Video from '#models/video'
import { searchVideos } from '#services/video_search'
import { DateTime } from 'luxon'
import Person from '#models/person'
import logger from '@adonisjs/core/services/logger'

export default class SearchController {
  /**
   * Universal search across videos with filters
   */
  async search({ request, response, auth }: HttpContext) {
    try {
      const rawVideoIds = request.input('videoIds')
      let videoIds: string[] | undefined
      if (rawVideoIds !== undefined) {
        // The query parser expands literal commas; URLSearchParams encodes them as %2C.
        videoIds = Array.isArray(rawVideoIds)
          ? rawVideoIds
          : typeof rawVideoIds === 'string'
            ? rawVideoIds.split(',', 9)
            : []
        if (!videoIds.length || videoIds.length > 8 || !videoIds.every((id) => isUuid(id))) {
          return response.badRequest({
            error: 'videoIds must contain 1 to 8 comma-separated UUIDs',
          })
        }
      }

      const query = request.input('q', '')
      const region = request.input('region', '')
      const rawPeople = request.input('personId', '')
      const personIds =
        typeof rawPeople === 'string' ? (rawPeople ? rawPeople.split(',') : []) : rawPeople
      const mode = request.input('mode')
      const grouping = request.input('groupFamilies', '0')
      if (
        (mode !== undefined && !['all', 'originals', 'remixes', 'mine'].includes(mode)) ||
        !['0', '1'].includes(grouping)
      ) {
        return response.badRequest({ error: 'Mode de recherche invalide.' })
      }
      if (mode === 'mine' && !auth.user) {
        return response.forbidden({ error: 'Une session membre est requise pour vos créations.' })
      }
      const sortBy = request.input('sortBy')
      const page = Number(request.input('page', 1))
      const limit = Number(request.input('limit', 20))
      const since = request.input('since', '')
      const minViews = request.input('minViews', '')
      if (
        typeof query !== 'string' ||
        query.length > 500 ||
        query.includes('\u0000') ||
        typeof region !== 'string' ||
        region.includes('\u0000') ||
        !Array.isArray(personIds) ||
        !personIds.every((id: unknown) => typeof id === 'string' && isUuid(id)) ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        typeof since !== 'string' ||
        (since && (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !DateTime.fromISO(since).isValid)) ||
        (minViews !== '' && (!/^\d{1,9}$/.test(String(minViews)) || Array.isArray(minViews)))
      ) {
        return response.badRequest({ error: 'Paramètres de recherche invalides.' })
      }

      const { videos, matchFor } = await searchVideos({
        query: query.trim(),
        region,
        personIds,
        sortBy,
        page,
        limit,
        since,
        minViews,
        videoIds,
        mode: mode ?? 'all',
        groupFamilies: grouping === '1',
        memberId: auth.user?.id,
        // Existing clients can explicitly request their own imports. New shared
        // modes must never include drafts, even with this legacy flag.
        includeOwnImports:
          mode === undefined && grouping === '0' && request.input('includeOwnImports') === '1',
      })
      const results = videos.all().map((video) => ({
        match: matchFor(video),
        isRemix: video.$extras.is_remix,
        family: video.$extras.family_count ? { count: video.$extras.family_count } : undefined,
        id: video.id,
        title: video.title,
        description: video.description,
        filePath: videoAssetUrl(video, 'media'),
        thumbnailPath: videoAssetUrl(video, 'thumbnail'),
        skipAutoTranscription: video.skipAutoTranscription,
        durationSeconds: video.durationSeconds,
        viewCount: video.viewCount,
        likeCount: video.likeCount,
        isPublished: video.isPublished,
        region: video.region,
        createdAt: video.createdAt,
        userId: video.userId,
        tags: video.tags.map(({ id, name }) => ({ id, name })),
        persons: video.persons.map((p) => ({
          id: p.id,
          name: p.name,
          socialMediaHandle: p.socialMediaHandle,
        })),
        transcription: video.transcriptions[0]
          ? {
              text: video.transcriptions[0].transcriptionText,
              language: video.transcriptions[0].language,
            }
          : null,
      }))

      return response.ok({
        data: results,
        meta: videos.getMeta(),
      })
    } catch (error) {
      logger.error({ err: error }, 'Search error')
      return response.internalServerError({ error: 'Search failed' })
    }
  }

  /**
   * Get videos by specific person
   */
  async byPerson({ params, response }: HttpContext) {
    try {
      const person = await Person.findOrFail(params.personId)

      const videos = await Video.query()
        .where('is_published', true)
        .whereHas('persons', (q) => {
          q.where('person_id', params.personId)
        })
        .orderBy('created_at', 'desc')
        .exec()

      const formattedVideos = videos.map((video) => ({
        id: video.id,
        title: video.title,
        thumbnailPath: videoAssetUrl(video, 'thumbnail'),
        skipAutoTranscription: video.skipAutoTranscription,
        viewCount: video.viewCount,
        likeCount: video.likeCount,
        region: video.region,
        createdAt: video.createdAt,
      }))

      return response.ok({
        person: {
          id: person.id,
          name: person.name,
          socialMediaHandle: person.socialMediaHandle,
          platform: person.platform,
        },
        videos: formattedVideos,
        total: formattedVideos.length,
      })
    } catch (error) {
      logger.error('By person search error:', error)
      return response.internalServerError({
        error: 'Failed to get videos by person',
      })
    }
  }
}
