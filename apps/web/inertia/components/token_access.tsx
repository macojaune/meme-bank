import axios from 'axios'
import { useState } from 'react'

const integrations = {
  raycast: {
    endpoint: '/api/raycast/token',
    action: 'Connecter Raycast',
    label: 'Jeton de lecture MemeBank',
    instructions: 'Copie ce jeton de lecture dans les préférences de MemeBank sur Raycast.',
  },
  cli: {
    endpoint: '/api/agent/token',
    action: 'Générer un jeton CLI',
    label: 'Jeton d’import MemeBank CLI',
    instructions: 'Enregistre ce jeton dans MEMEBANK_UPLOAD_TOKEN. Il ne sera affiché qu’une fois.',
  },
}

export default function TokenAccess({ integration }: { integration: keyof typeof integrations }) {
  const { endpoint, action, label, instructions } = integrations[integration]
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function connect() {
    setBusy(true)
    try {
      const result = await axios.post<{ token: string }>(endpoint)
      setToken(result.data.token)
      setMessage('')
    } catch {
      setMessage('Impossible de créer le jeton. Reconnecte-toi et réessaie.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 max-w-md">
      {token ? (
        <div className="text-sm break-words">
          {instructions} Il expire dans 30 jours.
          <input
            aria-label={label}
            className="mt-2 w-full border-2 border-black p-2"
            type="text"
            autoComplete="off"
            spellCheck={false}
            readOnly
            value={token}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button
            type="button"
            className="mt-2 font-bold underline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(token)
                setMessage('Jeton copié.')
              } catch {
                setMessage('Sélectionne le jeton puis copie-le avec ⌘C.')
              }
            }}
          >
            Copier le jeton
          </button>
          {integration === 'cli' && (
            <button
              type="button"
              className="ml-4 font-bold underline"
              onClick={() => {
                setToken('')
                setMessage('')
              }}
            >
              Fermer
            </button>
          )}
        </div>
      ) : (
        <button type="button" className="member-action" onClick={connect} disabled={busy}>
          {busy ? 'Création du jeton…' : action}
        </button>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  )
}
