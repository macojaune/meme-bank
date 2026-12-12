import { ratio, type Crop, type Format, type Size } from '../../../shared/remix_crop.js'
import { clamp } from '../../../shared/remix_timeline.js'

export function originalCrop({ width, height }: Size): Crop {
  return { format: 'original', sourceWidth: width, sourceHeight: height, x: 0, y: 0, width, height }
}

export function moveCrop(crop: Crop, x: number, y: number): Crop {
  return {
    ...crop,
    x: clamp(Math.round(x), 0, crop.sourceWidth - crop.width),
    y: clamp(Math.round(y), 0, crop.sourceHeight - crop.height),
  }
}

export function resizeCrop(crop: Crop, size: Size): Crop {
  return moveCrop(
    { ...crop, ...size },
    crop.x + (crop.width - size.width) / 2,
    crop.y + (crop.height - size.height) / 2
  )
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a
}

// Prefer integer multiples of the selected ratio. For a source with large coprime
// dimensions, keep smooth zoom and round only the shorter side to a whole pixel.
export function zoomRange(crop: Crop) {
  const { sourceWidth: width, sourceHeight: height, format } = crop
  const aspect = ratio(format, { width, height }) ?? crop.width / crop.height
  const divisor = gcd(width, height)
  const exactStep =
    format === 'original' ? width / divisor : format === '16:9' ? 16 : format === '9:16' ? 9 : 1
  const maxWidth = Math.min(width, height * aspect)
  const step = exactStep <= Math.min(32, maxWidth / 4) ? exactStep : 1
  const max = Math.floor(maxWidth / step + 1e-6)
  const min = Math.min(max, Math.ceil(Math.max(2, 2 * aspect) / step))
  return { aspect, step, min, max, current: Math.round(crop.width / step) }
}

export function zoomCrop(crop: Crop, units: number) {
  const { step, min, max, aspect } = zoomRange(crop)
  const width = clamp(Math.round(units), min, max) * step
  return resizeCrop(crop, { width, height: Math.round(width / aspect) })
}

export function changeFormat(crop: Crop, format: Format): Crop {
  const next = { ...crop, format }
  if (format === 'free') return next
  const before = zoomRange(crop)
  return zoomCrop(next, (zoomRange(next).max * before.current) / before.max)
}

// The player remains object-contain. Its letterboxing is not part of the selection.
export function viewport(crop: Crop, box: Size) {
  const scale = Math.min(box.width / crop.sourceWidth, box.height / crop.sourceHeight)
  const left = (box.width - crop.sourceWidth * scale) / 2 + crop.x * scale
  const top = (box.height - crop.sourceHeight * scale) / 2 + crop.y * scale
  const width = crop.width * scale
  const height = crop.height * scale
  const zoom = Math.min(box.width / width, box.height / height)
  const dx = (box.width - width * zoom) / 2 - left * zoom
  const dy = (box.height - height * zoom) / 2 - top * zoom
  return {
    left,
    top,
    width,
    height,
    scale,
    clipPath: `inset(${top}px ${box.width - left - width}px ${box.height - top - height}px ${left}px)`,
    transform: `translate(${dx}px, ${dy}px) scale(${zoom})`,
  }
}
