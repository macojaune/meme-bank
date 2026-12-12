import type { TranscriptionResult, TranscriptionSegment } from '#services/ai/ai_interfaces'

type Transcript = {
  transcriptionText: string
  language: string
  segments: TranscriptionSegment[] | null
  confidence?: number | null
}

function normalized(text: string) {
  return text.trim().replace(/\s+/g, ' ')
}

function reliable(confidence?: number | null) {
  return (
    confidence === undefined ||
    confidence === null ||
    (Number.isFinite(confidence) && confidence >= 0.5 && confidence <= 1)
  )
}

// The whole current revision must be aligned. Never guess which words belong
// to one side of a cut or reuse an old alignment after a manual correction.
export function excerptTranscript(
  source: Transcript,
  startMs: number,
  endMs: number
): TranscriptionResult | null {
  const segments = source.segments
  if (!segments?.length || !reliable(source.confidence)) return null
  const retained: TranscriptionSegment[] = []
  let previousEnd = 0
  for (const segment of segments) {
    if (
      !segment ||
      typeof segment.text !== 'string' ||
      !segment.text.trim() ||
      !Number.isFinite(segment.start) ||
      !Number.isFinite(segment.end) ||
      segment.start < previousEnd ||
      segment.end <= segment.start ||
      !reliable(segment.confidence)
    )
      return null
    previousEnd = segment.end
    if (segment.end <= startMs / 1000 || segment.start >= endMs / 1000) continue
    if (segment.start < startMs / 1000 || segment.end > endMs / 1000) return null
    const start = Math.round(segment.start * 1000) - startMs
    const end = Math.round(segment.end * 1000) - startMs
    if (start >= end) return null
    retained.push({
      start: start / 1000,
      end: end / 1000,
      text: normalized(segment.text),
    })
  }
  if (
    !retained.length ||
    normalized(segments.map((s) => s.text).join(' ')) !== normalized(source.transcriptionText)
  )
    return null
  return {
    text: retained.map((s) => s.text).join(' '),
    language: source.language,
    segments: retained,
  }
}
