import type VideoTranscription from '#models/video_transcription'
import { originalRange } from '../../shared/search_text.js'
export { searchTerms } from '../../shared/search_text.js'

// Search each field independently. Do not join consecutive names, categories or
// revisions into a phrase, or treat user input such as "%" and "_" as wildcards.
export const matchJoin = `
  join lateral (
    select match_field, match_text,
      case
        when strpos(lower(normalize(match_text, NFC)), nullif(?, '')) > 0 then 0
        when strpos(regexp_replace(folded, '[[:space:]\u00a0\u202f''’‘ʼ]+', ' ', 'g'), nullif(?, '')) > 0 then 1
        when strpos(regexp_replace(regexp_replace(folded,
          '[[:space:]\u00a0\u202f]*[''’‘ʼ][[:space:]\u00a0\u202f''’‘ʼ]*', '', 'g'), '[[:space:]\u00a0\u202f]+', ' ', 'g'), nullif(?, '')) > 0 then 2
      end as match_rank
    from (
      select fields.*, lower(regexp_replace(normalize(match_text, NFD), '[\u0300-\u036f]', '', 'g')) as folded
      from (
        select 0 as match_field, transcription_text as match_text from video_transcriptions
          where video_id = videos.id and is_current
        union all select 1, videos.title
        union all select 2, videos.description
        union all select 3, p.name from persons p join video_persons vp on p.id = vp.person_id
          where vp.video_id = videos.id
        union all select 4, c.name from categories c join video_categories vc on c.id = vc.category_id
          where vc.video_id = videos.id
      ) fields
    ) searchable
    order by match_rank, match_field, match_text
    limit 1
  ) hit on hit.match_rank is not null`

type Timing = Pick<VideoTranscription, 'segments' | 'segmentsJson' | 'transcriptionText'>
const clean = (text: string) => text.trim().replace(/\s+/gu, ' ').normalize('NFC')

function segmentStart(current: Timing, start: number, duration: number | null) {
  // PostgreSQL may have already decoded the JSONB column.
  const segments = Array.isArray(current.segmentsJson) ? current.segmentsJson : current.segments
  if (!Array.isArray(segments) || !segments.length || !duration || duration <= 0) return null
  const lines: string[] = []
  let previousEnd = 0
  for (const segment of segments) {
    if (
      !segment ||
      !Number.isFinite(segment.start) ||
      !Number.isFinite(segment.end) ||
      segment.start < previousEnd ||
      segment.end <= segment.start ||
      segment.end > duration ||
      typeof segment.text !== 'string' ||
      !segment.text.trim()
    ) {
      return null
    }
    lines.push(clean(segment.text))
    previousEnd = segment.end
  }
  // Corrections may have made otherwise well-formed timestamps obsolete.
  if (lines.join(' ') !== clean(current.transcriptionText)) return null
  const before = clean(current.transcriptionText.slice(0, start))
  let end = 0
  for (const [index, line] of lines.entries()) {
    end += line.length
    if (end > before.length) return Math.round(segments[index].start * 1000)
    end += 1
  }
  return null
}

export function searchMatch(
  text: string,
  term: string,
  rank: number,
  current?: Timing,
  duration: number | null = null
) {
  const range = originalRange(text, term, rank)
  if (!range) return
  let left = Math.max(0, range.start - 45)
  let right = Math.min(text.length, range.end + 65)
  // Trim only the surrounding context. Keep the matched characters intact
  // even when the query itself is just part of a word.
  if (left && !/\s/u.test(text[left - 1])) {
    const boundary = text.slice(left, range.start).search(/\s/u)
    if (boundary >= 0) left += boundary
  }
  if (right < text.length && !/\s/u.test(text[right])) {
    const boundary = text.slice(range.end, right).search(/\s+\S*$/u)
    if (boundary >= 0) right = range.end + boundary
  }
  return {
    text: (left ? '…' : '') + text.slice(left, right).trim() + (right < text.length ? '…' : ''),
    startMs:
      current?.transcriptionText === text ? segmentStart(current, range.start, duration) : null,
  }
}
