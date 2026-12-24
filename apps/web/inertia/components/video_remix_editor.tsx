import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Button } from '~/components/motion/button/base'
import { Input } from '~/components/motion/input'

import { router } from '@inertiajs/react'
import CoverPreview from './remix/cover_preview'
import { Pause, Play, Repeat2 } from 'lucide-react'
import Timeline, { timeLabel } from './remix/timeline'
import CropEditor from './remix/crop_editor'
import { originalCrop } from './remix/crop_geometry'
import { validCrop, type Crop } from '../../shared/remix_crop'
import { clamp, nextBoundary } from '../../shared/remix_timeline'
import { useRemixPlayer } from './remix/use_remix_player'
import { trackEvent } from '../utils/analytics'

const buttonClass =
  'h-auto rounded-none border-2 border-black bg-white px-3 py-2 font-black text-black hover:bg-yellow-300'
const inputClasses = {
  field: 'rounded-none border-2 border-black focus-within:ring-2 focus-within:ring-black',
}
type RenderJob = {
  id: string
  status: 'queued' | 'processing' | 'ready' | 'failed'
  videoId: string | null
  error: string | null
}

function csrfToken() {
  const raw = document.cookie.split('; ').find((entry) => entry.startsWith('XSRF-TOKEN='))
  return raw ? decodeURIComponent(raw.slice('XSRF-TOKEN='.length)) : ''
}

async function submitRender(
  videoId: string,
  operation: 'cover' | 'edits' | 'remixes',
  body: string,
  key: string,
  signal: AbortSignal
) {
  const endpoint = `/api/v1/videos/${videoId}`
  const send = () =>
    fetch(`${endpoint}/${operation}`, {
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

function creationError(status: number, editOriginal: boolean) {
  if (status === 401 || status === 419) return 'Ta session a expiré. Reconnecte-toi pour continuer.'
  if (editOriginal) {
    if (status === 409) return 'La vidéo a changé. Rouvre la fiche avant de la modifier.'
    if (status === 403 || status === 404) return 'Tu ne peux plus modifier cette vidéo.'
    if (status === 422) return 'Vérifie le passage, le cadre et la couverture.'
    return 'Impossible de lancer la modification. Réessaie dans un instant.'
  }
  if (status === 403 || status === 404)
    return 'Cette vidéo n’est plus disponible pour créer un extrait.'
  if (status === 422) return 'Vérifie le titre, le passage, le cadre et la couverture.'
  return 'Impossible de lancer la création. Réessaie dans un instant.'
}

type Action =
  | { type: 'remix'; title: string; opening: boolean; onOpenVideo: (videoId: string) => void }
  | {
      type: 'edit'
      mediaVersion: string
      coverVersion: string
      coverPicker: boolean
      thumbnailPath: string | null
      onSaved: (signal: AbortSignal, coverOnly: boolean) => Promise<void>
      onBusyChange: (busy: boolean) => void
    }

export default function VideoRemixEditor({
  videoId,
  player,
  action,
}: {
  videoId: string
  player: RefObject<HTMLVideoElement | null>
  action: Action
}) {
  const editOriginal = action.type === 'edit'
  const sourceTitle = editOriginal ? '' : action.title
  const picker = editOriginal && action.coverPicker
  const headingText = picker
    ? 'Choisir la couverture'
    : editOriginal
      ? 'Modifier la vidéo'
      : 'Créer un remix'
  const playback = useRemixPlayer(player, videoId, editOriginal, picker)
  const { media, bounds, mediaError, previewing } = playback
  const heading = useRef<HTMLHeadingElement>(null)
  const [invalidTime, setInvalidTime] = useState(false)
  const [selected, setSelected] = useState<Crop | null>(null)
  const [cover, setCover] = useState<number>()
  const crop = useMemo(() => selected ?? (media && originalCrop(media)), [selected, media])
  const coverMs = cover === undefined ? undefined : clamp(cover, bounds.startMs, bounds.endMs - 1)
  const [title, setTitle] = useState(sourceTitle.trim() || 'Sans titre')
  const [submitting, setSubmitting] = useState(false)
  const [requestError, setRequestError] = useState('')
  const [job, setJob] = useState<RenderJob | null>(null)
  const [pollError, setPollError] = useState(false)
  const submission = useRef<{ key: string; body: string } | null>(null)
  const submitController = useRef<AbortController | null>(null)
  const canPreview = !!media && !!crop && validCrop(crop) && !mediaError && !invalidTime
  const activeJob = job?.status === 'queued' || job?.status === 'processing'
  const pollingId = activeJob && !pollError ? job.id : null
  const replacing = editOriginal && job?.status === 'ready'
  const onSaved = editOriginal ? action.onSaved : undefined
  const onBusyChange = editOriginal ? action.onBusyChange : undefined
  const mediaChanged =
    media &&
    crop &&
    (bounds.startMs > 0 ||
      bounds.endMs !== media.duration ||
      crop.width !== media.width ||
      crop.height !== media.height)
  const coverOnly = editOriginal && !mediaChanged
  const canSave = coverOnly
    ? !!media && coverMs !== undefined && !invalidTime && !mediaError
    : canPreview && (editOriginal || !!title.trim())

  useEffect(() => {
    if (!editOriginal && job?.status === 'ready' && job.videoId) void trackEvent('meme_added')
  }, [editOriginal, job?.status, job?.videoId])

  useEffect(() => {
    onBusyChange?.(submitting || (!pollError && (activeJob || replacing)))
  }, [onBusyChange, submitting, pollError, activeJob, replacing])

  useEffect(() => {
    if (!replacing || !onSaved || pollError) return
    const controller = new AbortController()
    void onSaved(controller.signal, coverOnly).catch(() => {
      if (!controller.signal.aborted) setPollError(true)
    })
    return () => controller.abort()
  }, [replacing, onSaved, pollError, coverOnly])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start' })
    return () => submitController.current?.abort()
  }, [])

  useEffect(() => {
    if (job) {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: 'start' })
    }
  }, [job?.id])

  useEffect(() => {
    if (!pollingId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let errors = 0

    async function poll() {
      try {
        const resource = editOriginal ? 'video-edits' : 'remixes'
        const response = await fetch(`/api/v1/${resource}/${pollingId}`, {
          signal: controller.signal,
          redirect: 'error',
          headers: { Accept: 'application/json' },
        })
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setPollError(true)
          return
        }
        if (!response.ok) throw new Error('Render status unavailable')

        const update: RenderJob = await response.json()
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
  }, [pollingId, editOriginal])

  function selectCover(time: number) {
    const ms = playback.frames.length
      ? nextBoundary(playback.frames, time + 1, -1, bounds.endMs)
      : time
    const selectedTime = clamp(ms, bounds.startMs, bounds.endMs - 1)
    setCover(selectedTime)
    playback.seek(selectedTime)
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || submitController.current || job) return

    playback.pause()
    if (
      editOriginal &&
      !coverOnly &&
      !window.confirm('Remplacer la vidéo actuelle par ce montage ? Cette action est irréversible.')
    )
      return
    const body = JSON.stringify(
      coverOnly
        ? { coverVersion: action.coverVersion, coverMs, endMs: bounds.endMs }
        : {
            ...bounds,
            crop,
            coverMs,
            ...(editOriginal ? { mediaVersion: action.mediaVersion } : { title: title.trim() }),
          }
    )
    if (submission.current?.body !== body) submission.current = { key: crypto.randomUUID(), body }

    const controller = new AbortController()
    submitController.current = controller
    setSubmitting(true)
    setRequestError('')
    try {
      const response = await submitRender(
        videoId,
        coverOnly ? 'cover' : editOriginal ? 'edits' : 'remixes',
        body,
        submission.current.key,
        controller.signal
      )
      if (response.status !== 202) {
        setRequestError(creationError(response.status, editOriginal))
        return
      }
      const accepted: RenderJob = await response.json()
      if (!controller.signal.aborted) setJob(accepted)
    } catch {
      if (!controller.signal.aborted) setRequestError(creationError(0, editOriginal))
    } finally {
      submitController.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  function editAnother() {
    submission.current = null
    setJob(null)
    setRequestError('')
    setInvalidTime(false)
    setPollError(false)
    if (job?.status === 'ready') setTitle(sourceTitle.trim() || 'Sans titre')
  }

  return (
    <form
      className="min-w-0 space-y-3 bg-white text-sm text-black"
      aria-label={headingText}
      onSubmit={create}
    >
      <h3
        ref={heading}
        tabIndex={-1}
        className="scroll-mt-3 text-xl font-black uppercase tracking-tight outline-none"
      >
        {headingText}
      </h3>
      {!job && (
        <fieldset disabled={submitting} className="min-w-0 space-y-3">
          {mediaError ? (
            <p role="alert">
              {mediaError}{' '}
              <button type="button" className="underline" onClick={() => player.current?.load()}>
                Recharger
              </button>
            </p>
          ) : !media || !crop ? (
            <p role="status">Chargement de la vidéo…</p>
          ) : (
            <>
              {!picker && (
                <Timeline
                  editOriginal={editOriginal}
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
              )}
              <Button
                type="button"
                disabled={!picker && !canPreview}
                onClick={() => void playback.togglePreview()}
                className={buttonClass + ' w-full gap-2'}
              >
                {previewing ? (
                  <Pause size={16} />
                ) : picker ? (
                  <Play size={16} />
                ) : (
                  <Repeat2 size={16} />
                )}
                {previewing
                  ? 'Mettre en pause'
                  : picker
                    ? 'Lire la vidéo'
                    : 'Prévisualiser en boucle'}
              </Button>
              {playback.playError && <p role="alert">{playback.playError}</p>}
              {!picker && (
                <CropEditor
                  player={player}
                  crop={crop}
                  disabled={submitting}
                  previewing={previewing}
                  onChange={(next) => {
                    playback.pause()
                    setSelected(next)
                  }}
                />
              )}
              {!picker && !validCrop(crop) && (
                <p role="alert">Ce format ne convient pas à la définition de cette vidéo.</p>
              )}
              <section className="space-y-1 border-t-2 border-black pt-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label htmlFor="remix-cover" className="font-black">
                    Couverture
                  </label>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={
                      playback.position < bounds.startMs ||
                      (playback.position >= bounds.endMs && bounds.endMs !== media.duration)
                    }
                    onClick={() => {
                      playback.pause()
                      const video = player.current
                      selectCover(video ? Math.floor(video.currentTime * 1000) : playback.position)
                    }}
                  >
                    Utiliser l’image affichée
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    id="remix-cover"
                    type="range"
                    min={bounds.startMs}
                    max={bounds.endMs - 1}
                    value={coverMs ?? clamp(playback.position, bounds.startMs, bounds.endMs - 1)}
                    aria-valuetext={timeLabel(coverMs ?? playback.position)}
                    className="h-8 min-w-0 flex-1 accent-black"
                    onChange={(e) => selectCover(e.currentTarget.valueAsNumber)}
                    onKeyDown={(e) => {
                      if (
                        !playback.frames.length ||
                        !['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown'].includes(e.key)
                      )
                        return
                      e.preventDefault()
                      const direction = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
                      const next = nextBoundary(
                        playback.frames,
                        coverMs ?? playback.position,
                        direction,
                        bounds.endMs
                      )
                      selectCover(clamp(next, bounds.startMs, bounds.endMs - 1))
                    }}
                  />
                  <span className="text-xs font-bold tabular-nums">
                    {timeLabel(coverMs ?? playback.position)}
                  </span>
                </div>
                {coverMs !== undefined ? (
                  <CoverPreview
                    src={media.src}
                    crop={crop}
                    time={coverMs}
                    onReset={() => setCover(undefined)}
                  />
                ) : editOriginal && action.thumbnailPath ? (
                  <div className="flex items-center gap-3 text-xs font-bold">
                    <img
                      alt=""
                      className="h-16 w-24 bg-black object-contain"
                      src={action.thumbnailPath}
                    />
                    Couverture actuelle
                  </div>
                ) : (
                  <p className="text-xs">Couverture automatique</p>
                )}
              </section>
            </>
          )}
          {editOriginal ? (
            <p className="border-t-2 border-black pt-3 text-xs">
              {coverOnly
                ? 'Seule la couverture change. La vidéo reste intacte.'
                : 'Tu remplaces la vidéo sur cette fiche. Son lien et ses remix restent inchangés.'}
            </p>
          ) : (
            <>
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
            </>
          )}
          <Button
            type="submit"
            disabled={!canSave}
            className={buttonClass + ' w-full bg-yellow-300 shadow-[3px_3px_0_black]'}
          >
            {submitting
              ? 'Envoi…'
              : coverOnly
                ? 'Enregistrer la couverture'
                : editOriginal
                  ? 'Remplacer la vidéo'
                  : 'Enregistrer le brouillon'}
          </Button>
        </fieldset>
      )}
      {(activeJob || replacing) && !pollError && (
        <p role="status">
          {coverOnly
            ? 'Enregistrement de la couverture…'
            : editOriginal
              ? 'Mise à jour de la vidéo…'
              : job?.status === 'queued'
                ? 'Extrait en attente…'
                : 'Création de l’extrait…'}
        </p>
      )}
      {pollError && (
        <div>
          <p role="alert">
            {coverOnly
              ? replacing
                ? 'Couverture enregistrée. Impossible de recharger la fiche.'
                : 'Suivi de la couverture interrompu.'
              : replacing
                ? 'Vidéo modifiée. Impossible de recharger la fiche.'
                : 'Suivi du montage interrompu.'}
          </p>
          <Button type="button" onClick={() => setPollError(false)} className={buttonClass}>
            {replacing ? 'Recharger la fiche' : 'Reprendre le suivi'}
          </Button>
        </div>
      )}
      {!editOriginal && job?.status === 'ready' && job.videoId && (
        <>
          <p role="status">Ton remix est prêt. Il reste privé jusqu’à sa publication.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={action.opening}
              onClick={() => job.videoId && action.onOpenVideo(job.videoId)}
              className={`${buttonClass} bg-yellow-300`}
            >
              Ouvrir le brouillon
            </Button>
            <Button
              type="button"
              disabled={action.opening || submitting}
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
            {job.error ||
              (editOriginal
                ? 'La vidéo n’a pas été modifiée. Vérifie les réglages et réessaie.'
                : 'La création a échoué. Tu peux modifier l’extrait et réessayer.')}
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
