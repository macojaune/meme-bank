import { useState, useEffect } from 'react'
import { Link, router } from '@inertiajs/react'
import { Check, Pencil, Plus } from 'lucide-react'
import { Button } from '~/components/motion/button/base'
import { categoryTagClass } from './category_picker'
import ReportVideo from './report_video'
import VideoComments from './video_comments'
import type { VideoDetails } from './video_details_editor'

type Person = VideoDetails['persons'][number]

interface Transcription {
  id: string
  text: string
  language: string
  status: string
  confidence: number | null
  revisionNumber: number
  pointsAwarded: number
  canAdd: boolean
}

function TranscriptionSection({
  videoId,
  mediaVersion,
  skipAutoTranscription,
}: {
  videoId: string
  mediaVersion: string
  skipAutoTranscription?: boolean
}) {
  const [transcription, setTranscription] = useState<Transcription | null>(null)
  const [loading, setLoading] = useState(true)
  const [isEditing, setIsEditing] = useState(false)
  const [editedText, setEditedText] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [correctionReason, setCorrectionReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Transcription | null>(null)
  const [added, setAdded] = useState(false)
  const endpoint = `/api/v1/videos/${videoId}/transcription`

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setLoading(true)
      setFailed(false)
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal,
          redirect: 'error',
        })
        if (response.status === 404) {
          if (!controller.signal.aborted) setTranscription(null)
          return
        }
        if (!response.ok) throw new Error('Transcription unavailable')
        const { data } = await response.json()
        if (!controller.signal.aborted) {
          setTranscription(data)
          setEditedText(data.canAdd ? '' : data.text)
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint, attempt])

  const creating = !transcription || transcription.canAdd
  const canSave =
    !saving &&
    !conflict &&
    !!editedText.trim() &&
    (creating || editedText.trim() !== transcription.text.trim())

  function cancel() {
    const current = conflict ?? transcription
    setTranscription(current)
    setEditedText(current && !current.canAdd ? current.text : '')
    setIsEditing(false)
    setCorrectionReason('')
    setError('')
    setConflict(null)
  }

  async function submit() {
    if (!canSave) return
    setSaving(true)
    setError('')
    if (!creating) {
      router.post(
        endpoint + '/correct',
        { text: editedText, reason: correctionReason },
        {
          preserveState: true,
          preserveScroll: true,
          onSuccess: () => {
            setIsEditing(false)
            setCorrectionReason('')
            setAttempt((value) => value + 1)
          },
          onFinish: () => setSaving(false),
        }
      )
      return
    }

    try {
      const csrf = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='))
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': decodeURIComponent(csrf?.slice('XSRF-TOKEN='.length) ?? ''),
        },
        body: JSON.stringify({ text: editedText.trim(), mediaVersion }),
      })
      if (response.status === 401 || response.status === 419) {
        setError('Ta session a expiré. Copie ton texte avant de te reconnecter.')
        return
      }
      if (response.status === 404) {
        setError('Cette vidéo n’est plus disponible.')
        return
      }
      if (response.status === 409 || response.status === 422) {
        const { message, data } = await response.json()
        setError(message)
        if (data) setConflict(data)
        return
      }
      if (!response.ok) throw new Error('Transcription unavailable')
      const { data } = await response.json()
      setTranscription(data)
      setEditedText(data.text)
      setIsEditing(false)
      setAdded(true)
    } catch {
      setError('Impossible d’enregistrer la transcription. Réessaie.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="border-t-2 border-black pt-3">
        <div className="animate-pulse">
          <div className="h-4 bg-gray-300 w-3/4 mb-2"></div>
          <div className="h-4 bg-gray-300 w-1/2"></div>
        </div>
      </div>
    )
  }

  if (failed)
    return (
      <button type="button" className="viewer-action" onClick={() => setAttempt(attempt + 1)}>
        Recharger la transcription
      </button>
    )
  const pending = !transcription && !skipAutoTranscription
  if (creating && !isEditing) {
    return (
      <div className="space-y-3 border-t-2 border-black pt-3">
        <h3 className="font-bold uppercase text-sm">
          {pending ? 'Transcription en cours…' : 'Aucune transcription'}
        </h3>
        {!pending && (
          <Button type="button" className="viewer-action" onClick={() => setIsEditing(true)}>
            <Plus size={16} aria-hidden />
            Ajouter une transcription
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="border-t-2 border-black pt-3">
      <div className="flex flex-wrap justify-between items-center mb-3 gap-2">
        <h3 className="font-black uppercase text-sm">
          {creating ? 'Ajouter une transcription' : 'Transcription'}
        </h3>
        {!creating && (
          <div className="flex items-center gap-2">
            <span className="px-2 py-1 bg-[#95edf1] text-black text-xs font-bold uppercase">
              {transcription.language}
            </span>
            {transcription.pointsAwarded > 0 && (
              <span className="px-2 py-1 bg-green-400 text-black text-xs font-bold uppercase border-2 border-black">
                +{transcription.pointsAwarded} PTS
              </span>
            )}
          </div>
        )}
      </div>

      {isEditing ? (
        <div className="space-y-3">
          <textarea
            autoFocus
            disabled={saving}
            aria-label={creating ? 'Texte de la transcription' : 'Transcription corrigée'}
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            className="w-full h-40 p-3 border-4 border-black bg-white focus:bg-yellow-50 focus:shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] outline-none text-base font-medium resize-none"
            placeholder={
              creating ? 'Écris ce que tu entends dans la vidéo…' : 'Corrige la transcription…'
            }
          />
          {!creating && (
            <input
              disabled={saving}
              type="text"
              aria-label="Raison de la correction"
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              className="w-full p-3 border-4 border-black bg-white focus:bg-yellow-50 focus:shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] outline-none text-base font-medium"
              placeholder="Raison de la correction (optionnel)"
            />
          )}
          {error && (
            <p role="alert" className="text-sm font-bold text-red-800">
              {error}
            </p>
          )}
          {conflict && (
            <blockquote className="whitespace-pre-wrap break-words border-l-4 border-black pl-3">
              {conflict.text}
            </blockquote>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={submit}
              disabled={!canSave}
              className="viewer-action viewer-remix"
            >
              <Check size={16} aria-hidden />
              {saving ? 'Enregistrement…' : creating ? 'Enregistrer' : 'Soumettre (+10 pts)'}
            </Button>
            <Button type="button" onClick={cancel} disabled={saving} className="viewer-action">
              {conflict ? 'Voir la version enregistrée' : 'Annuler'}
            </Button>
          </div>
        </div>
      ) : (
        transcription && (
          <>
            {added && (
              <p role="status" className="mb-2 text-sm font-bold">
                Transcription enregistrée.
              </p>
            )}
            <p className="whitespace-pre-wrap break-words font-medium text-base leading-relaxed mb-4">
              {transcription.text}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-black pt-3">
              <span className="text-xs font-bold text-gray-500 uppercase">
                Révision nº {transcription.revisionNumber}
              </span>
              <Button
                type="button"
                onClick={() => {
                  setAdded(false)
                  setIsEditing(true)
                }}
                className="viewer-action"
              >
                <Pencil size={16} aria-hidden />
                CORRIGER (+10 PTS)
              </Button>
            </div>
          </>
        )
      )}
    </div>
  )
}

function PeopleAndCategories({
  details,
  onPersonClick,
}: {
  details: VideoDetails
  onPersonClick?: (person: Person) => void
}) {
  return (
    <section className="space-y-4">
      <div>
        <h3 className="mb-2 text-sm font-black uppercase">Personnes</h3>
        <div className="flex flex-wrap gap-2">
          {details.persons.length ? (
            details.persons.map((person) =>
              onPersonClick ? (
                <Button
                  key={person.id}
                  type="button"
                  onClick={() => onPersonClick(person)}
                  className="h-auto rounded-none border-2 border-black bg-cyan px-3 py-1.5 text-sm font-bold text-black hover:bg-black hover:text-white"
                >
                  {person.name}
                </Button>
              ) : (
                <span
                  key={person.id}
                  className="border-2 border-black bg-cyan px-3 py-1.5 text-sm font-bold"
                >
                  {person.name}
                </span>
              )
            )
          ) : (
            <span className="text-sm text-gray-600">Aucune personne identifiée</span>
          )}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-black uppercase">Catégories</h3>
        <div className="flex flex-wrap gap-2">
          {details.categories.length ? (
            details.categories.map((category) => (
              <span key={category.id} className={categoryTagClass}>
                {category.name}
              </span>
            ))
          ) : (
            <span className="text-sm text-gray-600">Aucune catégorie</span>
          )}
        </div>
      </div>
    </section>
  )
}

export default function VideoInformation({
  details,
  opening,
  onOpen,
  onDelete,
  onEdit,
  onPersonClick,
}: {
  details: VideoDetails & {
    video: { id: string; isPublished: boolean; skipAutoTranscription?: boolean }
    related: { id: string; title: string }[]
  }
  opening: boolean
  onOpen: (id: string) => void
  onDelete?: (id: string) => void
  onEdit: () => void
  onPersonClick?: (person: Person) => void
}) {
  const { video } = details
  return (
    <>
      <Link className="block font-bold underline" href={'/playlists?add=' + video.id}>
        Ajouter à une liste de lecture
      </Link>
      <PeopleAndCategories details={details} onPersonClick={onPersonClick} />
      <TranscriptionSection
        key={details.mediaVersion}
        mediaVersion={details.mediaVersion}
        videoId={video.id}
        skipAutoTranscription={video.skipAutoTranscription}
      />
      {details.related.length > 0 && (
        <nav aria-label="Mèmes associés" className="space-y-2 border-t-2 border-black pt-3">
          <h3 className="font-black uppercase">Mèmes associés</h3>
          <ul>
            {details.related.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="py-2 text-left font-bold underline"
                  disabled={opening}
                  onClick={() => onOpen(item.id)}
                >
                  {item.title || 'Sans titre'}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {video.isPublished && <ReportVideo videoId={video.id} />}
      <VideoComments videoId={video.id} />
      {details.canEdit && (
        <Button className="viewer-action" onClick={onEdit}>
          Modifier la fiche
        </Button>
      )}
      {onDelete && (
        <div className="border-t border-[#c4c0b9] pt-3">
          <button
            type="button"
            className="py-2 text-sm font-bold text-red-800 underline"
            onClick={() => onDelete(video.id)}
          >
            Supprimer cette vidéo
          </button>
        </div>
      )}
    </>
  )
}
