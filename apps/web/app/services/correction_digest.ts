import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'

const zone = 'America/Guadeloupe'
const minute = 60_000
const interval = minute
// Shorter than Brevo's idempotency window. After an ambiguous outcome a
// worker must never replay a possibly accepted message outside that window.
const replayWindow = 10 * minute

export async function recordCorrectionForDigest(
  trx: TransactionClientContract,
  correction: { ownerId: string | null; actorId: string; revisionId: string }
) {
  const { ownerId, actorId, revisionId } = correction
  if (!ownerId || ownerId === actorId) return
  const preference = await trx.from('user_settings').where('user_id', ownerId).first()
  if (preference?.email_notifications === false) return
  // A transaction can cross local midnight. An already claimed day has a
  // fixed email, so a late correction belongs in the next open recap.
  await trx.rawQuery(
    `with revision as (
       select (corrected_at at time zone ?)::date as day from video_transcriptions t
       where t.id = ? and corrected_by_user_id = ?
       and not exists(select 1 from correction_digest_entries e where e.revision_id = t.id)
     ), original as (
       insert into correction_digests(id,user_id,digest_day)
       select ?, ?, day from revision
       on conflict (user_id,digest_day) do update set user_id=excluded.user_id
       where correction_digests.status='pending' and correction_digests.first_attempt_at is null
       returning id
     ), late as (
       insert into correction_digests(id,user_id,digest_day)
       select ?, ?, greatest(day+1, (clock_timestamp() at time zone ?)::date) from revision
       where not exists(select 1 from original)
       on conflict (user_id,digest_day) do update set user_id=excluded.user_id
       returning id
     )
     insert into correction_digest_entries(revision_id,digest_id)
     select ?, id from (select id from original union all select id from late) bucket
     on conflict (revision_id) do nothing`,
    [zone, revisionId, actorId, randomUUID(), ownerId, randomUUID(), ownerId, zone, revisionId]
  )
}

export type CorrectionDigestMessage = {
  id: string
  recipient: string
  day: string
  videos: { id: string; title: string; corrections: number }[]
}

class MailRejected extends Error {
  constructor(
    message: string,
    readonly permanent = false
  ) {
    super(message)
  }
}

export async function sendCorrectionDigest(message: CorrectionDigestMessage, fetcher = fetch) {
  const key = env.get('BREVO_API_KEY')
  const sender = env.get('BREVO_RESET_SENDER_EMAIL')
  if (!key || !sender) throw new MailRejected('Brevo sender is not configured')
  const origin = env.get('PASSWORD_RESET_ORIGIN')
  const date = DateTime.fromISO(message.day, { zone, locale: 'fr' }).toLocaleString(
    DateTime.DATE_FULL
  )
  const total = message.videos.reduce((sum, video) => sum + video.corrections, 0)
  const plural = total > 1
  const lines = message.videos.map(({ id, title, corrections }) => {
    const link = origin ? ' — ' + new URL('/m/' + id, origin).href : ''
    return (
      (title || 'Sans titre') +
      ' · ' +
      corrections +
      (corrections > 1 ? ' corrections' : ' correction') +
      link
    )
  })
  const result = await fetcher('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { 'api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'MemeBank', email: sender },
      to: [{ email: message.recipient }],
      headers: { idempotencyKey: message.id },
      subject: 'MemeBank · Corrections du ' + date,
      textContent: [
        total +
          (plural
            ? ' corrections de transcription ont été appliquées'
            : ' correction de transcription a été appliquée') +
          ' à tes vidéos le ' +
          date +
          '.',
        ...lines,
      ].join('\n\n'),
      tags: ['memebank-correction-digest'],
    }),
  })
  if (result.ok) return
  if (result.status === 400) {
    const error = (await result.json().catch(() => null)) as {
      code?: string
      message?: string
    } | null
    if (error?.code === 'duplicate_parameter' && /idempoten/i.test(error.message ?? '')) return
  }
  if (result.status >= 400 && result.status < 500 && result.status !== 408) {
    throw new MailRejected(
      'Brevo refused digest with status ' + result.status,
      [400, 404, 405, 422].includes(result.status)
    )
  }
  throw new Error('Brevo delivery is unconfirmed (HTTP ' + result.status + ')')
}

interface DrainOptions {
  userId?: string
  now?: Date
  send?: (message: CorrectionDigestMessage) => Promise<void>
}

export async function drainCorrectionDigests({
  userId,
  now,
  send = sendCorrectionDigest,
}: DrainOptions = {}) {
  const clock = () => now ?? new Date()
  const cutoff = DateTime.fromJSDate(clock(), { zone }).toISODate()!
  const query = db
    .from('correction_digests')
    .select('id')
    .where('status', 'pending')
    .where('digest_day', '<', cutoff)
    .where((q) => q.whereNull('next_attempt_at').orWhere('next_attempt_at', '<=', clock()))
  if (userId) query.where('user_id', userId)
  const candidates = await query
    .orderByRaw('next_attempt_at asc nulls first')
    .orderBy('digest_day')
    .orderBy('id')
    .limit(50)
  for (const { id } of candidates) {
    // Persist an attempt before making the network call. A process killed just
    // after delivery will recover using the same provider idempotency key.
    const claim = await db.transaction(async (trx) => {
      const row = await trx
        .from('correction_digests')
        .where({ id, status: 'pending' })
        .forUpdate()
        .skipLocked()
        .first()
      const at = clock().getTime()
      if (!row || (row.next_attempt_at && +new Date(row.next_attempt_at) > at)) return null
      if (row.first_attempt_at && at - +new Date(row.first_attempt_at) >= replayWindow) {
        await trx.from('correction_digests').where('id', id).update({ status: 'unconfirmed' })
        logger.error({ digestId: id }, 'Correction digest requires delivery reconciliation')
        return null
      }
      await trx
        .from('correction_digests')
        .where('id', id)
        .update({
          first_attempt_at: row.first_attempt_at ?? new Date(at),
          next_attempt_at: new Date(at + interval),
        })
      return { fresh: !row.first_attempt_at, userId: row.user_id, lease: at + interval }
    })
    if (!claim) continue

    await db.transaction(async (trx) => {
      // The settings controller locks this same account before changing preferences.
      const account = await trx
        .from('users')
        .where('id', claim.userId)
        .forShare()
        .select('email')
        .first()
      const row = await trx
        .from('correction_digests')
        .where({ id, status: 'pending' })
        .forUpdate()
        .select('user_id', 'next_attempt_at')
        .select(trx.raw("to_char(digest_day,'YYYY-MM-DD') as day"))
        .first()
      if (!row || +new Date(row.next_attempt_at) !== claim.lease) return
      const receipt = trx.from('correction_digests').where('id', id)
      const settings = await trx.from('user_settings').where('user_id', row.user_id).first()
      const videos = await trx
        .from('correction_digest_entries as e')
        .join('video_transcriptions as t', 't.id', 'e.revision_id')
        .join('videos as v', 'v.id', 't.video_id')
        .where('e.digest_id', id)
        .where('v.user_id', row.user_id)
        .groupBy('v.id', 'v.title')
        .orderBy('v.id')
        .select('v.id', 'v.title')
        .select(trx.raw('count(*)::int as corrections'))
      if (!account || settings?.email_notifications === false || !videos.length) {
        await receipt.update({ status: 'skipped' })
        return
      }
      try {
        await send({ id, recipient: account.email, day: row.day, videos })
      } catch (error) {
        // A definite refusal on the very first attempt cannot have delivered.
        // Retry later without consuming the window for ambiguous attempts.
        if (error instanceof MailRejected && error.permanent) {
          await receipt.update({
            status: claim.fresh ? 'failed' : 'unconfirmed',
            next_attempt_at: null,
          })
          logger.error({ digestId: id }, 'Brevo refused correction digest')
          return
        }
        if (error instanceof MailRejected && claim.fresh) {
          await receipt.update({
            first_attempt_at: null,
            next_attempt_at: new Date(clock().getTime() + 15 * minute),
          })
        }
        logger.warn({ digestId: id }, 'Correction digest awaiting another delivery attempt')
        return
      }
      await receipt.update({ status: 'sent', sent_at: clock(), next_attempt_at: null })
    })
  }
}

export function startCorrectionDigestWorker() {
  let running: Promise<void> | undefined
  function tick() {
    if (running) return
    running = drainCorrectionDigests()
      .catch(() => {
        logger.error('Failed to process daily correction digests')
      })
      .finally(() => {
        running = undefined
      })
  }
  const timer = setInterval(tick, interval)
  tick()
  return {
    async close() {
      clearInterval(timer)
      await running
    },
  }
}
