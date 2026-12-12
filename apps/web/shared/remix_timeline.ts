export const MIN_REMIX_DURATION_MS = 100
export const MAX_REMIX_DURATION_MS = 60_000
export type Bounds = { startMs: number; endMs: number }
export type Segment = { start: number; end: number; text: string }

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

export function initialBounds(position: number, duration: number): Bounds {
  const startMs = clamp(Math.round(position), 0, duration - MIN_REMIX_DURATION_MS)
  return { startMs, endMs: Math.min(duration, startMs + MAX_REMIX_DURATION_MS) }
}

export function clipError({ startMs, endMs }: Bounds, duration: number) {
  if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || startMs < 0 || endMs > duration) {
    return 'Les deux repères doivent être dans la vidéo.'
  }
  if (endMs - startMs < MIN_REMIX_DURATION_MS) return 'Choisis au moins 0,1 seconde.'
  if (endMs - startMs > MAX_REMIX_DURATION_MS) return 'Choisis au maximum 60 secondes.'
  return ''
}

export function moveHandle(bounds: Bounds, edge: keyof Bounds, value: number, duration: number) {
  if (edge === 'startMs') {
    const startMs = clamp(value, 0, bounds.endMs - MIN_REMIX_DURATION_MS)
    return { startMs, endMs: Math.min(bounds.endMs, startMs + MAX_REMIX_DURATION_MS) }
  }
  const endMs = clamp(value, bounds.startMs + MIN_REMIX_DURATION_MS, duration)
  return { startMs: Math.max(bounds.startMs, endMs - MAX_REMIX_DURATION_MS), endMs }
}

export function nextBoundary(frames: number[], time: number, direction: number, duration: number) {
  if (!frames.length) return clamp(time + direction, 0, duration)
  let low = 0
  let high = frames.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (frames[mid] < time || (frames[mid] === time && direction > 0)) low = mid + 1
    else high = mid
  }
  return direction > 0 ? (frames[low] ?? duration) : (frames[low - 1] ?? 0)
}

// Never infer timing from untimed words or expose stale text from an earlier revision.
export function timedSegments(
  segments: (Segment & { confidence?: number })[] | null,
  transcript: string,
  confidence?: number | null
): Segment[] {
  const reliable = (score?: number | null) =>
    score === undefined || score === null || (Number.isFinite(score) && score >= 0.5 && score <= 1)
  if (
    !Array.isArray(segments) ||
    !transcript ||
    !reliable(confidence) ||
    transcript.startsWith('[Transcription placeholder')
  )
    return []
  const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ').normalize('NFC')
  const valid: Segment[] = []
  let previousEnd = 0
  for (const segment of segments) {
    if (!segment || typeof segment.text !== 'string' || !reliable(segment.confidence)) return []
    const { start, end } = segment
    const text = normalize(segment.text)
    if (
      !text ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < previousEnd ||
      end <= start
    )
      return []
    valid.push({ start, end, text })
    previousEnd = end
  }
  return valid.map((segment) => segment.text).join(' ') === normalize(transcript) ? valid : []
}
