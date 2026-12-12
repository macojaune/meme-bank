import { Link } from '@inertiajs/react'
import { CornerDownRight, Film, Play } from 'lucide-react'
import type { VideoVersion } from '../../shared/video_version'
import { videoTime } from './video_player'

interface VersionProps {
  versions: VideoVersion[]
  currentId: string
  opening: boolean
  onOpen: (id: string) => void
}

function Author({ author }: Pick<VideoVersion, 'author'>) {
  return author ? (
    <Link href={'/members/' + author.id} className="font-bold hover:underline">
      {author.name}
    </Link>
  ) : (
    <>Auteur supprimé</>
  )
}

export function VideoCredits({ versions, currentId, opening, onOpen }: VersionProps) {
  const current = versions.find((version) => version.id === currentId)
  if (!current) return null
  const parent = versions.find((version) => version.id === current.parentId)
  const root = versions[0]
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs leading-5 text-[#45453e]">
      <span className="max-w-full truncate">
        Par <Author author={current.author} />
      </span>
      {parent ? (
        <button
          type="button"
          className="max-w-full truncate font-bold underline underline-offset-2"
          disabled={opening}
          onClick={() => onOpen(parent.id)}
        >
          Remix de {parent.title || 'Sans titre'}
        </button>
      ) : (
        current.isRemix && <span>Source indisponible</span>
      )}
      {current.isRemix && !root.isRemix && (
        <span className="max-w-full truncate">
          <button
            type="button"
            className="font-bold underline underline-offset-2"
            disabled={opening}
            title={root.title}
            onClick={() => onOpen(root.id)}
          >
            Original
          </button>{' '}
          par <Author author={root.author} />
        </span>
      )}
    </div>
  )
}

export default function VideoVersions({ versions, currentId, opening, onOpen }: VersionProps) {
  return (
    <section aria-label="Versions de ce mème">
      <div className="flex items-baseline justify-between gap-2 border-b-2 border-black pb-2">
        <h3 className="font-black tracking-tight">Versions de ce mème</h3>
        <span className="text-xs font-bold whitespace-nowrap">
          {versions.length} version{versions.length > 1 ? 's' : ''}
        </span>
      </div>
      <ol className="divide-y divide-[#d4d1c7]">
        {versions.map((item) => {
          const selected = currentId === item.id
          return (
            <li key={item.id} style={{ paddingInlineStart: Math.min(item.depth, 4) * 14 }}>
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                disabled={opening}
                onClick={() => onOpen(item.id)}
                className="flex w-full items-center gap-2 py-2 text-left enabled:hover:underline"
              >
                {item.depth > 0 && (
                  <CornerDownRight className="-ml-3 shrink-0" size={14} aria-hidden />
                )}
                {item.thumbnailPath ? (
                  <img
                    className="h-14 w-12 shrink-0 object-cover object-[50%_25%]"
                    src={item.thumbnailPath}
                    alt=""
                    loading="lazy"
                  />
                ) : (
                  <span className="grid h-14 w-12 shrink-0 place-items-center bg-[#edeae1]">
                    <Film aria-hidden size={18} />
                  </span>
                )}
                <span className="min-w-0 flex-1 text-sm leading-tight wrap-anywhere">
                  <strong className={selected ? 'bg-[#ffda00] box-decoration-clone' : ''}>
                    {item.title || 'Sans titre'}
                  </strong>
                  <span className="mt-1 block text-xs text-[#55554e]">
                    {item.isRemix ? 'Remix' : 'Original'} · {item.author?.name || 'Auteur supprimé'}
                    {!item.isPublished && ' · Privé'}
                  </span>
                </span>
                {selected && <Play aria-hidden size={12} fill="currentColor" />}
                {item.durationSeconds !== null && (
                  <span className="text-xs font-bold tabular-nums">
                    {videoTime(item.durationSeconds)}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
