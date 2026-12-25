import { useEffect, useState } from 'react'
import { Button } from '~/components/motion/button/base'
import { trackEvent } from '../utils/analytics'

type VideoComment = {
  id: string
  content: string
  author: string
  isMine: boolean
  canDelete: boolean
}
type CommentPage = { comments: VideoComment[]; page: number; lastPage: number; canPost: boolean }

const action =
  'h-auto rounded-none border-2 border-black bg-white px-3 py-1 text-sm font-bold text-black hover:bg-yellow-300'
const field = 'block w-full border-2 border-black bg-white p-2'

export default function VideoComments({ videoId }: { videoId: string }) {
  const base = '/api/v1/videos/' + videoId + '/comments'
  const [page, setPage] = useState(1)
  const [data, setData] = useState<CommentPage | null>(null)
  const [revision, setRevision] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    setLoadError(false)
    setData(null)
    async function load() {
      const res = await fetch(base + '?page=' + page, {
        headers: { Accept: 'application/json' },
        signal: abort.signal,
      })
      if (!res.ok) throw new Error()
      const result: CommentPage = await res.json()
      if (abort.signal.aborted) return
      if (page > 1 && !result.comments.length) setPage(Math.max(1, result.lastPage))
      else setData(result)
    }
    load().catch(() => {
      if (!abort.signal.aborted) setLoadError(true)
    })
    return () => abort.abort()
  }, [base, page, revision])

  async function save(method: 'POST' | 'PATCH' | 'DELETE', id?: string) {
    if (saving) return
    const content = (id ? editText : draft).trim()
    if (method !== 'DELETE' && !content) return
    setSaving(true)
    setError('')
    try {
      const cookie = document.cookie.split('; ').find((entry) => entry.startsWith('XSRF-TOKEN='))
      const res = await fetch(id ? base + '/' + id : base, {
        method,
        redirect: 'error',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': decodeURIComponent(cookie?.slice('XSRF-TOKEN='.length) ?? ''),
        },
        body: method === 'DELETE' ? undefined : JSON.stringify({ content }),
      })
      if (!res.ok) throw new Error()
      if (method === 'POST') {
        void trackEvent('meme_commented')
        setDraft('')
        setPage(1)
      }
      setEditing(null)
      setRevision((value) => value + 1)
    } catch {
      setError('Impossible d’enregistrer cette modification. Réessaie.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-label="Commentaires" className="space-y-3 border-4 border-black bg-white p-4">
      <h3 className="font-black uppercase">Commentaires</h3>
      {error && <p role="alert">{error}</p>}
      {loadError ? (
        <Button className={action} onClick={() => setRevision((v) => v + 1)}>
          Recharger les commentaires
        </Button>
      ) : !data ? (
        <p role="status">Chargement…</p>
      ) : (
        <>
          {data.canPost && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault()
                void save('POST')
              }}
            >
              <label htmlFor="new-video-comment">Ton commentaire</label>
              <textarea
                id="new-video-comment"
                className={field}
                required
                maxLength={2000}
                value={draft}
                disabled={saving}
                onChange={(e) => setDraft(e.target.value)}
              />
              <Button type="submit" disabled={saving || !draft.trim()} className={action}>
                Commenter
              </Button>
            </form>
          )}
          {!data.comments.length && <p>Aucun commentaire.</p>}
          <ul className="divide-y-2 divide-black">
            {data.comments.map((comment) => (
              <li key={comment.id} className="space-y-2 py-3">
                <span className="font-bold">{comment.author}</span>
                {comment.isMine && editing === comment.id ? (
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void save('PATCH', comment.id)
                    }}
                  >
                    <label htmlFor="edit-video-comment">Modifier ton commentaire</label>
                    <textarea
                      id="edit-video-comment"
                      className={field}
                      maxLength={2000}
                      required
                      value={editText}
                      disabled={saving}
                      onChange={(e) => setEditText(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        className={action}
                        disabled={saving || !editText.trim()}
                      >
                        Enregistrer
                      </Button>
                      <Button
                        type="button"
                        className={action}
                        disabled={saving}
                        onClick={() => setEditing(null)}
                      >
                        Annuler
                      </Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className="whitespace-pre-wrap break-words">{comment.content}</p>
                    {(comment.isMine || comment.canDelete) && (
                      <div className="flex flex-wrap gap-2">
                        {comment.isMine && (
                          <Button
                            className={action}
                            disabled={saving}
                            onClick={() => {
                              setEditing(comment.id)
                              setEditText(comment.content)
                            }}
                          >
                            Modifier le commentaire
                          </Button>
                        )}
                        {comment.canDelete && (
                          <Button
                            className={action}
                            disabled={saving}
                            onClick={() => {
                              const message = comment.isMine
                                ? 'Supprimer ton commentaire ?'
                                : 'Retirer ce commentaire ? Son auteur perdra les ZIKAK associés, le cas échéant.'
                              if (window.confirm(message)) void save('DELETE', comment.id)
                            }}
                          >
                            {comment.isMine ? 'Supprimer le commentaire' : 'Retirer le commentaire'}
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
          {data.lastPage > 1 && (
            <div className="flex flex-wrap gap-2">
              <Button
                className={action}
                disabled={saving || page === 1}
                onClick={() => {
                  setEditing(null)
                  setPage((p) => p - 1)
                }}
              >
                Plus récents
              </Button>
              <Button
                className={action}
                disabled={saving || page >= data.lastPage}
                onClick={() => {
                  setEditing(null)
                  setPage((p) => p + 1)
                }}
              >
                Plus anciens
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
