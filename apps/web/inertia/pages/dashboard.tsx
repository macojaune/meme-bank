import { Head, Link, router, usePage } from '@inertiajs/react'
import { useState } from 'react'
import Navigation from '../components/navigation'
import CollectionNav from '../components/collection_nav'
import VideoCard, { type Video } from '../components/video_card'
import VideoModal from '../components/video_modal'
import TokenAccess from '../components/token_access'
import PointsToast from '../components/points_toast'
import { deleteVideo } from '../utils/delete_video'
import { isCollectionTab } from '../../shared/video_collection'

interface DashboardProps {
  canIssueUploadToken: boolean
  auth: { user: { id: string } }
  stats: { videos: number; views: number; likes: number; points: number }
  videos: Video[]
  likedVideos: Video[]
}

export default function Dashboard({
  auth,
  stats,
  videos,
  likedVideos,
  canIssueUploadToken,
}: DashboardProps) {
  const { url } = usePage()
  const requested = new URLSearchParams(url.split('?')[1]).get('tab')
  const tab = isCollectionTab(requested) ? requested : 'videos'
  const [selection, setSelection] = useState<string | null>(null)
  const sections = {
    videos: { items: videos, empty: 'Tu n’as pas encore ajouté de vidéo.' },
    remixes: { items: videos.filter((v) => v.isRemix), empty: 'Tu n’as pas encore créé de remix.' },
    drafts: { items: videos.filter((v) => !v.isPublished), empty: 'Tu n’as aucun brouillon.' },
    favorites: { items: likedVideos, empty: 'Les mèmes que tu aimes apparaîtront ici.' },
  }
  const section = requested === 'account' ? null : sections[tab]
  const activeVideos = section?.items ?? []

  return (
    <Navigation>
      <Head title={section ? 'Ma collection' : 'Statistiques et Raycast'} />
      <main id="main-content" tabIndex={-1} className="member-width pt-6 sm:pt-10">
        {section ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="member-title">Ma collection</h1>
              <Link href="/dashboard?tab=account" className="text-sm font-bold underline">
                Statistiques et Raycast
              </Link>
            </div>
            <CollectionNav current={tab} />
            {activeVideos.length ? (
              <div className="video-grid">
                {activeVideos.map((video) => (
                  <VideoCard
                    key={video.id}
                    video={video}
                    onVideoClick={() => setSelection(video.id)}
                    onPublish={
                      video.userId === auth.user.id
                        ? () => router.post('/videos/' + video.id + '/publish')
                        : undefined
                    }
                  />
                ))}
              </div>
            ) : (
              <div className="space-y-5 py-10 text-center">
                <p className="text-xl font-bold">{section.empty}</p>
                {tab === 'videos' || tab === 'drafts' ? (
                  <Link href="/upload" className="member-action">
                    Ajouter une vidéo
                  </Link>
                ) : (
                  <Link href="/gallery" className="member-action">
                    Explorer les mèmes
                  </Link>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="mx-auto max-w-3xl space-y-8">
            <h1 className="member-title">Mes statistiques</h1>
            <dl className="grid grid-cols-2 gap-6 border-y-2 border-black py-5 sm:grid-cols-4">
              {(
                [
                  ['Vidéos', stats.videos],
                  ['Vues', stats.views],
                  ['Mentions J’aime', stats.likes],
                  ['Points de karma', stats.points],
                ] as const
              ).map(([label, count]) => (
                <div key={label}>
                  <dt className="text-sm font-bold">{label}</dt>
                  <dd className="text-3xl font-black">{count.toLocaleString('fr-FR')}</dd>
                </div>
              ))}
            </dl>
            <section>
              <h2 className="text-2xl font-black uppercase tracking-tight">Raycast</h2>
              <TokenAccess integration="raycast" />
            </section>
            {canIssueUploadToken && (
              <section>
                <h2 className="text-2xl font-black uppercase tracking-tight">MemeBank CLI</h2>
                <p className="mt-2 text-sm">
                  Ce jeton autorise ton agent à importer et publier des vidéos en ton nom pendant
                  30 jours.
                </p>
                <TokenAccess integration="cli" />
              </section>
            )}
            <Link href="/dashboard" className="inline-block font-bold underline">
              Retour à ma collection
            </Link>
          </div>
        )}
      </main>
      <VideoModal
        video={activeVideos.find(({ id }) => id === selection) ?? null}
        videoIds={activeVideos.map(({ id }) => id)}
        onNavigate={setSelection}
        userId={auth.user.id}
        onClose={() => setSelection(null)}
        onDelete={(id) => deleteVideo(id, { tab, onDeleted: () => setSelection(null) })}
        onDetailsChange={() => {
          router.reload({ only: ['videos', 'likedVideos'] })
        }}
        onRemixOpen={() => router.reload({ only: ['videos', 'stats'] })}
      />
      <PointsToast userId={auth.user.id} />
    </Navigation>
  )
}
