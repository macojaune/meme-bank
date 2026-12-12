import { useForm } from '@inertiajs/react'
import { Input } from '~/components/motion/input'
import { Button } from '~/components/motion/button/base'

export type PlaylistSummary = { id: string; name: string; description: string | null }
export const playlistButton =
  'h-auto rounded-none border-2 border-black bg-lemon px-4 py-2 font-bold text-black hover:bg-yellow-400'

export default function PlaylistForm({
  list,
  add,
  onSaved,
}: {
  list?: PlaylistSummary
  add?: string
  onSaved?: () => void
}) {
  const form = useForm({
    name: list?.name ?? '',
    description: list?.description ?? '',
    ...(add ? { add } : {}),
  })
  return (
    <form
      className="max-w-2xl space-y-3 border-t-2 border-black pt-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (list) form.patch('/playlists/' + list.id, { onSuccess: onSaved })
        else form.post('/playlists')
      }}
    >
      <Input
        label="Nom de la liste"
        maxLength={120}
        required
        value={form.data.name}
        onChange={(v) => form.setData('name', v)}
      />
      <label htmlFor="playlist-description" className="block font-bold">
        Description (facultative)
      </label>
      <textarea
        id="playlist-description"
        className="w-full border border-black bg-white p-2"
        maxLength={500}
        value={form.data.description}
        onChange={(e) => form.setData('description', e.target.value)}
      />
      {Object.values(form.errors).map((error) => (
        <p key={error} role="alert">
          {error}
        </p>
      ))}
      <Button
        className={playlistButton}
        type="submit"
        disabled={form.processing || !form.data.name.trim()}
      >
        {list ? 'Enregistrer' : add ? 'Créer la liste et ajouter ce mème' : 'Créer la liste'}
      </Button>
    </form>
  )
}
