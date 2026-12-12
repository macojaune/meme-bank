import CollectionNav from '../components/collection_nav'
import Navigation from '../components/navigation'
import { Head, Link, useForm } from '@inertiajs/react'
import { useState } from 'react'
import PlaylistForm, { playlistButton, type PlaylistSummary } from '~/components/playlist_form'
import { Button } from '~/components/motion/button/base'

export default function Playlist({
  list,
  videos,
  page,
  lastPage,
}: {
  list: PlaylistSummary
  videos: { id: string; title: string }[]
  page: number
  lastPage: number
}) {
  const [editing, setEditing] = useState(false)
  const form = useForm({})
  const path = '/playlists/' + list.id
  return (
    <Navigation>
      <Head title={list.name} />
      <main id="main-content" tabIndex={-1} className="p-4 sm:p-8">
        <div className="mx-auto max-w-5xl space-y-5">
          <Link className="font-bold underline" href="/playlists">
            Mes listes de lecture
          </Link>
          <h1 className="member-title">{list.name}</h1>
          <CollectionNav current="lists" />
          {list.description && (
            <p className="whitespace-pre-wrap break-words">{list.description}</p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button className={playlistButton} onClick={() => setEditing(!editing)}>
              {editing ? 'Annuler' : 'Modifier la liste'}
            </Button>
            <Button
              className={playlistButton}
              disabled={form.processing}
              onClick={() => {
                if (window.confirm('Supprimer cette liste de lecture ?')) form.delete(path)
              }}
            >
              Supprimer la liste
            </Button>
          </div>
          {editing && <PlaylistForm list={list} onSaved={() => setEditing(false)} />}
          {videos.length > 0 ? (
            <ol className="divide-y divide-black/30">
              {videos.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <a href={'/m/' + v.id} className="break-words font-bold underline">
                    {v.title || 'Sans titre'}
                  </a>
                  <Button
                    className={playlistButton}
                    aria-label={'Retirer ' + (v.title || 'Sans titre')}
                    disabled={form.processing}
                    onClick={() => form.delete(path + '/videos/' + v.id)}
                  >
                    Retirer
                  </Button>
                </li>
              ))}
            </ol>
          ) : (
            <p>Cette liste ne contient aucune vidéo disponible.</p>
          )}
          {lastPage > 1 && (
            <nav className="flex flex-wrap gap-4 font-bold underline" aria-label="Pages des vidéos">
              {page > 1 && <Link href={path + '?page=' + (page - 1)}>Page précédente</Link>}
              {page < lastPage && <Link href={path + '?page=' + (page + 1)}>Page suivante</Link>}
            </nav>
          )}
          <Link className="font-bold underline" href="/gallery">
            Choisir un mème dans la galerie
          </Link>
        </div>
      </main>
    </Navigation>
  )
}
