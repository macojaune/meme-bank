import db from '@adonisjs/lucid/services/db'
import Video from '#models/video'
import { matchJoin, searchTerms, searchMatch } from '#services/search_match'

export interface VideoSearch {
  query: string
  page: number
  limit: number
  videoIds?: string[]
  region: string
  personIds: string[]
  since: string
  minViews: string
  sortBy?: string
  memberId?: string
  includeOwnImports: boolean
}

export async function searchVideos(options: VideoSearch) {
  const { query, videoIds, region, personIds, since, minViews, sortBy, memberId } = options
  const candidates = db.from('videos').select('videos.*')
  candidates.where((visibility) => {
    visibility.where('is_published', true)
    if (memberId && options.includeOwnImports) {
      visibility.orWhere({ user_id: memberId, skip_auto_transcription: true })
    }
  })
  if (videoIds) candidates.whereIn('id', videoIds)
  if (region) candidates.where('region', region)
  if (since) candidates.where('created_at', '>=', since + 'T00:00:00Z')
  if (minViews !== '') candidates.where('view_count', '>=', Number(minViews))
  for (const personId of personIds) {
    candidates.whereIn(
      'id',
      db.from('video_persons').select('video_id').where('person_id', personId)
    )
  }

  const terms = searchTerms(query)
  if (query) {
    candidates.joinRaw(matchJoin, terms).select('hit.*')
  }

  const results = Video.query()
    .from(candidates.as('videos'))
    .preload('transcriptions', (q) => q.where('is_current', true))
    .preload('persons')
    .preload('tags', (q) => q.select('tags.id', 'tags.name').orderBy('tags.name'))

  if (query && !sortBy) results.orderBy('match_rank').orderBy('match_field')
  if (sortBy === 'views') results.orderBy('view_count', 'desc')
  else if (sortBy === 'likes') results.orderBy('like_count', 'desc')
  else results.orderBy('created_at', sortBy === 'oldest' ? 'asc' : 'desc')
  const videos = await results.orderBy('id').paginate(options.page, options.limit)
  return {
    videos,
    matchFor(video: Video) {
      const { match_field: field, match_rank: rank, match_text: text } = video.$extras
      const term = terms[rank]
      if (!term) return
      return searchMatch(
        text,
        term,
        rank,
        field === 0 ? video.transcriptions[0] : undefined,
        video.durationSeconds
      )
    },
  }
}
