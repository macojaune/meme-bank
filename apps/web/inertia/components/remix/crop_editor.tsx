import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Move, RotateCcw } from 'lucide-react'
import { formats, type Crop, type Format } from '../../../shared/remix_crop'
import {
  changeFormat,
  moveCrop,
  originalCrop,
  resizeCrop,
  viewport,
  zoomCrop,
  zoomRange,
} from './crop_geometry'

type Props = {
  player: RefObject<HTMLVideoElement | null>
  previewing: boolean
  disabled: boolean
  crop: Crop
  onChange: (crop: Crop) => void
}

const labels: Record<Format, string> = {
  'original': 'Original',
  '16:9': '16:9',
  '9:16': '9:16',
  '1:1': 'Carré',
  'free': 'Libre',
}

function CropOverlay({ player, previewing, crop, disabled, onChange }: Props) {
  const [box, setBox] = useState<{
    width: number
    height: number
    left: number
    top: number
    parent: HTMLElement
  } | null>(null)
  const drag = useRef<{ id: number; crop: Crop; x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const video = player.current
    const parent = video?.parentElement
    if (!video || !parent) return
    const { position, overflow } = parent.style
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative'
    parent.style.overflow = 'hidden'
    const measure = () => {
      setBox(
        video.clientWidth && video.clientHeight
          ? {
              parent,
              left: video.offsetLeft,
              top: video.offsetTop,
              width: video.clientWidth,
              height: video.clientHeight,
            }
          : null
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(video)
    observer.observe(parent)
    measure()
    return () => {
      observer.disconnect()
      parent.style.position = position
      parent.style.overflow = overflow
    }
  }, [player])

  useLayoutEffect(() => {
    const video = player.current
    if (!video || !box || !previewing) return
    const { clipPath, transform, transformOrigin } = video.style
    const rect = viewport(crop, box)
    video.style.clipPath = rect.clipPath
    video.style.transformOrigin = '0 0'
    video.style.transform = rect.transform
    return () => {
      Object.assign(video.style, { clipPath, transform, transformOrigin })
    }
  }, [box, crop, player, previewing])

  if (!box || previewing) return null
  const rect = viewport(crop, box)

  return createPortal(
    <div
      className="pointer-events-none absolute z-10 overflow-hidden"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      <button
        type="button"
        disabled={disabled}
        aria-label="Déplacer le cadre avec les flèches. Maj pour déplacer de dix pixels."
        className="pointer-events-auto absolute grid touch-none cursor-grab place-items-center border-2 border-yellow-300! shadow-[0_0_0_100vmax_#000a] focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-cyan-200 active:cursor-grabbing"
        style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, crop, x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => event.stopPropagation()}
        onPointerMove={(event) => {
          const start = drag.current
          if (!start || start.id !== event.pointerId) return
          onChange(
            moveCrop(
              start.crop,
              start.crop.x + (event.clientX - start.x) / rect.scale,
              start.crop.y + (event.clientY - start.y) / rect.scale
            )
          )
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 1
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
          const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
          if (!dx && !dy) return
          event.preventDefault()
          event.stopPropagation()
          onChange(moveCrop(crop, crop.x + dx, crop.y + dy))
        }}
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-1/3 inset-y-0 border-x border-white/50!"
        />
        <span
          aria-hidden="true"
          className="absolute inset-x-0 inset-y-1/3 border-y border-white/50!"
        />
        {rect.width > 40 &&
          rect.height > 40 &&
          (crop.width < crop.sourceWidth || crop.height < crop.sourceHeight) && (
            <Move aria-hidden="true" className="size-6 text-white drop-shadow-[0_1px_2px_black]" />
          )}
      </button>
    </div>,
    box.parent
  )
}

export default function CropEditor(props: Props) {
  const { crop, onChange } = props
  const zoom = zoomRange(crop)
  const factor = (zoom.max / zoom.current).toLocaleString('fr-FR', { maximumFractionDigits: 2 })
  return (
    <section aria-label="Recadrer" className="space-y-2 border-t-2 border-black pt-2">
      <CropOverlay {...props} />
      <div className="flex items-center justify-between gap-1">
        <h4 className="font-black">Recadrer</h4>
        <button
          type="button"
          onClick={() =>
            onChange(originalCrop({ width: crop.sourceWidth, height: crop.sourceHeight }))
          }
          className="flex items-center gap-1 py-1 text-xs font-bold hover:underline"
        >
          <RotateCcw size={14} /> Réinitialiser
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {formats.map((format) => (
          <button
            type="button"
            key={format}
            aria-pressed={crop.format === format}
            onClick={() => onChange(changeFormat(crop, format))}
            className="min-h-9 flex-1 border-2 border-black bg-white px-1 text-xs font-bold whitespace-nowrap hover:bg-yellow-200 aria-pressed:bg-black! aria-pressed:text-white!"
          >
            {labels[format]}
          </button>
        ))}
      </div>
      {crop.format !== 'free' ? (
        <label className="flex items-center gap-2 text-xs font-bold">
          Zoom
          <input
            type="range"
            min={0}
            max={zoom.max - zoom.min}
            value={zoom.max - zoom.current}
            className="h-8 min-w-0 flex-1 accent-current"
            aria-valuetext={factor + ' fois'}
            onChange={(e) => onChange(zoomCrop(crop, zoom.max - e.currentTarget.valueAsNumber))}
          />
          <span className="min-w-10 text-right tabular-nums">×{factor}</span>
        </label>
      ) : (
        <>
          {(['width', 'height'] as const).map((dimension) => (
            <label key={dimension} className="flex items-center gap-2 text-xs font-bold">
              {dimension === 'width' ? 'Largeur' : 'Hauteur'}
              <input
                type="range"
                min={2}
                max={dimension === 'width' ? crop.sourceWidth : crop.sourceHeight}
                value={crop[dimension]}
                className="h-8 min-w-0 flex-1 accent-current"
                onChange={(event) =>
                  onChange(
                    resizeCrop(crop, {
                      width: crop.width,
                      height: crop.height,
                      [dimension]: event.currentTarget.valueAsNumber,
                    })
                  )
                }
              />
            </label>
          ))}
        </>
      )}
      <p className="text-xs text-gray-700">
        Glisse le cadre dans l’image ou déplace-le avec les flèches.
      </p>
      <details className="text-xs tabular-nums">
        <summary className="cursor-pointer py-1 font-bold">
          Position · {crop.width} × {crop.height} px
        </summary>
        {(['x', 'y'] as const).map((axis) => (
          <label key={axis} className="flex items-center gap-2">
            {axis === 'x' ? 'Horizontale' : 'Verticale'}
            <input
              type="range"
              min={0}
              max={axis === 'x' ? crop.sourceWidth - crop.width : crop.sourceHeight - crop.height}
              value={crop[axis]}
              className="h-8 min-w-0 flex-1 accent-current"
              onChange={(e) =>
                onChange(
                  axis === 'x'
                    ? moveCrop(crop, e.currentTarget.valueAsNumber, crop.y)
                    : moveCrop(crop, crop.x, e.currentTarget.valueAsNumber)
                )
              }
            />
            <span className="w-12 text-right">{crop[axis]} px</span>
          </label>
        ))}
      </details>
    </section>
  )
}
