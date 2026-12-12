import { originalRange, searchTerms } from '../../shared/search_text.js'

export const MODES = [
  ['all', 'Tout'],
  ['originals', 'Originaux'],
  ['remixes', 'Remix'],
  ['mine', 'Mes créations'],
] as const

export const SORTS = [
  ['', 'Pertinence'],
  ['newest', 'Plus récents'],
  ['oldest', 'Plus anciens'],
  ['views', 'Plus vus'],
  ['likes', 'Plus aimés'],
] as const

export interface Filters {
  query: string
  region: string
  since: string
  minViews: string
  mode: (typeof MODES)[number][0]
  sortBy: (typeof SORTS)[number][0]
}

export function readFilters(search = ''): Filters {
  const params = new URLSearchParams(search)
  return {
    query: params.get('q') || '',
    region: params.get('region') || '',
    since: params.get('since') || '',
    minViews: params.get('minViews') || '',
    mode: MODES.find(([mode]) => mode === params.get('mode'))?.[0] ?? 'all',
    sortBy: SORTS.find(([id]) => id === params.get('sortBy'))?.[0] ?? '',
  }
}

export function searchParams({ query, ...filters }: Filters, page: number) {
  const params = new URLSearchParams({
    groupFamilies: '1',
    page: String(page),
    limit: '20',
  })
  for (const [key, value] of Object.entries({ q: query.trim(), ...filters })) {
    if (value) params.set(key, value)
  }
  return params
}

export function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

export function highlightRange(text: string, query: string) {
  if (!query) return null
  for (const [rank, term] of searchTerms(query).entries()) {
    if (!term) continue
    const range = originalRange(text, term, rank)
    if (range) return range
  }
  return null
}

export function reliableStart(startMs: number | null | undefined, duration: number | null) {
  if (startMs === null || startMs === undefined || !Number.isSafeInteger(startMs) || startMs < 0)
    return null
  return duration && duration > 0 && startMs >= duration * 1000 ? null : startMs
}
