import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  clamp,
  clipError,
  MAX_REMIX_DURATION_MS,
  moveHandle,
  nextBoundary,
  MIN_REMIX_DURATION_MS,
  type Bounds,
  type Segment,
} from '../../../shared/remix_timeline'

export function timeLabel(ms: number) {
  return `${(ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} s`
}

// Seek a muted decoder independently: building the filmstrip must never move the player.
function Filmstrip({ src, duration }: { src: string; duration: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'metadata'
    let index = 0
    const count = 10
    const width = canvas.width / count
    const height = canvas.height
    const seek = () => {
      video.currentTime = ((index + 0.5) / count) * (duration / 1000)
    }
    video.onloadedmetadata = seek
    video.onseeked = () => {
      const scale = Math.max(width / video.videoWidth, height / video.videoHeight)
      const w = width / scale
      const h = height / scale
      context.drawImage(
        video,
        (video.videoWidth - w) / 2,
        (video.videoHeight - h) / 2,
        w,
        h,
        index * width,
        0,
        width,
        height
      )
      index++
      if (index < count) seek()
      else release()
    }
    function release() {
      video.onloadedmetadata = video.onseeked = video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
    video.onerror = release
    video.src = src
    return release
  }, [src, duration])

  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      width={800}
      height={120}
      className="block h-full w-full bg-neutral-800"
    />
  )
}

type Props = {
  src: string
  duration: number
  bounds: Bounds
  position: number
  frames: number[]
  onChange: (selection: Bounds, edge: keyof Bounds) => void
  onInvalid: (invalid: boolean) => void
  onSeek: (position: number) => void
  segments: Segment[]
  editOriginal: boolean
}

const names = { startMs: 'Début', endMs: 'Fin' }
const edges = ['startMs', 'endMs'] as const

export default function Timeline({
  src,
  duration,
  bounds,
  frames,
  onChange,
  onInvalid,
  onSeek,
  position,
  segments,
  editOriginal,
}: Props) {
  const { startMs, endMs } = bounds
  const strip = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; edge: keyof Bounds; origin: number; initial: Bounds } | null>(
    null
  )
  const [draft, setDraft] = useState<{ edge: keyof Bounds; value: string } | null>(null)
  const percent = (ms: number) => `${(100 * ms) / duration}%`
  const choices = segments
    .map(({ start, end, text }) => ({
      startMs: Math.round(start * 1000),
      endMs: Math.round(end * 1000),
      text,
    }))
    .filter((item) => !clipError(item, duration))

  const longOriginal = editOriginal && duration > MAX_REMIX_DURATION_MS
  const validate = (selection: Bounds) =>
    longOriginal && selection.startMs === 0 && selection.endMs === duration
      ? ''
      : clipError(selection, duration)
  const error = validate(
    draft
      ? {
          ...bounds,
          [draft.edge]: draft.value ? Math.round(Number(draft.value) * 1000) : Number.NaN,
        }
      : bounds
  )
  useEffect(() => {
    onInvalid(!!error)
  }, [error, onInvalid])

  function adjust(edge: keyof Bounds, value: number, initial = bounds) {
    setDraft(null)
    // A long original can be kept whole. Never shorten the opposite end implicitly.
    if (longOriginal) {
      const ms =
        edge === 'startMs'
          ? clamp(value, 0, initial.endMs - MIN_REMIX_DURATION_MS)
          : clamp(value, initial.startMs + MIN_REMIX_DURATION_MS, duration)
      onChange({ ...initial, [edge]: ms }, edge)
    } else {
      onChange(moveHandle(initial, edge, value, duration), edge)
    }
  }

  function step(edge: keyof Bounds, direction: number) {
    adjust(edge, nextBoundary(frames, bounds[edge], direction, duration))
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const started = drag.current
    if (!started || event.pointerId !== started.id || !strip.current) return
    const delta = Math.round(
      ((event.clientX - started.origin) / strip.current.getBoundingClientRect().width) * duration
    )
    adjust(started.edge, started.initial[started.edge] + delta, started.initial)
  }

  function handleKey(event: KeyboardEvent, edge: keyof Bounds) {
    const { key } = event
    if (key === 'ArrowLeft' || key === 'ArrowDown') step(edge, -1)
    else if (key === 'ArrowRight' || key === 'ArrowUp') step(edge, 1)
    else if (key === 'Home') adjust(edge, 0)
    else if (key === 'End') adjust(edge, duration)
    else if (key === 'PageDown') adjust(edge, bounds[edge] - 1000)
    else if (key === 'PageUp') adjust(edge, bounds[edge] + 1000)
    else return
    event.preventDefault()
  }

  return (
    <section
      aria-label="Découper le passage"
      className="space-y-2 border-t-2 border-black pt-3 tabular-nums"
    >
      <div className="flex items-center justify-between">
        <h4 className="font-black">Découper</h4>
        {editOriginal && (draft || startMs !== 0 || endMs !== duration) && (
          <button
            type="button"
            className="py-1 text-xs font-bold underline underline-offset-2"
            onClick={() => {
              setDraft(null)
              onChange({ startMs: 0, endMs: duration }, 'startMs')
            }}
          >
            Tout garder
          </button>
        )}
        <output className="bg-[#95edf1] text-[#131313] px-2 py-1 text-xs font-black">
          {timeLabel(endMs - startMs)}
        </output>
      </div>
      {longOriginal && (
        <p className="text-xs">Garde la vidéo entière ou choisis un passage de 60 s maximum.</p>
      )}
      <div ref={strip} className="relative mx-6 h-16 select-none">
        <Filmstrip src={src} duration={duration} />
        <div className="absolute inset-0 overflow-hidden">
          <div
            className="absolute inset-y-0 border-y-[3px] border-yellow-300! shadow-[0_0_0_100vw_#0009]"
            style={{ left: percent(startMs), right: percent(duration - endMs) }}
          />
          <div
            className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_black]"
            style={{ left: percent(position) }}
          />
          <input
            type="range"
            min={0}
            max={duration}
            value={position}
            aria-label="Position dans la vidéo"
            aria-valuetext={timeLabel(position)}
            onChange={(e) => onSeek(e.currentTarget.valueAsNumber)}
            className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-100"
          />
        </div>
        {edges.map((edge) => (
          <button
            type="button"
            key={edge}
            role="slider"
            aria-label={names[edge] + ' sur la bande'}
            aria-valuemin={edge === 'startMs' ? 0 : startMs + MIN_REMIX_DURATION_MS}
            aria-valuemax={edge === 'endMs' ? duration : endMs - MIN_REMIX_DURATION_MS}
            aria-valuenow={bounds[edge]}
            aria-valuetext={timeLabel(bounds[edge])}
            className="absolute top-0 flex h-full w-7 touch-none items-center justify-center cursor-ew-resize focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-blue-600"
            style={{
              left: percent(bounds[edge]),
              transform: edge === 'startMs' ? 'translateX(-85%)' : 'translateX(-15%)',
            }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = { id: event.pointerId, edge, initial: bounds, origin: event.clientX }
              onChange(bounds, edge)
            }}
            onPointerMove={move}
            onLostPointerCapture={() => {
              drag.current = null
            }}
            onKeyDown={(e) => handleKey(e, edge)}
          >
            <span className="grid h-full w-4 place-items-center border border-black bg-yellow-300">
              <span className="h-5 w-0.5 bg-black" />
            </span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {edges.map((edge) => (
          <div key={edge} className="min-w-0">
            <label htmlFor={'remix-' + edge} className="text-xs font-bold">
              {names[edge]} (s)
            </label>
            <div className="flex items-center border-2 border-black bg-white">
              {[-1, 1].map((direction) => (
                <button
                  key={direction}
                  type="button"
                  onClick={() => step(edge, direction)}
                  aria-label={
                    names[edge] +
                    (direction < 0 ? ' moins ' : ' plus ') +
                    (frames.length ? 'une image' : 'une milliseconde')
                  }
                  className={`grid h-9 w-7 shrink-0 place-items-center hover:bg-yellow-300 ${direction > 0 ? 'order-last' : ''}`}
                >
                  {direction < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
                </button>
              ))}
              <input
                id={'remix-' + edge}
                required
                type="number"
                step={0.001}
                min={0}
                max={duration / 1000}
                className="h-9 min-w-0 flex-1 text-center text-sm font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                value={draft?.edge === edge ? draft.value : String(bounds[edge] / 1000)}
                onChange={(e) => {
                  const value = e.currentTarget.value
                  setDraft({ edge, value })
                  const ms = Math.round(Number(value) * 1000)
                  const selection = { ...bounds, [edge]: ms }
                  // Retain a valid first endpoint while the user types the other one.
                  const adjustingLongClip =
                    longOriginal &&
                    selection.startMs >= 0 &&
                    selection.endMs <= duration &&
                    selection.endMs - selection.startMs > MAX_REMIX_DURATION_MS
                  if (value && (adjustingLongClip || !validate(selection)))
                    onChange(selection, edge)
                }}
                onBlur={() => {
                  if (!error) setDraft(null)
                }}
              />
            </div>
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {!!choices.length && (
        <label className="block text-xs font-bold">
          Caler sur une réplique
          <select
            className="mt-1 h-10 w-full border-2 border-black bg-white px-2 text-sm"
            value=""
            onChange={(event) => {
              setDraft(null)
              const { startMs: start, endMs: end } = choices[Number(event.currentTarget.value)]
              onChange({ startMs: start, endMs: end }, 'startMs')
            }}
          >
            <option value="" disabled>
              Choisir une réplique
            </option>
            {choices.map(({ startMs: start, text }, index) => (
              <option key={index} value={index}>
                {timeLabel(start)} · {text}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  )
}
