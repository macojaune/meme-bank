import { useState } from 'react'
import axios from 'axios'
import { Button } from './motion/button/base'

export default function SaveVideoButton({
  videoId,
  saved,
  onChange,
}: {
  videoId: string
  saved: boolean
  onChange: (value: boolean) => void
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function toggle() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const url = '/api/v1/videos/' + videoId + '/bookmark'
      const { data } = saved ? await axios.delete(url) : await axios.put(url)
      if (typeof data.saved !== 'boolean') throw new Error()
      onChange(data.saved)
    } catch {
      setError('Impossible de mettre à jour les vidéos à voir plus tard.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <Button
        type="button"
        className="h-auto rounded-none border-2 border-black bg-white px-3 py-2 font-bold text-black"
        aria-pressed={saved}
        disabled={busy}
        onClick={toggle}
      >
        {saved ? 'Retirer des vidéos à voir plus tard' : 'Garder pour plus tard'}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
