import { Eye, Film, Heart, Layers, LockKeyhole, Play } from 'lucide-react'
import { useState } from 'react'
import { VIDEO_TERRITORIES } from '../../shared/video_territories'
import { processingLabels, type ProcessingStage } from '../../shared/video_processing'
import { clock, highlightRange, reliableStart } from '../utils/gallery'

export interface Person {
  id: string
  name: string
  socialMediaHandle: string | null
}

export interface Video {
  id: string
  title: string
  description: string | null
  filePath: string
  thumbnailPath: string | null
  durationSeconds: number | null
  viewCount: number
  likeCount: number
  isPublished: boolean
  skipAutoTranscription?: boolean
  region: string | null
  createdAt: string
  userId: string | null
  persons?: Person[]
  isRemix?: boolean
  processingStage?: ProcessingStage
  match?: { text: string; startMs: number | null }
  family?: { count: number }
}

export interface Playback {
  startMs?: number | null
  openVersions?: boolean
}

interface VideoCardProps {
  video: Video
  featured?: boolean
  publishedOnly?: boolean
  query?: string
  isLiked?: boolean
  onVideoClick: (video: Video, playback?: Playback) => void
  onLikeClick?: (videoId: string) => void
  onPersonClick?: (person: Person) => void
  onPublish?: () => void
}

function Highlight({ text, query }: { text: string; query: string }) {
  const hit = highlightRange(text, query)
  if (!hit) return text
  return (
    <>
      {text.slice(0, hit.start)}
      <mark>{text.slice(hit.start, hit.end)}</mark>
      {text.slice(hit.end)}
    </>
  )
}

export default function VideoCard({
  video,
  featured = false,
  publishedOnly = false,
  query = '',
  isLiked,
  onVideoClick,
  onLikeClick,
  onPersonClick,
  onPublish,
}: VideoCardProps) {
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const title = video.title || 'Sans titre'
  const territory = VIDEO_TERRITORIES.find(({ id }) => id === video.region)?.name ?? video.region
  const duration = Number(video.durationSeconds)
  const startMs = reliableStart(video.match?.startMs, duration)
  const versions = video.family?.count ?? 0
  const quote = video.match?.text && (startMs !== null || video.match.text !== title) && (
    <span>
      {'«\u202f'}
      <Highlight text={video.match.text} query={query} />
      {'\u202f»'}
    </span>
  )

  return (
    <article className={featured ? 'featured-video' : 'video-card'}>
      <button
        type="button"
        className="group relative grid aspect-square w-full place-items-center overflow-hidden border border-black bg-ink text-white"
        aria-haspopup="dialog"
        aria-label={'Lire ' + title + (!video.isPublished ? ' (privé)' : '')}
        onClick={() => onVideoClick(video)}
      >
        {video.thumbnailPath && video.thumbnailPath !== failedImage ? (
          <img
            src={video.thumbnailPath}
            alt=""
            className="absolute inset-0 size-full object-contain"
            loading="lazy"
            onError={() => setFailedImage(video.thumbnailPath)}
          />
        ) : (
          <Film size={44} strokeWidth={1.5} className="text-neutral-400" aria-hidden="true" />
        )}
        <span className="absolute bottom-2 left-2 flex items-center gap-1.5 bg-black/85 px-2 py-1 text-sm font-bold group-hover:bg-lemon group-hover:text-black group-focus-visible:bg-lemon group-focus-visible:text-black">
          <Play size={15} fill="currentColor" aria-hidden="true" />
          {Number.isFinite(duration) && duration > 0 && clock(Math.max(1, Math.round(duration)))}
        </span>
        {!video.isPublished && (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 bg-paper px-2 py-1 text-xs font-extrabold text-black">
            <LockKeyhole size={13} aria-hidden="true" /> Privé
          </span>
        )}
      </button>
      <div className={featured ? undefined : 'contents'}>
        <span className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold">
          {territory && (
            <span className="bg-lagoon px-1.5 py-0.5 text-[0.7rem] font-black uppercase tracking-wide">
              {territory}
            </span>
          )}
          {video.isRemix && <span>Remix</span>}
          {video.processingStage && video.processingStage !== 'ready' && (
            <span>{processingLabels[video.processingStage]}</span>
          )}
        </span>
        <div>
          <h2 className="mt-1.5 text-xl font-black uppercase leading-[1.08] tracking-tight">
            <Highlight text={title} query={query} />
          </h2>
          {featured && video.description && !quote && (
            <p className="mt-3">
              <Highlight text={video.description} query={query} />
            </p>
          )}
          {quote &&
            (startMs === null ? (
              <p className="mt-2 text-[0.95rem] text-pretty">{quote}</p>
            ) : (
              <button
                type="button"
                onClick={() => onVideoClick(video, { startMs })}
                aria-haspopup="dialog"
                className="mt-2 block min-h-10 w-full text-left text-base text-pretty hover:underline"
              >
                <span className="mr-2 inline-flex items-center gap-1 bg-lemon px-1.5 text-sm font-bold">
                  <Play size={12} fill="currentColor" aria-hidden="true" />
                  <span className="sr-only">Lire à </span>
                  {clock(startMs / 1000)}
                </span>
                {quote}
              </button>
            ))}
          {featured && (
            <button
              type="button"
              className="member-action mt-4 hidden sm:inline-flex"
              aria-haspopup="dialog"
              onClick={() => onVideoClick(video)}
            >
              <Play size={16} fill="currentColor" aria-hidden="true" /> Lire le mème
            </button>
          )}
          {!!video.persons?.length && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm font-semibold">
              {video.persons.slice(0, 3).map((person) =>
                onPersonClick ? (
                  <button
                    type="button"
                    key={person.id}
                    className="py-1 underline hover:bg-lemon"
                    onClick={() => onPersonClick(person)}
                  >
                    {person.name}
                  </button>
                ) : (
                  <span key={person.id}>{person.name}</span>
                )
              )}
              {video.persons.length > 3 && <span>+{video.persons.length - 3}</span>}
            </div>
          )}
        </div>
        <div className="mt-2 flex min-h-10 flex-wrap items-center gap-x-3 border-t border-black/25 text-sm font-bold">
          <span className="inline-flex items-center gap-1 text-neutral-700">
            <Eye size={16} aria-hidden="true" />
            {video.viewCount ?? 0}
            <span className="sr-only"> vues</span>
          </span>
          {versions > 1 && (
            <button
              type="button"
              aria-haspopup="dialog"
              className="inline-flex items-center gap-1 py-2 underline hover:bg-lemon"
              onClick={() => onVideoClick(video, { openVersions: true })}
            >
              <Layers size={16} aria-hidden="true" />
              {versions} {publishedOnly ? 'versions publiées' : 'versions'}
            </button>
          )}
          {onLikeClick ? (
            <button
              type="button"
              aria-label={'J’aime ' + title}
              aria-pressed={!!isLiked}
              onClick={() => onLikeClick(video.id)}
              className="ml-auto inline-flex min-h-10 min-w-11 items-center justify-center gap-1.5 hover:bg-pink-100"
            >
              <Heart size={19} fill={isLiked ? '#ff5c8a' : 'none'} aria-hidden="true" />
              {video.likeCount ?? 0}
            </button>
          ) : (
            <span className="ml-auto inline-flex items-center gap-1">
              <Heart size={16} aria-hidden="true" />
              {video.likeCount ?? 0}
              <span className="sr-only"> mentions J’aime</span>
            </span>
          )}
        </div>
        {!video.isPublished && onPublish && (
          <button className="member-action mt-2 w-full" type="button" onClick={onPublish}>
            Publier
          </button>
        )}
      </div>
    </article>
  )
}
