import Navigation from '../components/navigation'
import { Head, Link, useForm } from '@inertiajs/react'
import { Button } from '~/components/motion/button/base'

type InboxItem = {
  id: string
  title: string
  isRead: boolean
  createdAt: string
  actor: { id: string; name: string } | null
  video: { id: string; title: string } | null
}

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'America/Guadeloupe',
  dateStyle: 'medium',
  timeStyle: 'short',
})

export default function Notifications({
  notifications,
  page,
  lastPage,
}: {
  notifications: InboxItem[]
  page: number
  lastPage: number
}) {
  const form = useForm({ page })
  return (
    <Navigation>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-5 p-5">
        <Head title="Notifications" />

        <h1 className="member-title">Notifications</h1>
        {notifications.length === 0 ? (
          <p>Aucune notification.</p>
        ) : (
          <ul className="divide-y divide-black/30">
            {notifications.map((item) => (
              <li key={item.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-black">{item.title}</h2>
                  {!item.isRead && (
                    <span className="border-2 border-black bg-lemon px-2 text-sm font-bold text-black">
                      Non lue
                    </span>
                  )}
                </div>
                <time className="block text-sm" dateTime={item.createdAt}>
                  {dateFormat.format(new Date(item.createdAt))}
                </time>
                {item.actor && (
                  <p>
                    De{' '}
                    <Link className="font-bold underline" href={'/members/' + item.actor.id}>
                      {item.actor.name}
                    </Link>
                  </p>
                )}
                {item.video && (
                  <a className="block font-bold underline" href={'/m/' + item.video.id}>
                    {item.video.title}
                  </a>
                )}
                {!item.isRead && (
                  <Button
                    type="button"
                    className="h-auto rounded-none border-2 border-black px-3 py-2 font-bold"
                    disabled={form.processing}
                    onClick={() =>
                      form.patch('/notifications/' + item.id + '/read', { preserveScroll: true })
                    }
                  >
                    Marquer comme lue
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {lastPage > 1 && (
          <nav
            className="flex flex-wrap gap-4 font-bold underline"
            aria-label="Pagination des notifications"
          >
            {page > 1 && <Link href={'/notifications?page=' + (page - 1)}>Précédent</Link>}
            {page < lastPage && <Link href={'/notifications?page=' + (page + 1)}>Suivant</Link>}
          </nav>
        )}
      </main>
    </Navigation>
  )
}
