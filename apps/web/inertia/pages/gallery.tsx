import axios from 'axios'
import { Head, Link, usePage } from '@inertiajs/react'
import { useState, useEffect, useRef } from 'react'
import Navigation from '../components/navigation'
import ExplorerSearch from '../components/explorer_search'
import VideoCard, { type Playback, type Video } from '../components/video_card'
import UploadStatus from '../components/upload_status'
import VideoModal from '../components/video_modal'
import PointsToast from '../components/points_toast'
import { readFilters, searchParams, type Filters } from '../utils/gallery'
import { deleteVideo } from '../utils/delete_video'
import { trackEvent } from '../utils/analytics'

interface GalleryProps {
  uploadedVideoId?: string | null
  userId: string
  likedVideoIds: string[]
}

function useCatalog(initial: Filters) {
  const [filters, setFilters] = useState(initial)
  const [list, setList] = useState<Video[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const more = useRef<HTMLButtonElement>(null)
  const pendingSearch = useRef<Filters | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const response = await fetch('/api/v1/search?' + searchParams(filters, page), {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (!Array.isArray(result.data) || !result.meta) throw new Error()
      if (controller.signal.aborted) return
      if (page === 1 && pendingSearch.current === filters) {
        pendingSearch.current = null
        if (result.data.length === 0) void trackEvent('search_no_results')
      }
      setList((current) => (page === 1 ? result.data : [...current, ...result.data]))
      setHasMore(page < result.meta.lastPage)
      setStatus('ready')
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setStatus('error')
    })
    return () => controller.abort()
  }, [filters, page, attempt])

  function nextPage() {
    setStatus('loading')
    setPage(page + 1)
  }
  useEffect(() => {
    const target = more.current
    if (!target || !hasMore || status !== 'ready' || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) nextPage()
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, page, status])

  function search(next: Filters, submitted = true) {
    // Sorting, paging or retrying the same request is not a new text search.
    pendingSearch.current = next.query.trim() && (submitted || next.query !== filters.query)
      ? next
      : null
    if (pendingSearch.current) void trackEvent('search_started')
    setList([])
    setStatus('loading')
    setPage(1)
    setHasMore(false)
    setFilters(next)
    window.scrollTo(0, 0)
  }

  return {
    filters,
    list,
    setList,
    hasMore,
    more,
    status,
    nextPage,
    search,
    retry() {
      setStatus('loading')
      setAttempt((n) => n + 1)
    },
  }
}

export default function Gallery({ uploadedVideoId, userId, likedVideoIds }: GalleryProps) {
  const { url } = usePage()
  const catalog = useCatalog(readFilters(url.split('?')[1]))
  const { list, filters, status, setList } = catalog
  const filtered = !!(
    filters.query ||
    filters.since ||
    filters.minViews ||
    filters.region ||
    filters.mode !== 'all'
  )
  const [userLikes, setUserLikes] = useState(() => new Set(likedVideoIds))
  const pendingLikes = useRef(new Set<string>())
  const [likeError, setLikeError] = useState('')
  const [selection, setSelection] = useState<{ video: Video; playback?: Playback; remix?: boolean } | null>(null)
  const [sharedError, setSharedError] = useState('')
  const sharedRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const sharedId = params.get('video')
    if (!sharedId) return
    const controller = new AbortController()
    sharedRequest.current = controller
    async function openShared() {
      const response = await fetch('/api/v1/videos/' + encodeURIComponent(sharedId!) + '/details', {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new Error()
      const details = await response.json()
      if (!controller.signal.aborted) {
        setSelection({ video: details.video, remix: params.get('action') === 'remix' })
      }
    }
    void openShared().catch(() => {
      if (!controller.signal.aborted) setSharedError('Cette vidéo est indisponible.')
    })
    return () => controller.abort()
  }, [])

  function openVideo(video: Video, playback?: Playback) {
    sharedRequest.current?.abort()
    setSelection({ video, playback })
  }

  function closeVideo() {
    setSelection(null)
    const current = new URL(location.href)
    if (current.searchParams.has('video')) {
      current.searchParams.delete('video')
      current.searchParams.delete('action')
      window.history.replaceState(window.history.state, '', current)
    }
  }

  async function handleLike(videoId: string) {
    if (pendingLikes.current.has(videoId)) return
    pendingLikes.current.add(videoId)
    setLikeError('')
    try {
      const { data } = await axios.post<{ isLiked: boolean; likeCount: number }>(
        '/api/v1/videos/' + videoId + '/like',
        {},
        { headers: { Accept: 'application/json' } }
      )
      setUserLikes((previous) => {
        const next = new Set(previous)
        if (data.isLiked) next.add(videoId)
        else next.delete(videoId)
        return next
      })
      setList((previous) =>
        previous.map((video) =>
          video.id === videoId ? { ...video, likeCount: data.likeCount } : video
        )
      )
    } catch {
      setLikeError('Ton « J’aime » n’a pas pu être enregistré. Réessaie.')
    } finally {
      pendingLikes.current.delete(videoId)
    }
  }

  const searchPerson = (person: { name: string }) =>
    catalog.search({ ...filters, query: person.name })

  return (
    <Navigation>
      <Head title="Explorer" />
      <main id="main-content" tabIndex={-1} className="member-width">
        <h1 className="sr-only">Explorer</h1>
        <ExplorerSearch filters={filters} onSearch={catalog.search} />
        {uploadedVideoId && <UploadStatus key={uploadedVideoId} videoId={uploadedVideoId} />}
        {likeError && (
          <p role="alert" className="mb-4 bg-yellow-100 p-3 font-bold">
            {likeError}
          </p>
        )}
        {sharedError && (
          <p role="alert" className="mb-4 bg-yellow-100 p-3 font-bold">
            {sharedError}
          </p>
        )}
        <div className="video-grid" aria-busy={status === 'loading'}>
          {list.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              publishedOnly={filters.mode !== 'mine'}
              featured={list.length === 1 && !catalog.hasMore}
              query={filters.query}
              isLiked={userLikes.has(video.id)}
              onVideoClick={openVideo}
              onLikeClick={handleLike}
              onPersonClick={searchPerson}
            />
          ))}
        </div>
        <p
          role="status"
          className={status === 'loading' ? 'py-8 text-center font-bold' : 'sr-only'}
        >
          {status === 'loading'
            ? 'Recherche en cours…'
            : list.length === 1
              ? '1 vidéo affichée'
              : list.length + ' vidéos affichées'}
        </p>
        {status === 'error' && (
          <div className="space-y-4 py-10 text-center">
            <p role="alert" className="font-bold">
              Impossible de charger les vidéos.
            </p>
            <button type="button" className="member-action" onClick={catalog.retry}>
              Réessayer
            </button>
          </div>
        )}
        {status === 'ready' && !list.length && (
          <div className="space-y-5 py-12 text-center">
            <h2 className="text-3xl font-black uppercase tracking-tight">
              {filtered ? 'Aucun résultat' : 'La galerie est vide'}
            </h2>
            {filtered ? (
              <button
                type="button"
                className="member-action"
                onClick={() => catalog.search(readFilters())}
              >
                Réinitialiser la recherche
              </button>
            ) : (
              <Link className="member-action" href="/upload">
                Ajouter le premier mème
              </Link>
            )}
          </div>
        )}
        {status === 'ready' && catalog.hasMore && (
          <button
            type="button"
            ref={catalog.more}
            onClick={catalog.nextPage}
            className="mx-auto block p-3 font-bold underline"
          >
            Charger plus de vidéos
          </button>
        )}
      </main>
      <VideoModal
        {...selection?.playback}
        openRemix={selection?.remix}
        video={selection?.video ?? null}
        videoIds={list.map(({ id }) => id)}
        onNavigate={(id) => {
          const video = list.find((item) => item.id === id)
          if (video) openVideo(video)
        }}
        userId={userId}
        onClose={closeVideo}
        onDelete={deleteVideo}
        onPersonClick={searchPerson}
        onDetailsChange={({ id, title, persons, region }, media) => {
          const update = (video: Video) =>
            video.id === id
              ? {
                  ...video,
                  title,
                  persons,
                  region,
                  ...(media && {
                    ...media,
                    ...(media.filePath !== video.filePath && { match: undefined }),
                  }),
                }
              : video
          setList((current) => current.map(update))
          setSelection((current) => current && { ...current, video: update(current.video) })
        }}
      />
      <PointsToast userId={userId} />
    </Navigation>
  )
}
