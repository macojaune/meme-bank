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
    <>
      <Head title={title + ' · ' + profile.name} />
      <main className="min-h-screen bg-[#fff8e7] p-4 sm:p-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <Link className="font-bold underline" href={path}>
            Retour au profil de {profile.name}
          </Link>
          <h1 className="break-words text-3xl font-black uppercase">
            {title} · {profile.name}
          </h1>
          {members.length ? (
            <ul className="divide-y-2 divide-black border-4 border-black bg-white">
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
            <nav aria-label="Pages des membres" className="flex gap-4 font-bold underline">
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
    </>
  )
}
