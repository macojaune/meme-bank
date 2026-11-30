import type User from '#models/user'
import { Head, router, Link } from '@inertiajs/react'
import { useState } from 'react'
import { Button, ButtonLink } from '~/components/motion/button/base'
import { Card } from '~/components/motion/card'
import { AspectRatio } from '~/components/motion/aspect-ratio'
import VideoModal from '../components/video_modal'
import RaycastAccess from '../components/raycast_access'
import { processingLabels, type ProcessingStage } from '../../shared/video_processing'
import PointsToast from '../components/points_toast'

interface Person {
  id: string
  name: string
  socialMediaHandle?: string | null
}

interface Video {
  processingStage?: ProcessingStage
  id: string
  title: string
  description: string | null
  filePath: string
  thumbnailPath: string | null
  durationSeconds: number | null
  isPublished: boolean
  region: string | null
  viewCount: number
  likeCount: number
  createdAt: string
  userId: string
  persons: Person[]
}

interface UserStats {
  videos: number
  views: number
  likes: number
  points: number
}

interface DashboardProps {
  auth: {
    user: Pick<User, 'id' | 'fullName' | 'email' | 'canReviewReports'>
    isLoggedIn: boolean
  }
  stats: UserStats
  videos: Video[]
  likedVideos?: Video[]
}

const VideoIcon = () => (
  <svg
    width="48"
    height="48"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polygon points="23 7 16 12 23 17 23 7" />
    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
  </svg>
)

const EyeIcon = () => (
  <svg
    width="48"
    height="48"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

const HeartIcon = () => (
  <svg
    width="48"
    height="48"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  </svg>
)

const TrophyIcon = () => (
  <svg
    width="48"
    height="48"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
    <path d="M4 22h16" />
    <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
    <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
    <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
  </svg>
)

const UploadIcon = () => (
  <svg
    aria-hidden="true"
    className="shrink-0"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
)

const PlayIcon = () => (
  <svg
    width="48"
    height="48"
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="currentColor"
    strokeWidth="2"
  >
    <polygon points="5 3 19 12 5 21 5 3" />
  </svg>
)

function StatCard({
  icon,
  label,
  value,
  color,
}: {
  icon: React.ReactNode
  label: string
  value: number
  color: string
}) {
  return (
    <Card
      className={`${color} gap-0 rounded-none border-4 border-black p-6 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]`}
    >
      <div className="flex justify-center mb-2">
        <div className="text-black">{icon}</div>
      </div>
      <h3 className="font-black uppercase text-center text-sm mb-2">{label}</h3>
      <p className="font-black text-center text-5xl md:text-6xl leading-none">
        {value.toLocaleString()}
      </p>
    </Card>
  )
}

function VideoCard({
  video,
  onClick,
  onPublish,
}: {
  video: Video
  onClick: () => void
  onPublish?: () => void
}) {
  const [imageLoaded, setImageLoaded] = useState(false)
  const [imageError, setImageError] = useState(false)

  const thumbnailUrl = video.thumbnailPath

  return (
    <div
      className="relative bg-white border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] overflow-hidden group cursor-pointer hover:translate-y-[-4px] hover:shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] transition-all"
    >
      <button
        type="button"
        aria-label={`Ouvrir la fiche : ${video.title || 'Sans titre'}`}
        aria-haspopup="dialog"
        onClick={onClick}
        className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-4 focus-visible:-outline-offset-4 focus-visible:outline-black"
      />
      {/* Thumbnail */}
      <AspectRatio ratio={16 / 9} animated={false} className="bg-gray-100">
        {!imageError && thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt={video.title || 'Sans titre'}
            className={`w-full h-full object-cover absolute inset-0 transition-opacity duration-300 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
            loading="lazy"
            onLoad={() => setImageLoaded(true)}
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-yellow-300 to-pink-400 absolute inset-0">
            <span className="text-4xl">🎬</span>
          </div>
        )}

        {/* Play overlay */}
        <div
          className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <div className="w-16 h-16 bg-white border-4 border-black flex items-center justify-center shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
            <PlayIcon />
          </div>
        </div>

        {/* Status Badge */}
        <div className="absolute top-2 right-2">
          {video.isPublished ? (
            <span className="px-3 py-1 bg-green-400 border-2 border-black font-black text-xs uppercase shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
              PUBLIE
            </span>
          ) : (
            <span className="px-3 py-1 bg-yellow-400 border-2 border-black font-black text-xs uppercase shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
              Brouillon
            </span>
          )}
        </div>
      </AspectRatio>

      {/* Info */}
      <div className="p-4">
        <h3 className="font-black uppercase truncate mb-2 text-sm leading-tight">
          {video.title || 'Sans titre'}
        </h3>

        {video.processingStage && <p className="mb-2 text-sm font-bold">{processingLabels[video.processingStage]}</p>}

        {/* Tags */}
        {video.persons.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-3">
            {video.persons.slice(0, 2).map((person) => (
              <span
                key={person.id}
                className="px-2 py-0.5 bg-cyan border-2 border-black text-xs font-bold"
              >
                {person.name}
              </span>
            ))}
          </div>
        )}

        {/* Footer */}
        <div className="flex justify-between items-center pt-2 border-t-2 border-gray-100">
          <span className="text-xs font-bold text-gray-600">{video.viewCount} vues</span>
          <span className="text-xs font-bold text-gray-600">{video.likeCount} likes</span>
        </div>

        {/* Publish button for pending videos */}
        {!video.isPublished && onPublish && (
          <Button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onPublish()
            }}
            className="relative z-20 mt-3 h-auto w-full rounded-none bg-yellow-400 text-black hover:bg-yellow-400 border-4 border-black px-4 py-2 font-black uppercase text-sm shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-[-2px] hover:translate-y-[-2px] hover:shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] transition-[translate,box-shadow,background-color]"
          >
            PUBLIER
          </Button>
        )}
      </div>
    </div>
  )
}

export default function Dashboard({ auth, stats, videos, likedVideos = [] }: DashboardProps) {
  const [selection, setSelection] = useState<{
    id: string
    section: 'favorites' | 'archives'
  } | null>(null)
  const activeVideos = selection?.section === 'favorites' ? likedVideos : videos
  const selectedVideo = activeVideos.find(({ id }) => id === selection?.id) ?? null

  const handlePublish = (videoId: string) => {
    router.post(`/videos/${videoId}/publish`, {}, { onSuccess: () => router.reload() })
  }

  const handleDelete = () => {
    setSelection(null)
    router.reload()
  }

  return (
    <>
      <Head title="Dashboard - Meme Bank" />
      <div className="min-h-screen bg-white">
        <a href="#dashboard-content" className="skip-link">Aller à mon espace</a>
        {/* Header */}
        <header className="sticky top-0 z-50 bg-white border-b-4 border-black">
          <div className="max-w-full mx-auto px-4 py-3 flex justify-between items-center">
            <Link
              href="/"
              className="text-2xl md:text-3xl font-black uppercase tracking-tight hover:opacity-70 transition-opacity"
            >
              MEME BANK
            </Link>
            <div className="flex flex-wrap justify-end gap-2 items-center">
              <Link href="/profile" className="font-bold uppercase text-sm px-2 py-2 hover:underline">Mon profil</Link>
              <Link
                href="/gallery"
                className="font-bold uppercase text-sm px-3 py-2 hover:underline"
              >
                GALLERIE
              </Link>
              <Link href="/" className="font-bold uppercase text-sm px-3 py-2 hover:underline">
                ACCUEIL
              </Link>
            </div>
          </div>
        </header>

        <main id="dashboard-content" tabIndex={-1}>
        {/* Hero */}
        <div className="max-w-full mx-auto px-4 py-8 md:py-12">
          <h1 className="text-4xl md:text-6xl lg:text-7xl font-black uppercase text-center mb-6 leading-none break-words">
            BIENVENUE,
            <br />
            <span className="bg-yellow-400 px-1 text-black">{auth.user.fullName}</span>
          </h1>

          <div className="text-center">
            <ButtonLink
              href="/upload"
              className="h-auto max-w-full rounded-none bg-yellow-400 border-4 border-black px-5 sm:px-8 py-4 text-black font-black uppercase text-base sm:text-lg shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] hover:bg-yellow-400 hover:translate-x-[-2px] hover:translate-y-[-2px] hover:shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] focus-visible:outline-2 focus-visible:outline-offset-4"
            >
              <UploadIcon />
              <span>Ajouter un mème</span>
            </ButtonLink>
            <RaycastAccess />
            <Link href="/notifications" className="mt-3 block font-bold underline">Notifications</Link>
            <Link href="/saved" className="mt-3 block font-bold underline">À voir plus tard</Link>
            {auth.user.canReviewReports && <Link className="block font-bold underline" href="/moderation">Signalements</Link>}
            <Link className="mt-3 inline-block font-bold underline" href="/playlists">Mes listes de lecture</Link>
          </div>
        </div>

        {/* Stats */}
        <div className="max-w-full mx-auto px-4 pb-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard icon={<VideoIcon />} label="Videos" value={stats.videos} color="bg-cyan" />
            <StatCard icon={<EyeIcon />} label="Vues" value={stats.views} color="bg-pink-400" />
            <StatCard icon={<HeartIcon />} label="Likes" value={stats.likes} color="bg-red-500" />
            <StatCard
              icon={<TrophyIcon />}
              label="Points de Karma"
              value={stats.points}
              color="bg-yellow-400"
            />
          </div>
        </div>

        {/* Favorites */}
        {likedVideos.length > 0 && (
          <div className="max-w-full mx-auto px-4 py-8 border-t-4 border-black">
            <h2 className="text-3xl md:text-4xl font-black uppercase mb-6">MES FAVORIS</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {likedVideos.map((video) => (
                <VideoCard
                  key={video.id}
                  video={video}
                  onClick={() => setSelection({ id: video.id, section: 'favorites' })}
                />
              ))}
            </div>
          </div>
        )}

        {/* My Videos */}
        <div className="max-w-full mx-auto px-4 py-8 border-t-4 border-black">
          <h2 className="text-3xl md:text-4xl font-black uppercase mb-6">MES ARCHIVES</h2>

          {videos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {videos.map((video) => (
                <VideoCard
                  key={video.id}
                  video={video}
                  onClick={() => setSelection({ id: video.id, section: 'archives' })}
                  onPublish={() => handlePublish(video.id)}
                />
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <p className="text-xl font-bold mb-4">Aucune video pour le moment</p>
              <ButtonLink
                href="/upload"
                className="h-auto rounded-none bg-yellow-400 text-black hover:bg-yellow-400 border-4 border-black px-6 py-3 font-black uppercase shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-[-2px] hover:translate-y-[-2px] transition-[translate,box-shadow,background-color]"
              >
                Ajouter une vidéo
              </ButtonLink>
            </div>
          )}
        </div>

        </main>
        {/* Modal */}
        <VideoModal
          video={selectedVideo}
          videoIds={activeVideos.map(({ id }) => id)}
          onNavigate={(id) => setSelection((current) => current && { ...current, id })}
          userId={auth.user.id.toString()}
          onClose={() => setSelection(null)}
          onDelete={handleDelete}
          onDetailsChange={() => router.reload({ only: ['videos', 'likedVideos'] })}
          onRemixOpen={() => router.reload({ only: ['videos', 'stats'] })}
        />

        {/* Footer */}
        <footer className="border-t-4 border-black py-8 text-center bg-black text-white">
          <p className="font-black text-4xl md:text-6xl uppercase tracking-tighter">MEME BANK</p>
        </footer>

        <PointsToast userId={auth.user.id.toString()} />
      </div>
    </>
  )
}
