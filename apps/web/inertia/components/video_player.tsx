import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Maximize, Pause, Play, Repeat, RotateCcw, Volume2, VolumeX } from 'lucide-react'

interface VideoPlayerProps {
  videoId: string
  player: RefObject<HTMLVideoElement | null>
  playButton: RefObject<HTMLButtonElement | null>
  editing: boolean
  startMs?: number | null
  autoPlay: boolean
  muted: boolean
  onMute: (muted: boolean) => void
  onSwipe: (direction: -1 | 1) => void
  onView: () => void
}

export function videoTime(seconds: number) {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

const loopKey = 'memebank.video.loop'

function readLoop() {
  try {
    return localStorage.getItem(loopKey) !== 'off'
  } catch {
    return true
  }
}

export default function VideoPlayer({
  videoId,
  player,
  playButton,
  editing,
  startMs,
  autoPlay,
  muted,
  onMute,
  onSwipe,
  onView,
}: VideoPlayerProps) {
  const [loop, setLoop] = useState(readLoop)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<'blocked' | 'unavailable' | null>(null)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [startedAtMatch, setStartedAtMatch] = useState(false)
  const counted = useRef(false)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const seekApplied = useRef(false)

  function play(media: HTMLVideoElement) {
    setError(null)
    if (media.error) media.load()
    void media.play().catch((reason) => {
      if (!media.isConnected || reason.name === 'AbortError') return
      setError(reason.name === 'NotAllowedError' ? 'blocked' : 'unavailable')
    })
  }

  // The dialog mounts during the initiating click. Do not await the details request.
  useLayoutEffect(() => {
    const media = player.current
    if (!media) return
    if (autoPlay) play(media)
    return () => media.pause()
  }, [player, autoPlay])

  function toggle() {
    const media = player.current
    if (!media || editing) return
    if (media.paused) play(media)
    else media.pause()
  }

  function toggleLoop() {
    setLoop(!loop)
    try {
      localStorage.setItem(loopKey, loop ? 'off' : 'on')
    } catch {
      // Playback still works with storage disabled.
    }
  }

  function fullscreen() {
    const media = player.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (document.fullscreenEnabled && media?.parentElement?.requestFullscreen) {
      void media.parentElement.requestFullscreen().catch(() => media.webkitEnterFullscreen?.())
    } else media?.webkitEnterFullscreen?.()
  }

  return (
    <div className="relative min-h-0 min-w-0 overflow-hidden bg-black text-white">
      <video
        ref={player}
        src={`/api/v1/videos/${videoId}/media`}
        preload="metadata"
        playsInline
        muted={muted}
        loop={loop && !editing}
        className="block h-full w-full object-contain"
        onLoadedMetadata={({ currentTarget: media }) => {
          if (!Number.isFinite(media.duration)) return
          setDuration(media.duration)
          if (seekApplied.current || editing) return
          seekApplied.current = true
          if (
            startMs &&
            Number.isSafeInteger(startMs) &&
            startMs > 0 &&
            startMs < media.duration * 1000
          ) {
            media.currentTime = startMs / 1000
            setStartedAtMatch(true)
          }
        }}
        onTimeUpdate={({ currentTarget }) => setTime(currentTarget.currentTime)}
        onPlaying={() => {
          setPlaying(true)
          setError(null)
          if (!counted.current) {
            counted.current = true
            onView()
          }
        }}
        onPause={() => setPlaying(false)}
        onError={() => {
          setError('unavailable')
          setPlaying(false)
        }}
      />
      {!editing && (
        <>
          <button
            type="button"
            aria-label={playing ? 'Mettre en pause' : 'Lire la vidéo'}
            tabIndex={-1}
            className="absolute inset-0 grid cursor-pointer touch-pan-x touch-pinch-zoom place-items-center"
            onClick={toggle}
            onTouchStart={({ touches }) => {
              swipe.current =
                touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null
            }}
            onTouchCancel={() => {
              swipe.current = null
            }}
            onTouchEnd={({ changedTouches }) => {
              const start = swipe.current
              swipe.current = null
              if (!start || document.fullscreenElement) return
              const dx = changedTouches[0].clientX - start.x
              const dy = changedTouches[0].clientY - start.y
              if (Math.abs(dy) > 65 && Math.abs(dy) > Math.abs(dx) * 1.5) onSwipe(dy < 0 ? 1 : -1)
            }}
          >
            {!playing && (
              <span className="flex items-center gap-2 border-2 border-black bg-[#ffda00] p-3 font-black text-black shadow-[3px_3px_0_black]">
                <Play aria-hidden fill="currentColor" />
                {error === 'blocked' && 'Appuie pour lire'}
                {error === 'unavailable' && 'Réessayer la lecture'}
              </span>
            )}
          </button>
          {startedAtMatch && (
            <button
              type="button"
              className="absolute top-2 left-2 flex items-center gap-1 bg-black/80 p-2 text-sm font-bold"
              onClick={() => {
                if (player.current) {
                  player.current.currentTime = 0
                  if (player.current.paused) play(player.current)
                }
                playButton.current?.focus({ preventScroll: true })
                setStartedAtMatch(false)
              }}
            >
              <RotateCcw aria-hidden size={16} /> Lire du début
            </button>
          )}
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black via-black/75 to-transparent px-1 pt-3 sm:px-2">
            <button
              ref={playButton}
              className="viewer-control"
              type="button"
              aria-label={playing ? 'Pause' : error ? 'Relancer la lecture' : 'Lecture'}
              aria-keyshortcuts="Space"
              onClick={toggle}
            >
              {playing ? (
                <Pause aria-hidden fill="currentColor" />
              ) : (
                <Play aria-hidden fill="currentColor" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={duration}
              step={0.1}
              disabled={!duration}
              value={time}
              aria-label="Position de lecture"
              aria-valuetext={videoTime(time)}
              className="h-10 min-w-0 flex-1 cursor-pointer accent-[#ffda00]"
              onChange={(event) => {
                const position = event.currentTarget.valueAsNumber
                if (player.current) player.current.currentTime = position
                setTime(position)
              }}
            />
            <span className="mx-1 text-[11px] font-bold whitespace-nowrap tabular-nums">
              {videoTime(time)} / {duration ? videoTime(Math.round(duration)) : '–:––'}
            </span>
            <button
              type="button"
              className="viewer-control"
              aria-label={muted ? 'Activer le son' : 'Couper le son'}
              onClick={() => onMute(!muted)}
            >
              {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
            </button>
            <button
              type="button"
              className="viewer-control aria-pressed:text-[#ffda00]"
              aria-label="Lecture en boucle"
              title="Lecture en boucle"
              aria-pressed={loop}
              onClick={toggleLoop}
            >
              <Repeat aria-hidden />
            </button>
            <button
              type="button"
              className="viewer-control"
              aria-label="Plein écran"
              onClick={fullscreen}
            >
              <Maximize aria-hidden />
            </button>
          </div>
        </>
      )}
    </div>
  )
}
