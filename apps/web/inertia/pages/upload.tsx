import { Head, router } from '@inertiajs/react'
import { useState } from 'react'
import VideoUploadForm, { type UploadData } from '../components/video_upload_form.js'
import Navigation from '../components/navigation'
import { trackEvent } from '../utils/analytics'

export default function Upload() {
  const [isProcessing, setIsProcessing] = useState(false)

  const [progress, setProgress] = useState<number | null>(null)

  const handleUpload = (upload: UploadData) => {
    setProgress(null)
    setIsProcessing(true)

    // Use Inertia's router.post instead of fetch to avoid 302 issues
    router.post('/videos/upload', upload, {
      onProgress: (event) => setProgress(event?.percentage ?? null),
      onSuccess: ({ props }) => {
        if (props.uploadedVideoId) void trackEvent('meme_added')
      },
      onError: (errors) => {
        console.error('Upload error:', errors)
        alert('Impossible d’envoyer la vidéo')
        setIsProcessing(false)
      },
      onFinish: () => {
        setIsProcessing(false)
      },
    })
  }

  return (
    <Navigation>
      <Head title="Ajouter un mème" />
      <main id="main-content" tabIndex={-1} className="max-w-3xl mx-auto p-4 sm:p-8">
        <h1 className="member-title mb-6">Ajouter un mème</h1>
        {isProcessing && (
          <div role="status" className="mb-3 font-bold">
            Envoi de la vidéo{progress !== null ? ` · ${progress} %` : '…'}
            <progress
              aria-label="Progression de l’envoi"
              value={progress ?? undefined}
              max={100}
              className="block w-full"
            />
          </div>
        )}
        <VideoUploadForm onUpload={handleUpload} isProcessing={isProcessing} />
      </main>
    </Navigation>
  )
}
