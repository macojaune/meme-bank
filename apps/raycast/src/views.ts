import type { Video } from './catalog'

export const views = { detail: 'Détail', compact: 'Liste compacte', grid: 'Grille' }
export type View = keyof typeof views

export function readView(value?: string): View {
  return value === 'compact' || value === 'grid' ? value : 'detail'
}

export function duration(video: Video) {
  const seconds = Math.round(video.durationSeconds ?? 0)
  return seconds > 0 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : ''
}

export function summary(video: Video) {
  const region = video.region?.trim()
  return [
    video.isRemix ? 'Remix' : video.isRemix === false ? 'Original' : '',
    duration(video),
    region && region.charAt(0).toUpperCase() + region.slice(1),
  ]
    .filter(Boolean)
    .join(' · ')
}

// Catalog text must never turn into links or remote images in Raycast.
function plain(value: string) {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_{}\[\]()<>#!|~]/g, '\\$&')
}

export function detailMarkdown(video: Video, query: string, thumbnail?: string) {
  const match = query && video.match?.text
  const transcript = video.transcription?.text
  const people = video.persons?.map((p) => p.name).join(', ')
  const tags = video.tags?.map((t) => t.name).join(', ')
  return [
    thumbnail && '![Couverture](' + thumbnail + '?raycast-height=190)',
    '## ' + plain(video.title),
    plain(summary(video)),
    match && '**Extrait** · ' + plain(match),
    people && '**Personnes** · ' + plain(people),
    tags && '**Tags** · ' + plain(tags),
    video.description && plain(video.description),
    transcript && transcript !== match && '**Transcription**\n\n' + plain(transcript),
  ]
    .filter(Boolean)
    .join('\n\n')
}
