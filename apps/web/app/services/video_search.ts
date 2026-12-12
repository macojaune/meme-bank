import db from '@adonisjs/lucid/services/db'
import Video from '#models/video'
import { matchJoin, searchTerms, searchMatch } from '#services/search_match'

export interface VideoSearch {
  mode: 'all' | 'originals' | 'remixes' | 'mine'
  groupFamilies: boolean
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

// A missing or inaccessible parent starts a separate branch. Starting only at
// roots also means a corrupt cycle cannot recurse indefinitely or hide a video.
const visibleTree = `
  select v.id, v.id as root from visible v
  where not exists (select 1 from visible p where p.id = v.remixed_from_video_id)
  union all
  select child.id, tree.root from visible child
  join tree on child.remixed_from_video_id = tree.id`

function sortOrder(sortBy?: string) {
  switch (sortBy) {
    case 'views':
      return 'view_count desc'
    case 'likes':
      return 'like_count desc'
    case 'oldest':
      return 'created_at asc'
    default:
      return 'created_at desc'
  }
}

export const remixColumn = () =>
  db.raw(`(remixed_from_video_id is not null or
      exists (select 1 from video_remixes r where r.video_id = videos.id)) as is_remix`)

export async function searchVideos(options: VideoSearch) {
  const { query, videoIds, region, personIds, since, minViews, sortBy, memberId, mode } = options
  const grouped = options.groupFamilies && !videoIds
  const order = sortOrder(sortBy)
  const visible = db
    .from('videos')
    .select('videos.*', remixColumn())
    .where((visibility) => {
      visibility.where('is_published', true)
      if (memberId && mode === 'mine') visibility.orWhere('user_id', memberId)
      else if (memberId && options.includeOwnImports) {
        visibility.orWhere({ user_id: memberId, skip_auto_transcription: true })
      }
    })
  const candidates = db.from('visible as videos').with('visible', visible).select('videos.*')
  if (mode === 'mine') candidates.where('user_id', memberId!)
  if (mode === 'originals' || mode === 'remixes') candidates.where('is_remix', mode === 'remixes')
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

  if (grouped) {
    // The badge counts all accessible versions, even if only one contains the
    // requested words. Pick the winner among the *filtered* candidates only.
    const relevance = query
      ? 'match_rank, match_field, is_remix desc, nullif(duration_seconds, 0) asc nulls last,'
      : ''
    candidates
      .withRecursive('tree', db.raw(visibleTree))
      .joinRaw(
        `left join (
        select id as member_id, root, count(*) over (partition by root)::int as version_count
        from tree
      ) families on families.member_id = videos.id`
      )
      .select(
        db.raw('coalesce(version_count, 1) as family_count'),
        db.raw(`row_number() over (partition by coalesce(root, videos.id)
          order by ${relevance} ${order}, videos.id) as family_position`)
      )
  }

  const results = Video.query()
    .from(candidates.as('videos'))
    .preload('transcriptions', (q) => q.where('is_current', true))
    .preload('persons')
    .preload('tags', (q) => q.select('tags.id', 'tags.name').orderBy('tags.name'))

  if (grouped) results.where('family_position', 1)
  if (query && !sortBy) results.orderBy('match_rank').orderBy('match_field')
  results.orderByRaw(order)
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
