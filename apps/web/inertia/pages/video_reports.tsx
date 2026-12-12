import Navigation from '../components/navigation'
import { Head, Link, useForm } from '@inertiajs/react'

type Entry = {
  id: string
  videoId: string | null
  title: string
  reason: string
  description: string | null
  reporters: number
  date: string
}
const states = { pending: 'En attente', resolved: 'Traités', dismissed: 'Écartés' } as const

export default function VideoReports({
  entries,
  status,
  page,
  lastPage,
}: {
  entries: Entry[]
  status: keyof typeof states
  page: number
  lastPage: number
}) {
  const form = useForm({})
  return (
    <Navigation>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-4 p-5">
        <Head title="Signalements" />

        <h1 className="member-title">Signalements</h1>
        <nav aria-label="État des signalements" className="flex flex-wrap gap-4">
          {Object.entries(states).map(([key, label]) => (
            <Link
              key={key}
              aria-current={status === key ? 'page' : undefined}
              className={status === key ? 'font-black' : 'underline'}
              href={'/moderation?state=' + key}
            >
              {label}
            </Link>
          ))}
        </nav>
        {entries.length === 0 && <p>Aucun signalement dans cette liste.</p>}
        {entries.map((e) => (
          <article key={e.id} className="space-y-2 border-t border-black py-4">
            <h2 className="text-xl font-bold">
              {e.videoId ? (
                <a href={'/m/' + e.videoId} className="underline">
                  {e.title}
                </a>
              ) : (
                e.title
              )}
            </h2>
            <p>
              {e.reason} · {e.date}
            </p>
            {e.description && <p className="whitespace-pre-wrap break-words">{e.description}</p>}
            {e.reporters > 1 && (
              <p className="bg-yellow-200 p-2 font-bold">
                {e.reporters} membres ont un signalement ouvert pour cette vidéo.
              </p>
            )}
            {status === 'pending' && (
              <div className="flex flex-wrap gap-3">
                {(['resolved', 'dismissed'] as const).map((choice) => (
                  <button
                    key={choice}
                    className="border-2 border-black px-3 py-1 font-bold"
                    disabled={form.processing}
                    onClick={() => {
                      form.transform(() => ({ status: choice }))
                      form.patch('/moderation/' + e.id)
                    }}
                  >
                    {choice === 'resolved' ? 'Marquer comme traité' : 'Écarter'}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
        <nav className="flex gap-4 underline" aria-label="Pagination des signalements">
          {page > 1 && (
            <Link href={'/moderation?state=' + status + '&page=' + (page - 1)}>Précédent</Link>
          )}
          {page < lastPage && (
            <Link href={'/moderation?state=' + status + '&page=' + (page + 1)}>Suivant</Link>
          )}
        </nav>
      </main>
    </Navigation>
  )
}
