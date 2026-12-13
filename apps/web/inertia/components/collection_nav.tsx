import { Link } from '@inertiajs/react'
import { Bookmark, Clapperboard, Film, Heart, ListVideo, LockKeyhole } from 'lucide-react'
import { collectionPaths } from '../../shared/video_collection'

const tabs = [
  ['videos', 'Mes vidéos', collectionPaths.videos, Film],
  ['remixes', 'Mes remix', collectionPaths.remixes, Clapperboard],
  ['drafts', 'Brouillons', collectionPaths.drafts, LockKeyhole],
  ['favorites', 'Favoris', collectionPaths.favorites, Heart],
  ['saved', 'À voir plus tard', '/saved', Bookmark],
  ['lists', 'Mes listes', '/playlists', ListVideo],
] as const

export default function CollectionNav({ current }: { current: string }) {
  return (
    <nav
      aria-label="Ma collection"
      className="mb-6 grid grid-cols-2 gap-1 border-b-2 border-black py-3 sm:grid-cols-3 lg:flex lg:flex-wrap lg:gap-2"
    >
      {tabs.map(([id, name, href, Icon]) => (
        <Link
          key={id}
          href={href}
          aria-current={current === id ? 'page' : undefined}
          className="inline-flex min-h-10 items-center gap-1.5 px-2 text-sm font-bold hover:underline aria-[current=page]:bg-lemon sm:px-3"
        >
          <Icon aria-hidden="true" size={16} />
          {name}
        </Link>
      ))}
    </nav>
  )
}
