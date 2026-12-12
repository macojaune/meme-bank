import CollectionNav from '../components/collection_nav'
import Navigation from '../components/navigation'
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
    <Navigation>
      <Head title="Mes listes de lecture" />
      <main id="main-content" tabIndex={-1} className="p-4 sm:p-8">
        <div className="mx-auto max-w-5xl space-y-5">
          <h1 className="member-title">Mes listes de lecture</h1>
          <CollectionNav current="lists" />
          {add && (
            <p>
              Ajouter <strong>{add.title || 'Sans titre'}</strong> à une liste.
            </p>
          )}
          {lists.length > 0 ? (
            <ul className="divide-y divide-black/30">
              {lists.map((list) => (
                <li
                  key={list.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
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
            <nav className="flex flex-wrap gap-4 font-bold underline" aria-label="Pages des listes">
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
    </Navigation>
  )
}
