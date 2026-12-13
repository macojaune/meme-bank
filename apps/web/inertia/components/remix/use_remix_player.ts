import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  clamp,
  initialBounds,
  MIN_REMIX_DURATION_MS,
  type Bounds,
  type Segment,
} from '../../../shared/remix_timeline'

type Media = { src: string; width: number; height: number; duration: number }

export function useRemixPlayer(
  player: RefObject<HTMLVideoElement | null>,
  videoId: string,
  editOriginal: boolean,
  coverPicker: boolean
) {
  const [media, setMedia] = useState<Media | null>(null)
  const [mediaError, setMediaError] = useState('')
  const [playError, setPlayError] = useState('')
  const [position, setPosition] = useState(0)
  const [bounds, setBounds] = useState<Bounds>({ startMs: 0, endMs: 0 })
  const [previewing, setPreviewing] = useState(false)
  const [frames, setFrames] = useState<number[]>([])
  const [segments, setSegments] = useState<Segment[]>([])
  const preview = useRef<Bounds | null>(null)

  useEffect(() => {
    if (coverPicker) return
    const controller = new AbortController()
    void fetch(`/api/v1/videos/${videoId}/transcription`, {
      signal: controller.signal,
      redirect: 'error',
      headers: { Accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) return
        const { data } = await response.json()
        if (!controller.signal.aborted && Array.isArray(data?.segments)) setSegments(data.segments)
      })
      .catch(() => {}) // A transcript is optional.
    return () => controller.abort()
  }, [videoId, coverPicker])

  useEffect(() => {
    if (!media) return
    const controller = new AbortController()
    void import('./frame_times')
      .then(({ frameTimes }) => frameTimes(media.src, media.duration, controller.signal))
      .then((times) => {
        if (!controller.signal.aborted) setFrames(times)
      })
      .catch(() => {}) // Millisecond controls still work on unindexed media.
    return () => controller.abort()
  }, [media])

  useEffect(() => {
    const video = player.current
    if (!video) return
    const { controls, loop, currentTime, playbackRate } = video
    video.pause()
    video.controls = false
    video.loop = false
    video.playbackRate = 1
    let frame: number | undefined
    let boundary: ReturnType<typeof setTimeout> | undefined
    let initialized = false

    const initialize = () => {
      // Match the worker's millisecond precision for a full-length selection.
      const duration = Math.round(video.duration * 1000)
      if (!Number.isFinite(duration) || duration < MIN_REMIX_DURATION_MS || !video.videoWidth) {
        setMediaError('La vidéo doit durer au moins 0,1 seconde pour être découpée.')
        return
      }
      setMediaError('')
      setMedia({
        src: video.currentSrc || video.src,
        width: video.videoWidth,
        height: video.videoHeight,
        duration,
      })
      if (initialized) return
      initialized = true
      const selection = editOriginal
        ? { startMs: 0, endMs: duration }
        : initialBounds(currentTime * 1000, duration)
      setBounds(selection)
      setPosition(
        editOriginal ? clamp(Math.floor(currentTime * 1000), 0, duration - 1) : selection.startMs
      )
      if (!editOriginal) video.currentTime = selection.startMs / 1000
    }

    const cancelFrame = () => {
      if (frame !== undefined) video.cancelVideoFrameCallback(frame)
      frame = undefined
    }
    const stop = () => {
      preview.current = null
      clearTimeout(boundary)
      cancelFrame()
      setPreviewing(false)
    }
    const update = () => {
      const interval = preview.current
      // At natural EOF the browser queues timeupdate, pause and ended. Seeking
      // in that timeupdate clears ended, making the queued pause look manual.
      if (
        interval &&
        !video.paused &&
        !video.seeking &&
        video.currentTime * 1000 >= interval.endMs
      ) {
        video.currentTime = interval.startMs / 1000
      }
      setPosition(Math.round(video.currentTime * 1000))
    }
    // Also guard the boundary between two frame callbacks and on browsers
    // without requestVideoFrameCallback. Recheck the media clock after a stall.
    const scheduleBoundary = () => {
      clearTimeout(boundary)
      if (!preview.current || video.paused || video.seeking) return
      const remaining = preview.current.endMs - video.currentTime * 1000
      boundary = setTimeout(
        () => {
          update()
          if (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
            scheduleBoundary()
        },
        Math.max(4, remaining)
      )
    }
    const watch = () => {
      cancelFrame()
      update()
      if (preview.current) frame = video.requestVideoFrameCallback?.(watch)
    }
    const paused = () => {
      if (video.paused && !video.ended) stop()
    }
    const replay = () => {
      if (!preview.current) return
      video.currentTime = preview.current.startMs / 1000
      void video.play().catch(stop)
    }
    const error = () => {
      stop()
      setMediaError('La vidéo ne peut pas être lue.')
    }
    video.addEventListener('loadedmetadata', initialize)
    video.addEventListener('error', error)
    video.addEventListener('timeupdate', update)
    video.addEventListener('play', watch)
    video.addEventListener('playing', scheduleBoundary)
    video.addEventListener('seeked', scheduleBoundary)
    video.addEventListener('pause', paused)
    video.addEventListener('ended', replay)
    if (video.error) error()
    else if (video.readyState >= HTMLMediaElement.HAVE_METADATA) initialize()

    return () => {
      cancelFrame()
      clearTimeout(boundary)
      preview.current = null
      video.removeEventListener('loadedmetadata', initialize)
      video.removeEventListener('error', error)
      video.removeEventListener('timeupdate', update)
      video.removeEventListener('play', watch)
      video.removeEventListener('playing', scheduleBoundary)
      video.removeEventListener('seeked', scheduleBoundary)
      video.removeEventListener('pause', paused)
      video.removeEventListener('ended', replay)
      video.pause()
      // React may already have restored the viewer’s custom controls and loop.
      if (controls) video.controls = true
      if (loop) video.loop = true
      video.playbackRate = playbackRate
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = currentTime
    }
  }, [player, editOriginal])

  function pause() {
    preview.current = null
    player.current?.pause()
    setPreviewing(false)
  }

  function seek(ms: number) {
    pause()
    if (player.current) player.current.currentTime = ms / 1000
    setPosition(ms)
  }

  function changeBounds(selection: Bounds, edge: keyof Bounds) {
    setBounds(selection)
    // The end boundary is exclusive. Show the final selected frame, not the next shot.
    seek(edge === 'startMs' ? selection.startMs : selection.endMs - 1)
  }

  async function togglePreview() {
    const video = player.current
    if (!video || !media || mediaError) return
    if (preview.current) return pause()
    setPlayError('')
    preview.current = bounds
    setPreviewing(true)
    if (!coverPicker || video.ended) video.currentTime = bounds.startMs / 1000
    try {
      await video.play()
    } catch {
      if (!preview.current) return
      pause()
      setPlayError('Impossible de lire le passage. Réessaie dans un instant.')
    }
  }

  return {
    media,
    mediaError,
    playError,
    bounds,
    frames,
    segments,
    previewing,
    pause,
    seek,
    changeBounds,
    togglePreview,
    position: clamp(position, 0, media?.duration ?? 0),
  }
}
