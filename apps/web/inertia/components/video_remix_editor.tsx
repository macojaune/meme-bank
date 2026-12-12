import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Button } from '~/components/motion/button/base'
import { Input } from '~/components/motion/input'

import { router } from '@inertiajs/react'
import { Pause, Repeat2 } from 'lucide-react'
import Timeline from './remix/timeline'
import { useRemixPlayer } from './remix/use_remix_player'

const buttonClass =
  'h-auto rounded-none border-2 border-black bg-white px-3 py-2 font-black text-black hover:bg-yellow-300'
const inputClasses = {
  field: 'rounded-none border-2 border-black focus-within:ring-2 focus-within:ring-black',
}
type Remix = {
  id: string
  status: 'queued' | 'processing' | 'ready' | 'failed'
  videoId: string | null
  error: string | null
}

function csrfToken() {
  const raw = document.cookie.split('; ').find((entry) => entry.startsWith('XSRF-TOKEN='))
  return raw ? decodeURIComponent(raw.slice('XSRF-TOKEN='.length)) : ''
}

async function submitRemix(videoId: string, body: string, key: string, signal: AbortSignal) {
  const endpoint = `/api/v1/videos/${videoId}`
  const send = () =>
    fetch(`${endpoint}/remixes`, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
        'X-XSRF-TOKEN': csrfToken(),
      },
      body,
      signal,
    })

  const response = await send()
  if (response.status !== 419) return response

  const refresh = await fetch(`${endpoint}/details`, { signal, redirect: 'error' })
  return refresh.ok ? send() : refresh
}

function creationError(status: number) {
  if (status === 401 || status === 419) return 'Ta session a expiré. Reconnecte-toi pour continuer.'
  if (status === 403 || status === 404)
    return 'Cette vidéo n’est plus disponible pour créer un extrait.'
  if (status === 422) return 'Vérifie le titre et les bornes de l’extrait.'
  return 'Impossible de lancer la création. Réessaie dans un instant.'
}

export default function VideoRemixEditor({
  videoId,
  title: sourceTitle,
  player,
  opening,
  onOpenVideo,
  onClose,
}: {
  videoId: string
  title: string
  player: RefObject<HTMLVideoElement | null>
  opening: boolean
  onOpenVideo: (videoId: string) => void
  onClose: () => void
}) {
  const playback = useRemixPlayer(player, videoId)
  const { media, bounds, mediaError, previewing } = playback
  const heading = useRef<HTMLHeadingElement>(null)
  const [invalidTime, setInvalidTime] = useState(false)
  const [title, setTitle] = useState(sourceTitle.trim() || 'Sans titre')
  const [submitting, setSubmitting] = useState(false)
  const [requestError, setRequestError] = useState('')
  const [job, setJob] = useState<Remix | null>(null)
  const [pollError, setPollError] = useState(false)
  const submission = useRef<{ key: string; body: string } | null>(null)
  const submitController = useRef<AbortController | null>(null)
  const canPreview = !!media && !mediaError && !invalidTime
  const activeJob = job?.status === 'queued' || job?.status === 'processing'
  const pollingId = activeJob && !pollError ? job.id : null

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
    return () => submitController.current?.abort()
  }, [])

  useEffect(() => {
    if (job) heading.current?.scrollIntoView({ block: 'nearest' })
  }, [job?.id])

  useEffect(() => {
    if (!pollingId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let errors = 0

    async function poll() {
      try {
        const response = await fetch(`/api/v1/remixes/${pollingId}`, {
          signal: controller.signal,
          redirect: 'error',
          headers: { Accept: 'application/json' },
        })
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setPollError(true)
          return
        }
        if (!response.ok) throw new Error('Remix status unavailable')

        const update: Remix = await response.json()
        if (controller.signal.aborted) return
        errors = 0
        setJob(update)
        if (update.status === 'queued' || update.status === 'processing') {
          timer = setTimeout(poll, 1500)
        }
      } catch {
        if (controller.signal.aborted) return
        if (++errors >= 3) setPollError(true)
        else timer = setTimeout(poll, 2000)
      }
    }

    timer = setTimeout(poll, 1000)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [pollingId])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canPreview || !title.trim() || submitController.current || job) return

    playback.pause()
    const body = JSON.stringify({ ...bounds, title: title.trim() })
    if (submission.current?.body !== body) submission.current = { key: crypto.randomUUID(), body }

    const controller = new AbortController()
    submitController.current = controller
    setSubmitting(true)
    setRequestError('')
    try {
      const response = await submitRemix(videoId, body, submission.current.key, controller.signal)
      if (response.status !== 202) {
        setRequestError(creationError(response.status))
        return
      }
      const accepted: Remix = await response.json()
      if (!controller.signal.aborted) setJob(accepted)
    } catch {
      if (!controller.signal.aborted) setRequestError(creationError(0))
    } finally {
      submitController.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  function editAnother() {
    submission.current = null
    setJob(null)
    setInvalidTime(false)
    setPollError(false)
    if (job?.status === 'ready') setTitle(sourceTitle.trim() || 'Sans titre')
  }

  return (
    <form
      className="min-w-0 space-y-3 bg-[#fffdf6] text-sm text-black"
      aria-label="Créer un remix"
      onSubmit={create}
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-xl font-black uppercase tracking-tight outline-none"
        >
          Créer un remix
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="py-2 text-xs font-bold underline underline-offset-2"
        >
          Retour au lecteur
        </button>
      </div>
      {!job && (
        <fieldset disabled={submitting} className="min-w-0 space-y-3">
          {mediaError ? (
            <p role="alert">
              {mediaError}{' '}
              <button type="button" className="underline" onClick={() => player.current?.load()}>
                Recharger
              </button>
            </p>
          ) : !media ? (
            <p role="status">Chargement de la vidéo…</p>
          ) : (
            <>
              <Timeline
                src={media.src}
                duration={media.duration}
                bounds={bounds}
                onChange={playback.changeBounds}
                onSeek={playback.seek}
                position={playback.position}
                frames={playback.frames}
                segments={playback.segments}
                onInvalid={setInvalidTime}
              />
              <Button
                type="button"
                disabled={!canPreview}
                onClick={() => void playback.togglePreview()}
                className={buttonClass + ' w-full gap-2'}
              >
                {previewing ? <Pause size={16} /> : <Repeat2 size={16} />}
                {previewing ? 'Mettre en pause' : 'Prévisualiser en boucle'}
              </Button>
              {playback.playError && <p role="alert">{playback.playError}</p>}
            </>
          )}
          <div className="border-t-2 border-black pt-3">
            <Input
              label="Titre du remix"
              value={title}
              onChange={setTitle}
              maxLength={255}
              required
              classNames={inputClasses}
            />
          </div>
          <p className="text-center text-xs font-bold">Brouillon privé · Original conservé</p>
          <Button
            type="submit"
            disabled={!canPreview || !title.trim()}
            className={buttonClass + ' w-full bg-yellow-300 shadow-[3px_3px_0_black]'}
          >
            {submitting ? 'Envoi…' : 'Enregistrer le brouillon'}
          </Button>
        </fieldset>
      )}
      {activeJob && (
        <p role="status">
          {job.status === 'queued' ? 'Extrait en attente…' : 'Création de l’extrait…'}
        </p>
      )}
      {pollError && (
        <div>
          <p role="alert">Suivi de l’extrait interrompu.</p>
          <Button type="button" onClick={() => setPollError(false)} className={buttonClass}>
            Reprendre le suivi
          </Button>
        </div>
      )}
      {job?.status === 'ready' && job.videoId && (
        <>
          <p role="status">Ton remix est prêt. Il reste privé jusqu’à sa publication.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={opening}
              onClick={() => job.videoId && onOpenVideo(job.videoId)}
              className={`${buttonClass} bg-yellow-300`}
            >
              Ouvrir le brouillon
            </Button>
            <Button
              type="button"
              disabled={opening || submitting}
              onClick={() => {
                setSubmitting(true)
                router.post(
                  `/videos/${job.videoId}/publish`,
                  {},
                  {
                    onFinish: () => setSubmitting(false),
                    onError: () => setRequestError('Impossible de publier le remix. Réessaie.'),
                  }
                )
              }}
              className={buttonClass}
            >
              Publier le remix
            </Button>
            <Button type="button" onClick={editAnother} className={buttonClass}>
              Créer un autre remix
            </Button>
          </div>
        </>
      )}
      {job?.status === 'failed' && (
        <>
          <p role="alert">
            {job.error || 'La création a échoué. Tu peux modifier l’extrait et réessayer.'}
          </p>
          <Button type="button" onClick={editAnother} className={buttonClass}>
            Modifier les réglages
          </Button>
        </>
      )}
      {requestError && (
        <p role="alert" className="font-bold text-red-700">
          {requestError}
        </p>
      )}
    </form>
  )
}
