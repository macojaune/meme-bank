import { EncodedPacketSink, Input, MATROSKA, MP4, OGG, QTFF, UrlSource, WEBM } from 'mediabunny'

// Presentation timestamps are not necessarily in decode order (B-frames), or evenly spaced.
export async function frameTimes(src: string, duration: number, signal: AbortSignal) {
  if (signal.aborted) return []
  const input = new Input({
    formats: [MP4, QTFF, WEBM, MATROSKA, OGG],
    source: new UrlSource(src, {
      requestInit: { credentials: 'same-origin', redirect: 'error' },
      maxCacheSize: 2 * 1024 * 1024,
      getRetryDelay: () => null,
    }),
  })
  const dispose = () => input.dispose()
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return []
    const sink = new EncodedPacketSink(track)
    const times = new Set<number>()
    let count = 0
    for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true })) {
      // Bound the index independently of the timestamps in an untrusted file.
      if (++count > 120_000 || signal.aborted) return []
      const ms = Math.floor(packet.timestamp * 1000 + 1e-6)
      if (ms >= 0 && ms < duration) times.add(ms)
    }
    return [...times].sort((a, b) => a - b)
  } finally {
    signal.removeEventListener('abort', dispose)
    dispose()
  }
}
