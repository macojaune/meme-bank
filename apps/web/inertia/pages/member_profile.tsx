import ThemePreference from '../components/theme_preference'
import { Head, Link, useForm } from '@inertiajs/react'
import { useState } from 'react'
import { Button } from '~/components/motion/button/base'
import { Input } from '~/components/motion/input'

interface Props {
  member: { id: string; name: string; bio: string }
  following: 'approved' | 'pending' | null
  own: boolean
  stats: { videos: number; views: number; likes: number }
  videos: { id: string; title: string; published: boolean; thumbnail: string | null }[]
  page: number
  lastPage: number
}

const buttonClass =
  'h-auto rounded-none border-2 border-black bg-yellow-300 px-4 py-2 font-bold text-black hover:bg-yellow-400'

export default function MemberProfile({
  member,
  own,
  following,
  stats,
  videos,
  page,
  lastPage,
}: Props) {
  const [editing, setEditing] = useState(false)
  const form = useForm({ displayName: member.name, bio: member.bio })
  const follow = useForm({})
  const path = own ? '/profile' : '/members/' + member.id
  return (
    <>
      <Head title={own ? 'Mon profil' : member.name} />
      <main className="min-h-screen bg-[#fff8e7] p-4 text-black sm:p-8">
        <div className="mx-auto max-w-4xl space-y-6">
          <nav
            aria-label="Navigation du profil"
            className="flex flex-wrap gap-5 font-bold underline"
          >
            <Link href="/dashboard">Mon compte</Link>
            <Link href="/gallery">Galerie</Link>
            {own && <Link href="/notifications">Notifications</Link>}
            {own && <Link href="/settings">Paramètres du compte</Link>}
          </nav>
          <section className="space-y-4 border-4 border-black bg-white p-5 shadow-neo sm:p-8">
            <h1 className="break-words text-3xl font-black uppercase sm:text-5xl">{member.name}</h1>
            {member.bio && <p className="whitespace-pre-wrap break-words">{member.bio}</p>}
            <dl className="flex flex-wrap gap-6">
              {[
                ['Vidéos', stats.videos],
                ['Vues', stats.views],
                ['Mentions J’aime', stats.likes],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm font-bold">{label}</dt>
                  <dd className="text-2xl font-black">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center gap-4">
              <Link className="font-bold underline" href={'/members/' + member.id + '/followers'}>
                Abonnés
              </Link>
              <Link className="font-bold underline" href={'/members/' + member.id + '/following'}>
                Abonnements
              </Link>
              {!own && (
                <Button
                  className={buttonClass}
                  disabled={follow.processing}
                  onClick={() => {
                    const endpoint = '/members/' + member.id + '/follow'
                    if (following) follow.delete(endpoint, { preserveScroll: true })
                    else follow.post(endpoint, { preserveScroll: true })
                  }}
                >
                  {following === 'pending'
                    ? 'Annuler la demande'
                    : following
                      ? 'Ne plus suivre'
                      : 'Suivre'}
                </Button>
              )}
            </div>
            {own && <ThemePreference />}
            {own && !editing && (
              <Button className={buttonClass} onClick={() => setEditing(true)}>
                Modifier mon profil
              </Button>
            )}
            {own && editing && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  form.patch('/profile', {
                    preserveScroll: true,
                    onSuccess: () => setEditing(false),
                  })
                }}
              >
                <Input
                  label="Nom affiché"
                  value={form.data.displayName}
                  onChange={(v) => form.setData('displayName', v)}
                  required
                  maxLength={100}
                />
                <label className="block font-bold" htmlFor="profile-bio">
                  Biographie
                </label>
                <textarea
                  id="profile-bio"
                  className="w-full border-2 border-black p-2"
                  value={form.data.bio}
                  maxLength={500}
                  onChange={(e) => form.setData('bio', e.target.value)}
                />
                {Object.values(form.errors).map((error) => (
                  <p key={error} role="alert">
                    {error}
                  </p>
                ))}
                <div className="flex gap-3">
                  <Button type="submit" className={buttonClass} disabled={form.processing}>
                    Enregistrer
                  </Button>
                  <Button
                    type="button"
                    className={buttonClass}
                    disabled={form.processing}
                    onClick={() => {
                      form.setData({ displayName: member.name, bio: member.bio })
                      form.clearErrors()
                      setEditing(false)
                    }}
                  >
                    Annuler
                  </Button>
                </div>
              </form>
            )}
          </section>
          <section aria-label="Vidéos du profil" className="space-y-4">
            <h2 className="text-2xl font-black uppercase">
              {own ? 'Mes vidéos' : 'Vidéos publiées'}
            </h2>
            {!videos.length && <p>Aucune vidéo.</p>}
            <ul className="grid gap-3 sm:grid-cols-2">
              {videos.map((video) => (
                <li key={video.id}>
                  <Link
                    href={'/m/' + video.id}
                    className="flex items-center gap-3 border-2 border-black bg-white p-3 font-bold hover:bg-yellow-100"
                  >
                    {video.thumbnail && (
                      <img
                        alt=""
                        className="h-14 w-20 shrink-0 bg-black object-contain"
                        src={video.thumbnail}
                        loading="lazy"
                      />
                    )}
                    <span className="break-words">
                      {video.title || 'Sans titre'}
                      {!video.published && <small className="block">Brouillon</small>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {lastPage > 1 && (
              <nav aria-label="Pages des vidéos" className="flex gap-4 font-bold underline">
                {page > 1 && <Link href={path + '?page=' + (page - 1)}>Page précédente</Link>}
                {page < lastPage && <Link href={path + '?page=' + (page + 1)}>Page suivante</Link>}
              </nav>
            )}
          </section>
        </div>
      </main>
    </>
  )
}
