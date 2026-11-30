import { useEffect, useState } from 'react'

export default function ThemePreference() {
  const [preference, setPreference] = useState('system')
  useEffect(() => {
    const read = () => setPreference(document.documentElement.dataset.preference ?? 'system')
    read()
    window.addEventListener('memebank:theme-changed', read)
    return () => window.removeEventListener('memebank:theme-changed', read)
  }, [])
  return (
    <label className="inline-flex flex-wrap items-center gap-2 text-sm font-bold">
      Apparence
      <select
        className="border-2 border-current bg-white px-2 py-1 text-black"
        value={preference}
        onChange={(event) =>
          window.dispatchEvent(
            new CustomEvent('memebank:set-theme', { detail: event.target.value })
          )
        }
      >
        <option value="system">Selon l’appareil</option>
        <option value="light">Clair</option>
        <option value="dark">Sombre</option>
      </select>
    </label>
  )
}
