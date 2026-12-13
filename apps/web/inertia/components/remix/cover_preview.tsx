import { useEffect, useRef, useState } from 'react'
import type { Crop } from '../../../shared/remix_crop'
import { timeLabel } from './timeline'

// Keep the selected frame pinned even when playback resumes or the crop changes.
export default function CoverPreview({
  src,
  crop,
  time,
  onReset,
}: {
  src: string
  crop: Crop
  time: number
  onReset: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const source = useRef<HTMLVideoElement | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.src = src
    source.current = video
    return () => {
      source.current = null
      video.removeAttribute('src')
      video.load()
    }
  }, [src])

  useEffect(() => {
    const video = source.current!
    const output = canvas.current!
    const seek = () => {
      video.currentTime = time / 1000
    }
    const error = () => setFailed(true)
    const draw = () => {
      if (video.seeking || video.readyState < 2) return
      const ctx = output.getContext('2d')
      if (!ctx) return error()
      const scale = Math.min(1, 320 / Math.max(crop.width, crop.height))
      output.width = Math.max(1, Math.round(crop.width * scale))
      output.height = Math.max(1, Math.round(crop.height * scale))
      ctx.drawImage(
        video,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        output.width,
        output.height
      )
      setFailed(false)
    }
    video.addEventListener('loadedmetadata', seek)
    video.addEventListener('seeked', draw)
    video.addEventListener('loadeddata', draw)
    video.addEventListener('error', error)
    if (video.readyState >= 1) seek()
    return () => {
      video.removeEventListener('loadedmetadata', seek)
      video.removeEventListener('seeked', draw)
      video.removeEventListener('loadeddata', draw)
      video.removeEventListener('error', error)
    }
  }, [src, time, crop])

  return (
    <div className="flex items-center gap-3 border-2 border-black bg-[#95edf1] p-2">
      <canvas
        ref={canvas}
        hidden={failed}
        role="img"
        aria-label="Aperçu de la couverture"
        className="h-20 w-2/5 bg-black object-contain"
      />
      <div>
        <p role="status" className="font-black">
          Image sélectionnée · {timeLabel(time)}
        </p>
        {failed && <p>Aperçu indisponible.</p>}
        <button type="button" className="py-1 text-xs font-bold underline" onClick={onReset}>
          Annuler le choix
        </button>
      </div>
    </div>
  )
}
