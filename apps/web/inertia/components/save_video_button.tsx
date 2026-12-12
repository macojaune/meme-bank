import { useState } from 'react'
import { Bookmark } from 'lucide-react'
import axios from 'axios'
import { Button } from './motion/button/base'

export default function SaveVideoButton({
  videoId,
  compact,
  saved,
  onChange,
}: {
  videoId: string
  compact?: boolean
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
  const label = saved ? 'Retirer des vidéos à voir plus tard' : 'Garder pour plus tard'
  return (
    <div className={compact ? 'contents' : ''}>
      <Button
        type="button"
        className={
          compact
            ? 'viewer-action'
            : 'h-auto rounded-none border-2 border-black bg-white px-3 py-2 font-bold text-black'
        }
        aria-label={label}
        title={compact ? label : undefined}
        aria-pressed={saved}
        disabled={busy}
        onClick={toggle}
      >
        {compact ? <Bookmark aria-hidden fill={saved ? 'currentColor' : 'none'} /> : label}
      </Button>
      {error && (
        <p role="alert" className="order-last w-full text-sm">
          {error}
        </p>
      )}
    </div>
  )
}
