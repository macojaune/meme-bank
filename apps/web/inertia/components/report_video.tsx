import { useState, type FormEvent } from 'react'
import axios from 'axios'
import { reportReasons } from '../../shared/video_reports'

export default function ReportVideo({ videoId }: { videoId: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'received' | 'failed'>('idle')
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state === 'sending') return
    const form = new FormData(event.currentTarget)
    setState('sending')
    try {
      const { data } = await axios.post(
        '/api/v1/videos/' + videoId + '/reports',
        Object.fromEntries(form)
      )
      setState(data?.received ? 'received' : 'failed')
    } catch {
      setState('failed')
    }
  }
  return (
    <details className="mt-3">
      <summary className="w-fit cursor-pointer font-bold underline">Signaler ce mème</summary>
      {state === 'received' ? (
        <p role="status">Signalement reçu.</p>
      ) : (
        <form className="mt-2 grid gap-2" onSubmit={send}>
          <label className="grid font-bold">
            Motif
            <select name="reason" className="border-2 border-black bg-white p-2">
              {Object.entries(reportReasons).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid font-bold">
            Précisions (facultatives)
            <textarea name="description" maxLength={1500} className="border-2 border-black p-2" />
          </label>
          {state === 'failed' && (
            <p role="alert">Signalement non envoyé. Réessaie dans un instant.</p>
          )}
          <button
            disabled={state === 'sending'}
            className="w-fit border-2 border-black bg-white px-3 py-2 font-bold"
          >
            Envoyer le signalement
          </button>
        </form>
      )}
    </details>
  )
}
