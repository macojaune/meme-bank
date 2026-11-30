import { Head, router } from '@inertiajs/react'
import { useState } from 'react'
import VideoUploadForm, { type UploadData } from '../components/video_upload_form.js'
import Navigation from '../components/navigation'

interface UploadProps {
  auth: {
    user: {
      fullName: string
    }
  }
}

export default function Upload({ auth }: UploadProps) {
  const [isProcessing, setIsProcessing] = useState(false)

  const [progress, setProgress] = useState<number | null>(null)

  const handleUpload = (upload: UploadData) => {
    setProgress(null)
    setIsProcessing(true)

    // Use Inertia's router.post instead of fetch to avoid 302 issues
    router.post('/videos/upload', upload, {
      onProgress: event => setProgress(event?.percentage ?? null),
      onError: (errors) => {
        console.error('Upload error:', errors)
        alert("Impossible d’envoyer la vidéo")
        setIsProcessing(false)
      },
      onFinish: () => {
        setIsProcessing(false)
      },
    })
  }

  return (
    <>
      <Head title="Ajouter un mème" />
      <div className="min-h-screen bg-bg">
        <Navigation user={{ fullName: auth.user.fullName }} isLoggedIn={true} />

        <div className="max-w-4xl mx-auto p-4 sm:p-6 lg:p-8">
          {isProcessing && <div role="status" className="mb-3 font-bold">
            Envoi de la vidéo{progress !== null ? ` · ${progress} %` : '…'}
            <progress aria-label="Progression de l’envoi" value={progress ?? undefined} max={100} className="block w-full" />
          </div>}
          <VideoUploadForm onUpload={handleUpload} isProcessing={isProcessing} />
        </div>
      </div>
    </>
  )
}
