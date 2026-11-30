import axios from 'axios'
import type User from '#models/user'
import { Head, Link, router } from '@inertiajs/react'
import { useState, useEffect, useRef, useCallback } from 'react'
import { VIDEO_TERRITORIES } from '../../shared/video_territories'
import VideoCard from '../components/video_card'
import UploadStatus from '../components/upload_status'
import VideoModal from '../components/video_modal'
import PointsToast from '../components/points_toast'

interface Person {
  id: string
  name: string
  socialMediaHandle: string | null
}

interface Video {
  id: string
  title: string
  description: string | null
  filePath: string
  thumbnailPath: string | null
  durationSeconds: number | null
  region: string | null
  createdAt: string
  viewCount: number
  likeCount: number
  userId: string | null
  isPublished: boolean
  skipAutoTranscription?: boolean
  persons?: Person[]
}

interface VideosResponse {
  data: Video[]
  meta: {
    currentPage: number
    lastPage: number
  }
}

interface GalleryProps {
  uploadedVideoId?: string | null
  videos: VideosResponse | null
  userId: string
  likedVideoIds: string[]
  auth: {
    user: Pick<User, 'id' | 'fullName'>
    isLoggedIn: boolean
  }
}

interface FilterState {
  since: string
  minViews: string
  query: string
  region: string
  sortBy: 'newest' | 'oldest' | 'views' | 'likes'
}

const REGIONS = [
  { id: '', name: 'TOUS', flag: '🌴' },
  { id: 'guadeloupe', name: 'GPE', flag: '🇬🇵' },
  { id: 'martinique', name: 'MTQ', flag: '🇲🇶' },
  { id: 'guyane', name: 'GUY', flag: '🇬🇫' },
]

const SORT_OPTIONS = [
  { id: 'newest', name: 'Récents', icon: '🕒' },
  { id: 'oldest', name: 'Anciens', icon: '⌛' },
  { id: 'views', name: 'Plus vus', icon: '👁' },
  { id: 'likes', name: 'Plus aimés', icon: '⭐' },
]

const SearchIcon = () => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.35-4.35" />
  </svg>
)

export default function Gallery({ uploadedVideoId, videos, userId, likedVideoIds, auth }: GalleryProps) {
  const [userLikes, setUserLikes] = useState<Set<string>>(new Set(likedVideoIds))
  const [videoList, setVideoList] = useState<Video[]>(() => (videos?.data ? [...videos.data] : []))
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(
    videos?.meta && videos.meta.currentPage < videos.meta.lastPage
  )
  const [isSearching, setIsSearching] = useState(false)
  const [selectedVideo, setSelectedVideo] = useState<Video | null>(null)
  const pendingLikes = useRef(new Set<string>())
  const [likeError, setLikeError] = useState('')
  const [sharedError, setSharedError] = useState('')
  useEffect(() => {
    const url = new URL(window.location.href)
    const sharedId = url.searchParams.get('video')
    if (!sharedId) return
    const controller = new AbortController()
    async function openShared() {
      const res = await fetch('/api/v1/videos/' + encodeURIComponent(sharedId!) + '/details', {
        signal: controller.signal, headers: { Accept: 'application/json' },
      })
      if (!res.ok) throw new Error()
      const details = await res.json()
      if (!controller.signal.aborted) setSelectedVideo(details.video)
    }
    openShared().catch(() => {
      if (!controller.signal.aborted) setSharedError('Cette vidéo est indisponible.')
    })
    return () => controller.abort()
  }, [])

  const [showUserMenu, setShowUserMenu] = useState(false)
  const accountButton = useRef<HTMLButtonElement>(null)
  const observerRef = useRef<HTMLDivElement>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const [filters, setFilters] = useState<FilterState>({
    query: '',
    since: '',
    minViews: '',
    region: '',
    sortBy: 'newest',
  })

  const appliedFilters = useRef(filters)
  const [suggestions, setSuggestions] = useState<{ recent: string[]; trending: string[] }>({ recent: [], trending: [] })
  const [historyError, setHistoryError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    axios.get('/api/v1/search/history', { signal: controller.signal })
      .then(response => setSuggestions(response.data))
      .catch(() => { if (!controller.signal.aborted) setHistoryError('Historique indisponible.') })
    return () => controller.abort()
  }, [])
  const performSearch = async (pageNum = 1, append = false, activeFilters = filters) => {
    if (!append) appliedFilters.current = activeFilters
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller

    setIsSearching(true)
    try {
      const params = new URLSearchParams({ includeOwnImports: '1' })
      if (activeFilters.since) params.set('since', activeFilters.since)
      if (activeFilters.minViews) params.set('minViews', activeFilters.minViews)
      if (activeFilters.query) params.append('q', activeFilters.query)
      if (activeFilters.region) params.append('region', activeFilters.region)
      params.append('sortBy', activeFilters.sortBy)
      params.append('page', pageNum.toString())
      params.append('limit', '20')

      const response = await fetch(`/api/v1/search?${params}`, {
        signal: controller.signal,
      })

      if (!response.ok) throw new Error('Search failed')

      const data = await response.json()

      if (!controller.signal.aborted && data.data) {
        if (append) {
          setVideoList((prev) => [...prev, ...data.data])
        } else {
          setVideoList(data.data)
        }
        setPage(pageNum)
        setHasMore(data.meta && pageNum < data.meta.lastPage)
      }
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        console.error('Search error:', error)
      }
    } finally {
      if (!controller.signal.aborted) setIsSearching(false)
    }
  }

  const handleVideoClick = (video: Video) => setSelectedVideo(video)

  const handleLike = useCallback(async (videoId: string, event: React.MouseEvent) => {
    event.stopPropagation()
    if (pendingLikes.current.has(videoId)) return
    pendingLikes.current.add(videoId)
    setLikeError('')
    try {
      const { data } = await axios.post<{ isLiked: boolean; likeCount: number }>(
        '/api/v1/videos/' + videoId + '/like', {}, { headers: { Accept: 'application/json' } }
      )
      setUserLikes((previous) => {
        const next = new Set(previous)
        if (data.isLiked) next.add(videoId)
        else next.delete(videoId)
        return next
      })
      setVideoList(previous => previous.map(video =>
        video.id === videoId ? { ...video, likeCount: data.likeCount } : video
      ))
    } catch {
      setLikeError('Ton « J’aime » n’a pas pu être enregistré. Réessaie.')
    } finally {
      pendingLikes.current.delete(videoId)
    }
  }, [])

  const handlePersonClick = (person: Person) => {
    const next = { ...filters, query: person.name }
    setFilters(next)
    setVideoList([])
    setPage(1)
    performSearch(1, false, next)
  }

  const handleDeleteVideo = (videoId: string) => {
    if (!confirm('Supprimer cette video ? Cette action est irreversible.')) return
    router.delete(`/videos/${videoId}`, {
      onSuccess: () => router.visit('/gallery'),
      onError: (errors) => alert('Erreur: ' + (errors.error || 'Erreur inconnue')),
    })
  }

  const [isMounted, setIsMounted] = useState(false)

  // Initial load - read URL params and perform search
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    const query = urlParams.get('q') || ''
    const region = urlParams.get('region') || ''
    const sortBy = (urlParams.get('sortBy') as FilterState['sortBy']) || 'newest'

    const initial = { query, region, sortBy, since: urlParams.get('since') || '', minViews: urlParams.get('minViews') || '' }
    setFilters(initial)
    let mounted = true
    void performSearch(1, false, initial).finally(() => { if (mounted) setIsMounted(true) })
    return () => { mounted = false; abortControllerRef.current?.abort() }
  }, [])

  useEffect(() => {
    if (!isMounted) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isSearching) {
          performSearch(page + 1, true, appliedFilters.current)
        }
      },
      { threshold: 0.1 }
    )
    if (observerRef.current) observer.observe(observerRef.current)
    return () => observer.disconnect()
  }, [hasMore, isMounted, page, isSearching])

  const submitSearch = (next: FilterState) => {
    setFilters(next)
    setPage(1)
    void performSearch(1, false, next)
    const term = next.query.trim()
    if (term.length >= 2 && term.length <= 120) {
      axios.post('/api/v1/search/history', { term })
        .then(response => { setSuggestions(response.data); setHistoryError('') })
        .catch(() => setHistoryError('Cette recherche n’a pas pu être enregistrée dans ton historique.'))
    }
  }

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
  }

  return (
    <>
      <Head title="Galerie de mèmes" />
      <div className="min-h-screen bg-white">
        <a href="#gallery-content" className="skip-link">Aller aux vidéos</a>
        <header className="sticky top-0 z-40 bg-white border-b-4 border-black">
          <div className="max-w-full mx-auto px-4 py-3 flex justify-between items-center">
            <Link
              href="/"
              className="text-2xl md:text-3xl font-black uppercase tracking-tight hover:opacity-70 transition-opacity"
            >
              MEME BANK
            </Link>

            <div className="flex items-center gap-4">
              <Link
                href="/upload"
                className="hidden sm:block bg-yellow-400 border-4 border-black px-4 py-2 font-black uppercase text-sm shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-[-2px] hover:translate-y-[-2px] hover:shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] transition-all"
              >
                Ajouter un mème
              </Link>

              {/* User Avatar */}
              <div className="relative" onKeyDown={(event) => {
                if (event.key === 'Escape' && showUserMenu) {
                  setShowUserMenu(false)
                  accountButton.current?.focus()
                }
              }}>
                <button
                  ref={accountButton}
                  aria-label="Menu du compte"
                  aria-expanded={showUserMenu}
                  aria-controls={showUserMenu ? 'gallery-account' : undefined}
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="w-10 h-10 bg-white border-4 border-black rounded-full font-black text-sm flex items-center justify-center hover:bg-gray-100 transition-colors"
                >
                  {getInitials(auth.user.fullName ?? '')}
                </button>

                {showUserMenu && (
                  <div id="gallery-account" className="absolute right-0 top-12 bg-white border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] min-w-[160px] z-50">
                    <Link
                      href="/dashboard"
                      className="block px-4 py-2 font-bold hover:bg-gray-100 border-b-2 border-black"
                      onClick={() => setShowUserMenu(false)}
                    >
                      Mon compte
                    </Link>
                    <Link
                      href="/notifications"
                      className="block border-b-2 border-black px-4 py-2 font-bold hover:bg-gray-100"
                      onClick={() => setShowUserMenu(false)}
                    >
                      Notifications
                    </Link>
                    <button
                      onClick={() => {
                        setShowUserMenu(false)
                        router.post('/logout')
                      }}
                      className="w-full text-left px-4 py-2 font-bold hover:bg-gray-100 text-left"
                    >
                      Déconnexion
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* COMMAND CENTER */}
          <div className="max-w-full mx-auto px-4 pb-4">
            {/* Search Bar */}
            <form role="search" onSubmit={(event) => { event.preventDefault(); submitSearch(filters) }} className="mb-4">
              <div className="flex">
                <div className="flex-1 bg-white border-4 border-black border-r-0 p-1">
                  <div className="flex items-center h-full px-3">
                    <SearchIcon />
                    <input
                      type="search"
                      aria-label="Rechercher un mème"
                      value={filters.query}
                      onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
                      placeholder="Cherche une punchline, un mood, un mot créole..."
                      className="min-w-0 flex-1 px-3 py-2 font-medium"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="bg-black text-white border-4 border-black px-6 font-black uppercase hover:bg-gray-800 transition-colors"
                >
                  CHERCHER
                </button>
              </div>
              <details className="mt-2">
                <summary className="w-fit cursor-pointer font-bold underline">Filtres et historique</summary>
                <div className="mt-2 flex flex-wrap items-end gap-3">
                  <label className="grid font-bold">Ajouté depuis le
                    <input className="border-2 border-black px-2" type="date" value={filters.since} onChange={e => setFilters({...filters, since:e.target.value})} />
                  </label>
                  <label className="grid font-bold">Vues minimum
                    <input className="w-32 border-2 border-black px-2" type="number" min="0" max="999999999" value={filters.minViews} onChange={e => setFilters({...filters, minViews:e.target.value})} />
                  </label>
                </div>
                {[['Recherches récentes', suggestions.recent], ['Catégories recherchées cette semaine', suggestions.trending]].map(([label, terms]) => (
                  Array.isArray(terms) && terms.length > 0 && <div key={String(label)} className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="font-bold">{label}</span>
                    {terms.map(term => <button key={term} type="button" className="border-2 border-black bg-yellow-200 px-2" onClick={() => submitSearch({...filters, query:term})}>{term}</button>)}
                  </div>
                ))}
                {suggestions.recent.length > 0 && <button type="button" className="mt-2 underline" onClick={async () => {
                  try {
                    await axios.delete('/api/v1/search/history')
                    setSuggestions((current) => ({...current, recent:[]}))
                    const response = await axios.get('/api/v1/search/history')
                    setSuggestions(response.data)
                    setHistoryError('')
                  } catch { setHistoryError('Impossible d’actualiser l’historique.') }
                }}>Effacer mon historique</button>}
                {historyError && <p role="alert">{historyError}</p>}
              </details>
            </form>

            {/* Filter Pills */}
            <div className="flex flex-wrap gap-2 items-center">
              {/* Regions */}
              <div role="group" aria-label="Territoire" className="flex gap-1 overflow-x-auto pb-1">
                {REGIONS.map((region) => (
                  <button
                    key={region.id}
                    aria-label={VIDEO_TERRITORIES.find(({ id }) => id === region.id)?.name ?? 'Tous les territoires'}
                    aria-pressed={filters.region === region.id}
                    onClick={() => {
                      const next = { ...filters, region: region.id }
                      setFilters(next)
                      setVideoList([])
                      setPage(1)
                      performSearch(1, false, next)
                    }}
                    className={`px-3 py-1.5 border-2 border-black font-bold text-xs uppercase whitespace-nowrap transition-all ${
                      filters.region === region.id || (region.id === '' && filters.region === '')
                        ? 'bg-black text-white'
                        : 'bg-white hover:bg-gray-100'
                    }`}
                  >
                    {region.flag} {region.name}
                  </button>
                ))}
              </div>

              <div className="w-px h-6 bg-black hidden sm:block"></div>

              {/* Sort */}
              <div role="group" aria-label="Ordre des vidéos" className="flex flex-wrap gap-1">
                {SORT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    aria-pressed={filters.sortBy === option.id}
                    onClick={() => {
                      const next = { ...filters, sortBy: option.id as FilterState['sortBy'] }
                      setFilters(next)
                      setVideoList([])
                      setPage(1)
                      performSearch(1, false, next)
                    }}
                    className={`px-3 py-1.5 border-2 border-black font-bold text-xs uppercase whitespace-nowrap transition-all ${
                      filters.sortBy === option.id
                        ? 'bg-black text-white'
                        : 'bg-white hover:bg-gray-100'
                    }`}
                  >
                    {option.icon} {option.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        {/* MAIN CONTENT */}
        <main id="gallery-content" tabIndex={-1} className="max-w-full mx-auto px-4 py-6">
          <h1 className="sr-only">Galerie de mèmes</h1>
          <p className="sr-only" role="status">{isSearching ? "Recherche en cours" : videoList.length + " vidéos affichées"}</p>
          {uploadedVideoId && <UploadStatus key={uploadedVideoId} videoId={uploadedVideoId} />}
          {likeError && <p role="alert" className="mb-4 border-2 border-black bg-yellow-100 p-3 font-bold">{likeError}</p>}
          {sharedError && <p role="alert" className="mb-4 border-2 border-black bg-yellow-100 p-3 font-bold">{sharedError}</p>}
          {/* Loading indicator */}
          {isSearching && videoList.length > 0 && (
            <div className="mb-4 flex items-center gap-2 text-sm font-bold">
              <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin"></div>
              <span>Recherche en cours...</span>
            </div>
          )}

          {/* Empty State */}
          {videoList.length === 0 && !isSearching ? (
            <div className="text-center py-16">
              <div className="text-6xl mb-4">🎬</div>
              <h2 className="text-2xl font-black uppercase mb-2">Aucune video</h2>
              <p className="text-gray-600 mb-6">Sois le premier a poster un meme!</p>
              <Link
                href="/upload"
                className="bg-yellow-400 border-4 border-black px-6 py-3 font-black uppercase shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-[-2px] hover:translate-y-[-2px] transition-all inline-block"
              >
                Ajouter un mème
              </Link>
            </div>
          ) : (
            <>
              {/* Video Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                {videoList.map((video) => (
                  <VideoCard
                    key={video.id}
                    video={video}
                    isLiked={userLikes.has(String(video.id))}
                    userId={userId}
                    onVideoClick={handleVideoClick}
                    onLikeClick={handleLike}
                    onPersonClick={handlePersonClick}
                  />
                ))}
              </div>

              {/* Observer target */}
              {isMounted && hasMore && <div ref={observerRef} className="h-4"></div>}
            </>
          )}
        </main>

        {/* Video Modal */}
        <VideoModal
          video={selectedVideo}
          videoIds={videoList
            .filter((video) => video.isPublished || video.skipAutoTranscription)
            .map((video) => video.id)}
          onNavigate={(id) => {
            const target = videoList.find((video) => video.id === id)
            if (target) void handleVideoClick(target)
          }}
          userId={userId}
          onClose={() => {
            setSelectedVideo(null)
            const url = new URL(window.location.href)
            if (url.searchParams.has('video')) {
              url.searchParams.delete('video')
              window.history.replaceState(window.history.state, '', url)
            }
          }}
          onDelete={handleDeleteVideo}
          onPersonClick={handlePersonClick}
          onDetailsChange={({ id, title, persons, region }) => {
            setVideoList((list) =>
              list.map((video) => (video.id === id ? { ...video, title, persons, region } : video))
            )
            setSelectedVideo((video) =>
              video?.id === id ? { ...video, title, persons, region } : video
            )
          }}
        />

        {/* Footer */}
        <footer className="border-t-4 border-black py-8 text-center bg-white">
          <p className="font-black text-4xl md:text-6xl uppercase tracking-tighter">MEME BANK</p>
          <p className="text-sm text-gray-500 mt-2">Caribbean Meme Bank</p>
        </footer>

        <PointsToast userId={userId} />
      </div>
    </>
  )
}
