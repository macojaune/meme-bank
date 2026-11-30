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
        <a href="#upload-content" className="skip-link">Aller au formulaire</a>
        <Navigation user={{ fullName: auth.user.fullName }} isLoggedIn={true} />

        <main id="upload-content" tabIndex={-1} className="max-w-4xl mx-auto p-4 sm:p-6 lg:p-8">
          <h1 className="mb-4 text-2xl font-black uppercase">Ajouter un mème</h1>
          {isProcessing && <div role="status" className="mb-3 font-bold">
            Envoi de la vidéo{progress !== null ? ` · ${progress} %` : '…'}
            <progress aria-label="Progression de l’envoi" value={progress ?? undefined} max={100} className="block w-full" />
          </div>}
          <VideoUploadForm onUpload={handleUpload} isProcessing={isProcessing} />
        </main>
      </div>
    </>
  )
}
