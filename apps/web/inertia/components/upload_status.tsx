import { useEffect, useState } from 'react'
import { processingLabels, type ProcessingStage } from '../../shared/video_processing'

export default function UploadStatus({ videoId }: { videoId: string }) {
  const [stage, setStage] = useState<ProcessingStage | null>(null)
  const [paused, setPaused] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const res = await fetch('/api/v1/videos/' + videoId + '/status', {
          signal: abort.signal,
          headers: { Accept: 'application/json' },
        })
        if (!res.ok) throw new Error()
        const { data } = await res.json()
        if (abort.signal.aborted) return
        setStage(data.stage)
        if (data.stage === 'failed' || data.stage === 'ready') return
        if (Date.now() - started < 120_000) timer = setTimeout(refresh, 4000)
        else setPaused(true)
      } catch {
        if (!abort.signal.aborted) setPaused(true)
      }
    }
    setPaused(false)
    void refresh()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [attempt, videoId])
  return (
    <section
      aria-label="Traitement de la vidéo ajoutée"
      className="mb-5 space-y-2 border-4 border-black bg-yellow-100 p-4"
    >
      <h2 className="font-black uppercase">Vidéo reçue</h2>
      <p role="status">
        {stage
          ? processingLabels[stage]
          : paused
            ? 'État indisponible'
            : 'Vérification du traitement…'}
      </p>
      {paused && (
        <button className="font-bold underline" onClick={() => setAttempt((v) => v + 1)}>
          Actualiser l’état
        </button>
      )}
      <a className="block font-bold underline" href={'/m/' + videoId}>
        Ouvrir la fiche du mème
      </a>
    </section>
  )
}
