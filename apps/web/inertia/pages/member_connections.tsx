import Navigation from '../components/navigation'
import { Head, Link } from '@inertiajs/react'

type Member = { id: string; name: string }
export default function MemberConnections({
  profile,
  relation,
  members,
  page,
  lastPage,
}: {
  profile: Member
  relation: 'following' | 'followers'
  members: Member[]
  page: number
  lastPage: number
}) {
  const title = relation === 'followers' ? 'Abonnés' : 'Abonnements'
  const path = '/members/' + profile.id
  return (
    <Navigation>
      <Head title={title + ' · ' + profile.name} />
      <main id="main-content" tabIndex={-1} className="p-4 sm:p-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <Link className="font-bold underline" href={path}>
            Retour au profil de {profile.name}
          </Link>
          <h1 className="member-title">
            {title} · {profile.name}
          </h1>
          {members.length ? (
            <ul className="divide-y divide-black/30">
              {members.map((user) => (
                <li key={user.id}>
                  <Link
                    className="block p-4 font-bold underline hover:bg-yellow-100"
                    href={'/members/' + user.id}
                  >
                    {user.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>{relation === 'followers' ? 'Aucun abonné.' : 'Aucun abonnement.'}</p>
          )}
          {lastPage > 1 && (
            <nav
              aria-label="Pages des membres"
              className="flex flex-wrap gap-4 font-bold underline"
            >
              {page > 1 && (
                <Link href={path + '/' + relation + '?page=' + (page - 1)}>Page précédente</Link>
              )}
              {page < lastPage && (
                <Link href={path + '/' + relation + '?page=' + (page + 1)}>Page suivante</Link>
              )}
            </nav>
          )}
        </div>
      </main>
    </Navigation>
  )
}
