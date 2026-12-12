import CollectionNav from '../components/collection_nav'
import Navigation from '../components/navigation'
import { Head, Link, router } from '@inertiajs/react'
import SaveVideoButton from '../components/save_video_button'

export default function SavedVideos({
  videos,
  page,
  lastPage,
}: {
  videos: { id: string; title: string }[]
  page: number
  lastPage: number
}) {
  return (
    <Navigation>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl space-y-5 p-5">
        <Head title="À voir plus tard" />

        <h1 className="member-title">À voir plus tard</h1>
        <CollectionNav current="saved" />
        {videos.length === 0 ? (
          <p>Aucun mème enregistré ici.</p>
        ) : (
          <ul className="divide-y divide-black/30">
            {videos.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <a href={'/m/' + v.id} className="font-bold underline">
                  {v.title || 'Sans titre'}
                </a>
                <SaveVideoButton
                  videoId={v.id}
                  saved
                  onChange={() =>
                    router.visit(
                      '/saved?page=' + (videos.length === 1 && page > 1 ? page - 1 : page),
                      { preserveScroll: true, replace: true }
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <nav className="flex gap-4 underline" aria-label="Pagination des vidéos enregistrées">
          {page > 1 && <Link href={'/saved?page=' + (page - 1)}>Précédent</Link>}
          {page < lastPage && <Link href={'/saved?page=' + (page + 1)}>Suivant</Link>}
        </nav>
        <Link href="/gallery" className="font-bold underline">
          Explorer les mèmes
        </Link>
      </main>
    </Navigation>
  )
}
