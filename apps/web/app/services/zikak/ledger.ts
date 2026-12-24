import { createHash, createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type User from '#models/user'
import type Video from '#models/video'
import type Comment from '#models/comment'
import { trackZikakEarned } from '#services/umami'
import { videoAssetStream } from '#services/video_storage'
import { commentReason, rewards } from './rules.js'

type Tx = TransactionClientContract
type Member = Pick<User, 'id' | 'email' | 'isAdmin'>
type Media = { fingerprint: string; edited?: string; eligible: boolean }
export type Reason = Exclude<keyof typeof rewards, 'correction_accepted'>
export type Summary = {
  entries: number
  zikak: number
  byReason: Partial<Record<Reason, number>>
  unavailable: number
}

export function eligible(user: Member) {
  return !user.isAdmin && user.email.trim().toLowerCase() !== 'seed@memebank.invalid'
}

// This local pseudonym survives deletion/recreation. Only the opaque user UUID
// and a random movement reference are sent to ZIKAK.
async function memberKey(trx: Tx, user: Member) {
  const { installation_key: key } = await trx.from('zikak_settings').firstOrFail()
  return createHmac('sha256', key).update(user.email.trim().toLowerCase()).digest('hex')
}

async function award(
  trx: Tx,
  user: Member,
  contribution: string,
  reason: Reason,
  occurredAt: Date,
  summary?: Summary,
  sourceId?: string
) {
  if (!eligible(user)) return
  const amount = rewards[reason]
  const { rows } = await trx.rawQuery(
    `INSERT INTO zikak_ledger (user_id, contribution, amount, reason, occurred_at, source_id)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING reference`,
    [user.id, contribution, amount, reason, occurredAt, sourceId ?? trx.knexRawQuery('null')]
  )
  if (!rows.length) return
  if (summary) {
    summary.entries++
    summary.zikak += amount
    summary.byReason[reason] = (summary.byReason[reason] ?? 0) + 1
  } else {
    trx.after('commit', () => trackZikakEarned(amount, reason))
  }
}

export async function activateAccount(trx: Tx, user: User, summary?: Summary) {
  if (!eligible(user)) return
  await award(
    trx,
    user,
    'account:' + (await memberKey(trx, user)),
    'account_activated',
    user.createdAt.toJSDate(),
    summary
  )
}

async function digest(stream: AsyncIterable<Uint8Array | string>) {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

export function fingerprintFile(path: string) {
  return digest(createReadStream(path))
}

// Freeze the original bytes independently of title, object path or future edits.
export async function rememberMedia(trx: Tx, video: Video, fingerprint: string, canEarn: boolean) {
  await trx.rawQuery(
    'INSERT INTO zikak_media (video_id, fingerprint, eligible) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    [video.id, fingerprint, canEarn]
  )
}

// Historical uploads predate fingerprinting. Never award an unknown file as unique.
export async function legacyFingerprint(video: Video) {
  try {
    return await digest(await videoAssetStream(video.filePath, video.skipAutoTranscription))
  } catch {
    return null
  }
}

async function mediaFor(trx: Tx, video: Video, fingerprint?: string | null): Promise<Media | null> {
  const known = await trx.from('zikak_media').where('video_id', video.id).first()
  if (known) return known
  const hash = fingerprint === undefined ? await legacyFingerprint(video) : fingerprint
  if (!hash) return null
  const imported = await trx.from('agent_video_imports').where('video_id', video.id).first()
  const remix =
    video.skipAutoTranscription &&
    (await trx.from('video_remixes').where({ video_id: video.id, status: 'ready' }).first())
  const canEarn = !imported && (!video.skipAutoTranscription || !!remix)
  await rememberMedia(trx, video, hash, canEarn)
  return { fingerprint: hash, eligible: canEarn }
}

async function claim(trx: Tx, videoId: string, fingerprint: string, original: string) {
  await trx.rawQuery(
    `INSERT INTO zikak_publications (fingerprint, video_id, original) VALUES (?, ?, ?)
     ON CONFLICT DO NOTHING`,
    [fingerprint, videoId, original]
  )
  return trx.from('zikak_publications').where({ fingerprint }).firstOrFail()
}

export async function recordPublication(
  trx: Tx,
  video: Video,
  summary?: Summary,
  fingerprint?: string | null
) {
  if (!video.isPublished) return
  const media = await mediaFor(trx, video, fingerprint)
  if (!media) {
    if (summary) summary.unavailable++
    return
  }
  // Also reserve published admin and agent files, so reuploading one earns nothing.
  const owner = await claim(trx, video.id, media.fingerprint, media.fingerprint)
  if (media.edited) {
    const edit = await claim(trx, video.id, media.edited, owner.original)
    if (edit.video_id !== video.id) return
  }
  if (owner.video_id !== video.id || !media.eligible || !video.userId) return
  const user = await trx
    .from('users')
    .select('id', 'email', 'is_admin as isAdmin')
    .where('id', video.userId)
    .first()
  if (!user || !eligible(user)) return
  await award(
    trx,
    user,
    'meme:' + media.fingerprint,
    'meme_published',
    summary ? video.createdAt.toJSDate() : new Date(),
    summary
  )
}

export async function rememberEdit(trx: Tx, video: Video, before: string, after: string) {
  const media = await mediaFor(trx, video, before)
  if (!media) return
  if (video.isPublished) {
    const source = await claim(trx, video.id, media.fingerprint, media.fingerprint)
    await claim(trx, video.id, after, source.original)
  } else {
    await trx.from('zikak_media').where('video_id', video.id).update({ edited: after })
  }
}

// Called under the content lock. A copy can have the same fingerprint as a paid
// publication, so only the original publication's video ID can reverse it.
export async function reverseModeratedGain(
  trx: Tx,
  actor: Pick<User, 'id' | 'isAdmin'>,
  kind: 'meme' | 'comment',
  id: string
) {
  if (actor.isAdmin !== true) return
  const source =
    kind === 'meme'
      ? `gain.reason = 'meme_published' AND gain.contribution = (
           SELECT 'meme:' || media.fingerprint FROM zikak_media media
           JOIN zikak_publications publication USING (video_id, fingerprint)
           WHERE media.video_id = ?
         )`
      : `gain.reason IN ('comment_text', 'comment_emoji') AND gain.source_id = ?`
  await trx.rawQuery(
    `INSERT INTO zikak_ledger (user_id, contribution, reverses, reason, amount, occurred_at)
     SELECT gain.user_id, 'removal:' || gain.reference, gain.reference, ?, -gain.amount, now()
     FROM zikak_ledger gain
     WHERE gain.user_id <> ? AND ${source}
     ON CONFLICT (reverses) DO NOTHING`,
    [kind + '_removed', actor.id, id]
  )
}

export async function recordComment(
  trx: Tx,
  video: Video,
  user: Member,
  comment: Comment,
  summary?: Summary
) {
  if (!eligible(user) || comment.isHidden || !comment.content.trim()) return
  // The caller holds the video lock. A hidden/deleted historical first comment
  // still occupies its slot even before the operator runs the backfill.
  const first = await trx
    .from('comments')
    .where({ video_id: video.id, user_id: user.id })
    .orderBy('created_at')
    .orderBy('id')
    .firstOrFail()
  if (first.id !== comment.id) return
  const media = await mediaFor(trx, video)
  const publication =
    media && (await trx.from('zikak_publications').where('fingerprint', media.fingerprint).first())
  const key = publication?.original ?? media?.fingerprint ?? video.id
  await award(
    trx,
    user,
    `comment:${await memberKey(trx, user)}:${key}`,
    commentReason(comment.content),
    comment.createdAt.toJSDate(),
    summary,
    comment.id
  )
}
