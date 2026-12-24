import SaveVideoButton from './save_video_button'
import VideoInformation from './video_information'
import { useCallback, useState, useEffect, useRef, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Scissors,
  Share2,
  X,
} from 'lucide-react'
import { Button } from '~/components/motion/button/base'
import { MorphingModal } from '~/components/motion/morphing-modal'
import VideoDetailsEditor, { type VideoDetails } from './video_details_editor'
import VideoRemixEditor from './video_remix_editor'
import { VIDEO_TERRITORIES } from '../../shared/video_territories'
import type { VideoVersion } from '../../shared/video_version'
import VideoPlayer from './video_player'
import VideoVersions, { VideoCredits } from './video_versions'
import './video_modal.css'
import { trackEvent } from '../utils/analytics'

type Person = VideoDetails['persons'][number]

interface Video {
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
  match?: { text: string; startMs: number | null }
}

type VideoDetailsResponse = VideoDetails & {
  video: Video
  related: { id: string; title: string }[]
  source: { id: string; title: string } | null
  versions: VideoVersion[]
}

interface VideoModalProps {
  video: Video | null
  /** Only supplied for an explicit click on a timestamped search match. */
  startMs?: number | null
  openVersions?: boolean
  openRemix?: boolean
  videoIds: readonly string[]
  onNavigate: (videoId: string) => void
  userId: string
  onClose: () => void
  onDelete: (videoId: string) => void
  onPersonClick?: (person: Person) => void
  onDetailsChange?: (
    details: VideoDetails,
    media?: Pick<Video, 'filePath' | 'thumbnailPath' | 'durationSeconds'>
  ) => void
  onRemixOpen?: () => void
}

function formatDate(dateString: string): string {
  const date = new Date(dateString)
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
}

type Panel = 'details' | 'versions' | 'edit' | 'edit-video' | 'remix'
type LinkedVideo = { anchorId: string; details: VideoDetailsResponse; returnMs: number }

async function fetchDetails(id: string, signal: AbortSignal): Promise<VideoDetailsResponse> {
  const response = await fetch(`/api/v1/videos/${id}/details`, {
    headers: { Accept: 'application/json' },
    signal,
    redirect: 'error',
  })
  if (!response.ok) throw new Error('Video unavailable')
  return response.json()
}

export default function VideoModal({
  video,
  videoIds,
  onNavigate,
  onClose,
  ...props
}: VideoModalProps) {
  const player = useRef<HTMLVideoElement>(null)
  const lookup = useRef<AbortController | null>(null)
  const [linked, setLinked] = useState<LinkedVideo | null>(null)
  const [returnMs, setReturnMs] = useState<number | null>(null)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')
  const [muted, setMuted] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [wide, setWide] = useState(false)
  const active = linked && linked.anchorId === video?.id ? linked : null
  const current = active?.details.video ?? video
  // Linked versions can be outside a grouped or filtered result set.
  const currentIndex = current ? videoIds.indexOf(current.id) : -1
  const index = currentIndex < 0 && video ? videoIds.indexOf(video.id) : currentIndex

  useEffect(() => {
    if (current?.id) void trackEvent('meme_opened')
  }, [current?.id])

  useEffect(() => {
    const screen = window.matchMedia(
      '(min-width: 900px), (min-width: 640px) and (orientation: landscape)'
    )
    const update = () => setWide(screen.matches)
    update()
    screen.addEventListener('change', update)
    return () => screen.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!video) {
      player.current?.pause()
      setCollapsed(false)
    }
    reset()
    return () => {
      lookup.current?.abort()
      lookup.current = null
    }
  }, [video?.id])

  function reset() {
    lookup.current?.abort()
    lookup.current = null
    setLinked(null)
    setReturnMs(null)
    setOpening(false)
    setOpenError('')
  }

  function close() {
    player.current?.pause()
    reset()
    onClose()
  }

  function navigate(id: string) {
    if (active && id === video?.id) return back()
    reset()
    onNavigate(id)
  }

  function back() {
    reset()
    setReturnMs(active?.returnMs ?? null)
  }

  async function openVideo(id: string, draft = false) {
    if (!video || lookup.current) return
    if (id === video.id) return back()
    const controller = new AbortController()
    lookup.current = controller
    setOpening(true)
    setOpenError('')
    try {
      const details = await fetchDetails(id, controller.signal)
      if (controller.signal.aborted) return
      setLinked({
        anchorId: video.id,
        details,
        returnMs: active?.returnMs ?? Math.round((player.current?.currentTime ?? 0) * 1000),
      })
      if (draft) props.onRemixOpen?.()
    } catch {
      if (!controller.signal.aborted) setOpenError('Cette version est indisponible.')
    } finally {
      if (!controller.signal.aborted) {
        lookup.current = null
        setOpening(false)
      }
    }
  }

  return (
    <MorphingModal
      viewId={current ? 'video' : null}
      onClose={close}
      placement="center"
      ariaLabel="Fiche vidéo"
      labels={{ close: 'Fermer via l’arrière-plan' }}
      className={
        wide
          ? 'max-w-[84rem] rounded-none border-2 border-black bg-[#fffdf6] shadow-[6px_6px_0_#131313]'
          : 'w-screen max-w-none shrink-0 rounded-none border-0 bg-[#fffdf6]'
      }
      contentClassName="p-0"
      backdropClassName="bg-stone-800/35"
    >
      {current && (
        <VideoViewer
          key={current.id}
          {...props}
          video={current}
          startMs={active ? null : (returnMs ?? props.startMs)}
          openRemix={!active && returnMs === null && props.openRemix}
          openVersions={!active && returnMs === null && props.openVersions}
          player={player}
          muted={muted}
          onMute={setMuted}
          wide={wide}
          collapsed={wide && collapsed}
          onCollapse={setCollapsed}
          initialDetails={active?.details}
          opening={opening}
          openError={openError}
          onOpen={openVideo}
          onBack={active ? back : undefined}
          previous={index > 0 ? videoIds[index - 1] : undefined}
          next={index >= 0 ? videoIds[index + 1] : undefined}
          onNavigate={navigate}
          onClose={close}
        />
      )}
    </MorphingModal>
  )
}

interface ViewerProps extends Omit<VideoModalProps, 'video' | 'videoIds'> {
  video: Video
  player: React.RefObject<HTMLVideoElement | null>
  muted: boolean
  onMute: (value: boolean) => void
  wide: boolean
  collapsed: boolean
  onCollapse: (value: boolean) => void
  initialDetails?: VideoDetailsResponse
  opening: boolean
  openError: string
  onOpen: (id: string, draft?: boolean) => void
  onBack?: () => void
  previous?: string
  next?: string
}

function VideoViewer({
  video,
  player,
  userId,
  startMs,
  openVersions,
  openRemix,
  muted,
  onMute,
  wide,
  collapsed,
  onCollapse,
  initialDetails,
  opening,
  openError,
  onOpen,
  onBack,
  onClose,
  onDelete,
  onPersonClick,
  onDetailsChange,
  previous,
  next,
  onNavigate,
}: ViewerProps) {
  const [details, setDetails] = useState(initialDetails)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const startRemix = openRemix && (video.isPublished || video.userId === userId)
  const [panel, setPanel] = useState<Panel | null>(
    startRemix ? 'remix' : openVersions ? 'versions' : 'details'
  )
  const [shareStatus, setShareStatus] = useState('')
  const [manualLink, setManualLink] = useState('')
  const playButton = useRef<HTMLButtonElement>(null)
  const remixButton = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLElement>(null)
  const [hasEditedMedia, setHasEditedMedia] = useState(false)
  const [savingVideo, setSavingVideo] = useState(false)
  const [videoSaved, setVideoSaved] = useState<'cover' | 'video' | null>(null)
  const [coverPicker, setCoverPicker] = useState(false)
  const editingMedia = panel === 'remix' || panel === 'edit-video'
  const editing = panel === 'edit' || editingMedia
  const selected = details?.video ?? video
  const owner = selected.userId === userId
  const region = VIDEO_TERRITORIES.find((item) => item.id === selected.region)
  const versions = details?.versions ?? []
  const credits = { versions, currentId: video.id, opening, onOpen }
  const showVersions = !collapsed && panel === 'versions'

  useEffect(() => {
    if (initialDetails) return
    const controller = new AbortController()
    fetchDetails(video.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setDetails(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [initialDetails, video.id, attempt])

  // Wait until the dialog has remembered its opener before moving focus inside it.
  useEffect(() => {
    queueMicrotask(() => {
      if (startRemix) return
      const target = openVersions ? rail.current : playButton.current
      target?.focus({ preventScroll: true })
    })
  }, [])

  const onVideoSaved = useCallback(
    async (signal: AbortSignal, coverOnly: boolean) => {
      const updated = await fetchDetails(video.id, signal)
      if (signal.aborted) return
      setDetails(updated)
      if (!coverOnly) setHasEditedMedia(true)
      setSavingVideo(false)
      setVideoSaved(coverOnly ? 'cover' : 'video')
      setPanel('edit')
      requestAnimationFrame(() => {
        if (rail.current) rail.current.scrollTop = 0
        rail.current?.focus({ preventScroll: true })
      })
      const { filePath, thumbnailPath, durationSeconds } = updated.video
      onDetailsChange?.(updated, { filePath, thumbnailPath, durationSeconds })
    },
    [video.id, onDetailsChange]
  )

  function show(nextPanel: Panel | null) {
    if (nextPanel === 'remix' || nextPanel === 'edit-video' || editingMedia) player.current?.pause()
    setVideoSaved(null)
    onCollapse(false)
    setPanel(nextPanel)
    requestAnimationFrame(() => {
      if (rail.current) rail.current.scrollTop = 0
      if (nextPanel === 'remix' || nextPanel === 'edit-video') return
      const target = nextPanel
        ? rail.current
        : panel === 'remix'
          ? remixButton.current
          : playButton.current
      target?.focus({ preventScroll: true })
    })
  }

  function goBack() {
    if (panel === 'edit-video') {
      if (!savingVideo) show('edit')
      return
    }
    show('details')
  }

  function step(direction: -1 | 1) {
    const id = direction < 0 ? previous : next
    if (id && !editing) onNavigate(id)
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return
    if (!(event.target instanceof Element)) return
    if (event.key === 'Escape' && panel === 'edit-video' && !document.fullscreenElement) {
      event.preventDefault()
      event.stopPropagation()
      goBack()
      return
    }
    if (
      event.target.closest(
        'input, textarea, select, [contenteditable], [role="combobox"], [role="slider"]'
      )
    ) {
      if (event.key === 'Escape') event.stopPropagation()
      return
    }
    if (event.key === 'Escape' && document.fullscreenElement) {
      event.stopPropagation()
      return
    }
    if (event.key === 'Escape' && panel && panel !== 'details') {
      event.preventDefault()
      goBack()
      return
    }
    if (editing || event.target.closest('form')) return
    if (event.key === ' ' && !event.target.closest('button, a, summary')) {
      event.preventDefault()
      playButton.current?.click()
    }
    if (!document.fullscreenElement && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      step(event.key === 'ArrowLeft' ? -1 : 1)
    }
  }

  async function share() {
    const url = new URL('/m/' + video.id, window.location.origin).href
    try {
      await navigator.clipboard.writeText(url)
      void trackEvent('meme_shared')
      setManualLink('')
      setShareStatus('Lien copié.')
    } catch {
      setManualLink(url)
      setShareStatus('Copie ce lien pour le partager.')
    }
  }

  return (
    <div className="meme-viewer" onKeyDown={handleKeys}>
      <span role="status" className="sr-only">
        {selected.title || 'Sans titre'}
      </span>
      <header className="flex shrink-0 items-center justify-between gap-1 px-1 sm:py-1">
        <nav className="flex items-center" aria-label="Navigation entre les vidéos">
          <button
            type="button"
            className="viewer-tool"
            aria-label="Vidéo précédente"
            aria-keyshortcuts="ArrowLeft"
            disabled={!previous || editing}
            onClick={() => step(-1)}
          >
            <ChevronLeft aria-hidden />
            <span className="hidden lg:inline">Précédente</span>
          </button>
          <button
            type="button"
            className="viewer-tool"
            aria-label="Vidéo suivante"
            aria-keyshortcuts="ArrowRight"
            disabled={!next || editing}
            onClick={() => step(1)}
          >
            <span className="hidden lg:inline">Suivante</span>
            <ChevronRight aria-hidden />
          </button>
          {onBack && !editing && (
            <button
              type="button"
              className="viewer-tool"
              aria-label="Revenir à la fiche de départ"
              title="Revenir à la fiche de départ"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden />
              <span className="hidden md:inline">Retour</span>
            </button>
          )}
        </nav>
        <div className="flex items-center">
          {editing ? (
            <button
              type="button"
              className="viewer-tool"
              onClick={goBack}
              disabled={panel === 'edit-video' && savingVideo}
            >
              <ArrowLeft aria-hidden />{' '}
              {panel === 'edit-video' ? 'Retour à la fiche' : 'Retour au lecteur'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="viewer-tool"
                aria-label="Versions de ce mème"
                aria-expanded={showVersions}
                onClick={() => {
                  show(showVersions ? 'details' : 'versions')
                }}
              >
                <Layers aria-hidden />
                <span className={onBack ? 'hidden sm:inline' : ''}>Versions</span>
              </button>
              <button
                type="button"
                className="viewer-tool"
                aria-label="Détails"
                aria-expanded={panel === 'details' && !collapsed}
                onClick={() => show(panel === 'details' && !collapsed ? null : 'details')}
              >
                <Info aria-hidden />
                <span className="hidden min-[360px]:inline">Détails</span>
              </button>
              {wide && (
                <button
                  type="button"
                  className="viewer-tool"
                  aria-label={collapsed ? 'Afficher la fiche' : 'Replier la fiche'}
                  aria-expanded={!collapsed}
                  onClick={() => onCollapse(!collapsed)}
                >
                  {collapsed ? <PanelRightOpen aria-hidden /> : <PanelRightClose aria-hidden />}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="viewer-tool"
            aria-label="Fermer la fiche"
            aria-keyshortcuts="Escape"
            onClick={onClose}
          >
            <X aria-hidden />
            <span className="hidden lg:inline">Fermer</span>
          </button>
        </div>
      </header>
      {openError && (
        <p className="px-3 py-1 text-sm font-bold text-red-800" role="alert">
          {openError}
        </p>
      )}
      <div
        className="viewer-layout"
        data-panel={panel || undefined}
        data-collapsed={collapsed || undefined}
      >
        <VideoPlayer
          key={selected.filePath}
          src={selected.filePath}
          player={player}
          playButton={playButton}
          editing={editingMedia}
          muted={muted}
          onMute={onMute}
          startMs={hasEditedMedia ? null : startMs}
          autoPlay={!hasEditedMedia && !openVersions && !startRemix}
          onSwipe={step}
          onView={() => {
            if (!owner)
              void fetch('/videos/' + video.id + '/url', { redirect: 'error' }).catch(() => {})
          }}
        />

        {!collapsed && (
          <aside
            ref={rail}
            tabIndex={-1}
            aria-label="Fiche du mème"
            className="viewer-rail"
            data-video-details-scroll
          >
            {(panel === 'edit' || panel === 'edit-video') && details && (
              <div hidden={panel === 'edit-video'}>
                {videoSaved && (
                  <p role="status" className="mb-3 bg-[#95edf1] px-3 py-2 text-sm font-bold">
                    {videoSaved === 'cover'
                      ? 'Couverture enregistrée.'
                      : 'Vidéo modifiée. Pense à enregistrer les changements de la fiche.'}
                  </p>
                )}
                <VideoDetailsEditor
                  details={details}
                  thumbnailPath={details.video.thumbnailPath}
                  onEditVideo={
                    details.canEditVideo
                      ? (coverOnly) => {
                          setCoverPicker(coverOnly)
                          show('edit-video')
                        }
                      : undefined
                  }
                  onCancel={() => show('details')}
                  onSave={(updated) => {
                    setDetails(updated)
                    show('details')
                    onDetailsChange?.(updated)
                  }}
                />
              </div>
            )}
            {panel === 'edit-video' && details?.canEditVideo && (
              <VideoRemixEditor
                videoId={video.id}
                player={player}
                action={{
                  type: 'edit',
                  mediaVersion: details.mediaVersion,
                  coverVersion: details.coverVersion,
                  coverPicker,
                  thumbnailPath: details.video.thumbnailPath,
                  onSaved: onVideoSaved,
                  onBusyChange: setSavingVideo,
                }}
              />
            )}
            {panel === 'remix' && (
              <VideoRemixEditor
                videoId={video.id}
                player={player}
                action={{
                  type: 'remix',
                  title: selected.title,
                  opening,
                  onOpenVideo: (id) => onOpen(id, true),
                }}
              />
            )}
            {!editing && (
              <>
                {(panel !== 'versions' || wide) && (
                  <div className="space-y-2 lg:space-y-3">
                    {(wide || panel === 'details' || !selected.isPublished) && (
                      <div className="flex items-center gap-2 text-xs font-bold">
                        {region && (
                          <span className="bg-[#95edf1] px-2 py-1 text-[11px] font-black uppercase">
                            {region.name}
                          </span>
                        )}
                        {!selected.isPublished && <span>Privé</span>}
                        {(wide || panel === 'details') && (
                          <span>{formatDate(selected.createdAt)}</span>
                        )}
                      </div>
                    )}
                    <h2
                      className={`leading-[1.05] font-black tracking-[-.045em] uppercase ${wide ? 'text-2xl lg:text-3xl' : 'text-xl line-clamp-2'}`}
                    >
                      {selected.title || 'Sans titre'}
                    </h2>
                    <VideoCredits {...credits} />
                    {wide && panel !== 'details' && selected.description && (
                      <p className="text-sm text-[#55554e] line-clamp-3">{selected.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pr-1 pb-1">
                      {(owner || selected.isPublished) && (
                        <Button
                          ref={remixButton}
                          className="viewer-action viewer-remix"
                          onClick={() => show('remix')}
                        >
                          <Scissors aria-hidden />
                          Créer un remix
                        </Button>
                      )}
                      {selected.isPublished && (
                        <button
                          type="button"
                          className="viewer-action"
                          aria-label="Copier le lien du mème"
                          title="Copier le lien du mème"
                          onClick={share}
                        >
                          <Share2 aria-hidden />
                        </button>
                      )}
                      <a
                        className="viewer-action"
                        aria-label="Télécharger"
                        title="Télécharger"
                        href={`/videos/${video.id}/download`}
                        download
                      >
                        <Download aria-hidden />
                      </a>
                      {details && (
                        <SaveVideoButton
                          compact
                          videoId={video.id}
                          saved={details.saved}
                          onChange={(saved) =>
                            setDetails((current) => current && { ...current, saved })
                          }
                        />
                      )}
                    </div>
                    {shareStatus && (
                      <p className="text-sm font-bold" role="status">
                        {shareStatus}
                      </p>
                    )}
                    {manualLink && (
                      <input
                        aria-label="Lien à partager"
                        className="w-full border-2 border-black p-2"
                        readOnly
                        value={manualLink}
                        onCopy={() => void trackEvent('meme_shared')}
                        onFocus={(event) => event.target.select()}
                      />
                    )}
                  </div>
                )}
                {failed && (
                  <p role="alert">
                    Impossible de charger la fiche.{' '}
                    <button
                      type="button"
                      className="font-bold underline"
                      onClick={() => {
                        setFailed(false)
                        setAttempt(attempt + 1)
                      }}
                    >
                      Réessayer
                    </button>
                  </p>
                )}
                {!details && !failed && <p role="status">Chargement…</p>}
                {details && showVersions && (
                  <div className={wide ? 'mt-6' : ''}>
                    <VideoVersions
                      {...credits}
                      onOpen={(id) => {
                        if (id !== video.id) return onOpen(id)
                        show('details')
                        if (player.current?.paused) playButton.current?.click()
                      }}
                    />
                  </div>
                )}
                {details && panel === 'details' && (
                  <div className="mt-3 space-y-4 text-sm">
                    {selected.description && (
                      <p className="whitespace-pre-wrap">{selected.description}</p>
                    )}
                    <VideoInformation
                      details={details}
                      opening={opening}
                      onOpen={onOpen}
                      onEdit={() => show('edit')}
                      onDelete={details.canDelete ? onDelete : undefined}
                      onPersonClick={
                        onPersonClick
                          ? (person) => {
                              onClose()
                              onPersonClick(person)
                            }
                          : undefined
                      }
                    />
                  </div>
                )}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
