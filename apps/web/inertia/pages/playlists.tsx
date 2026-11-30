import { Head, Link, useForm } from '@inertiajs/react'
import PlaylistForm, { playlistButton, type PlaylistSummary } from '~/components/playlist_form'
import { Button } from '~/components/motion/button/base'

export default function Playlists({
  lists,
  add,
  page,
  lastPage,
}: {
  lists: PlaylistSummary[]
  add: { id: string; title: string } | null
  page: number
  lastPage: number
}) {
  const form = useForm({})
  const query = add ? '&add=' + add.id : ''
  return (
    <>
      <Head title="Mes listes de lecture" />
      <main className="min-h-screen bg-[#fff8e7] p-4 sm:p-8">
        <div className="mx-auto max-w-3xl space-y-5">
          <nav className="flex gap-5 font-bold underline">
            <Link href="/dashboard">Mon compte</Link>
            <Link href="/gallery">Galerie</Link>
          </nav>
          <h1 className="text-3xl font-black uppercase">Mes listes de lecture</h1>
          {add && (
            <p>
              Ajouter <strong>{add.title || 'Sans titre'}</strong> à une liste.
            </p>
          )}
          {lists.length > 0 ? (
            <ul className="divide-y-2 divide-black border-4 border-black bg-white">
              {lists.map((list) => (
                <li key={list.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <Link className="break-words font-bold underline" href={'/playlists/' + list.id}>
                    {list.name}
                  </Link>
                  {add && (
                    <Button
                      className={playlistButton}
                      aria-label={'Ajouter à ' + list.name}
                      disabled={form.processing}
                      onClick={() => form.post('/playlists/' + list.id + '/videos/' + add.id)}
                    >
                      Ajouter
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>Tu n’as pas encore de liste.</p>
          )}
          {lastPage > 1 && (
            <nav className="flex gap-4 font-bold underline" aria-label="Pages des listes">
              {page > 1 && (
                <Link href={'/playlists?page=' + (page - 1) + query}>Page précédente</Link>
              )}
              {page < lastPage && (
                <Link href={'/playlists?page=' + (page + 1) + query}>Page suivante</Link>
              )}
            </nav>
          )}
          <h2 className="text-xl font-black">Nouvelle liste</h2>
          <PlaylistForm add={add?.id} />
        </div>
      </main>
    </>
  )
}
