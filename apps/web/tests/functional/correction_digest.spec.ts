import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import User from '#models/user'
import Video from '#models/video'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import UserSetting from '#models/user_setting'
import {
  drainCorrectionDigests,
  recordCorrectionForDigest,
  sendCorrectionDigest,
  type CorrectionDigestMessage,
} from '#services/correction_digest'
import env from '#start/env'

test.group('Daily correction digest — PostgreSQL', (group) => {
  if (process.env.MEMEBANK_DIGEST_TESTS !== '1') {
    test('requires a disposable PostgreSQL database').skip()
    return
  }

  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_DATABASE !== 'memebank_digest_fixture' ||
      (await db.connection().schema.hasTable('users'))
    )
      throw new Error('Use a fresh disposable PostgreSQL database')
    const migrations = new MigrationRunner(db, app, { direction: 'up' })
    await migrations.run()
    if (migrations.error) throw migrations.error
  })

  async function fixture(title: string) {
    const [owner, editor] = await Promise.all(
      ['owner', 'editor'].map((role) =>
        User.create({
          email: role + '-' + randomUUID() + '@example.invalid',
          password: randomUUID(),
        })
      )
    )
    const video = await Video.create({
      title,
      userId: owner.id,
      filePath: 'fixture.webm',
      uploadDate: DateTime.now(),
    })
    let revision = 0
    async function correction(iso: string, actor = editor) {
      const correctedAt = DateTime.fromISO(iso)
      return db.transaction(async (trx) => {
        const row = await VideoTranscription.create(
          {
            videoId: video.id,
            correctedByUserId: actor.id,
            correctedAt,
            generatedAt: correctedAt,
            revisionNumber: ++revision,
            isCurrent: false,
            language: 'fr',
            status: TranscriptionStatus.COMMUNITY_CORRECTED,
            transcriptionText: 'Texte corrigé',
          },
          { client: trx }
        )
        const event = { revisionId: row.id, actorId: actor.id, ownerId: owner.id }
        await recordCorrectionForDigest(trx, event)
        return event
      })
    }
    return { owner, editor, video, correction }
  }

  test('groups by local calendar day, deduplicates replays and sends once across workers', async ({
    assert,
  }) => {
    const { owner, video, correction } = await fixture('Première vidéo')
    const userId = owner.id
    const emails: CorrectionDigestMessage[] = []
    const send = async (message: CorrectionDigestMessage) => {
      emails.push(message)
    }
    const a = await correction('2026-12-01T21:00:00-04:00')
    await db.transaction((trx) => recordCorrectionForDigest(trx, a))
    await correction('2026-12-02T03:59:59Z')
    await correction('2026-12-02T04:00:01Z')
    const at = (stamp: string) => ({ userId, send, now: new Date(stamp) })
    await drainCorrectionDigests(at('2026-12-02T03:59:59Z'))
    assert.lengthOf(emails, 0)
    await Promise.all([
      drainCorrectionDigests(at('2026-12-02T04:01:00Z')),
      drainCorrectionDigests(at('2026-12-02T04:01:00Z')),
    ])
    assert.lengthOf(emails, 1)
    assert.deepEqual(emails[0].videos, [{ id: video.id, title: video.title, corrections: 2 }])
    assert.equal(emails[0].day, '2026-12-01')
    await drainCorrectionDigests(at('2026-12-03T04:00:00Z'))
    await drainCorrectionDigests(at('2026-12-03T04:00:00Z'))
    assert.lengthOf(emails, 2)
    assert.equal(emails[1].videos[0].corrections, 1)
    assert.equal(emails[1].recipient, owner.email)
  })

  test('keeps late corrections for the next open digest without resending the closed day', async ({
    assert,
  }) => {
    const { owner, correction } = await fixture('Fin de journée')
    const day = DateTime.now().setZone('America/Guadeloupe').startOf('day')
    const first = await correction(day.plus({ hours: 23, minutes: 55 }).toISO()!)
    const messages: CorrectionDigestMessage[] = []
    const send = async (m: CorrectionDigestMessage) => {
      messages.push(m)
    }
    await drainCorrectionDigests({
      userId: owner.id,
      now: day.plus({ days: 1, hours: 1 }).toJSDate(),
      send,
    })
    await correction(day.plus({ hours: 23, minutes: 59 }).toISO()!)
    await db.transaction((trx) => recordCorrectionForDigest(trx, first))
    await drainCorrectionDigests({
      userId: owner.id,
      now: day.plus({ days: 2, hours: 1 }).toJSDate(),
      send,
    })
    assert.deepEqual(
      messages.map((m) => m.videos[0].corrections),
      [1, 1]
    )
    assert.notEqual(messages[0].id, messages[1].id)
  })

  test('checks preferences at recording and delivery and excludes the author’s own correction', async ({
    assert,
  }) => {
    const { owner, correction } = await fixture('Sans e-mail')
    const settings = await UserSetting.create({ userId: owner.id, emailNotifications: false })
    await correction('2026-12-01T16:00:00Z')
    await settings.merge({ emailNotifications: true }).save()
    await correction('2026-12-01T16:05:00Z', owner)
    assert.isNull(await db.from('correction_digests').where('user_id', owner.id).first())
    await correction('2026-12-01T16:10:00Z')
    await settings.merge({ emailNotifications: false }).save()
    let sent = 0
    await drainCorrectionDigests({
      userId: owner.id,
      now: new Date('2026-12-03T04:00:00Z'),
      send: async () => {
        sent++
      },
    })
    assert.equal(sent, 0)
    const receipt = await db.from('correction_digests').where('user_id', owner.id).firstOrFail()
    assert.equal(receipt.status, 'skipped')
  })

  test('retries ambiguous sends with the same provider key, and stops after the safe window', async ({
    assert,
  }) => {
    const { owner, correction } = await fixture('Reprise')
    await correction('2026-12-01T09:00:00Z')
    const attempts: string[] = []
    const send = async (m: CorrectionDigestMessage) => {
      attempts.push(m.id)
      throw new Error('delivery unknown')
    }
    const tick = async (stamp: string) =>
      drainCorrectionDigests({ userId: owner.id, send, now: new Date(stamp) })
    await tick('2026-12-02T04:00:00Z')
    await tick('2026-12-02T04:00:10Z')
    await tick('2026-12-02T04:02:00Z')
    await tick('2026-12-02T05:00:00Z')
    assert.lengthOf(attempts, 2)
    assert.equal(attempts[0], attempts[1])
    const receipt = await db.from('correction_digests').where('user_id', owner.id).firstOrFail()
    assert.equal(receipt.status, 'unconfirmed')
  })

  test('sends grouped titles, counts, member links and the stable idempotency key to Brevo', async ({
    assert,
  }) => {
    env.set('BREVO_API_KEY', randomUUID())
    env.set('BREVO_RESET_SENDER_EMAIL', 'sender@example.invalid')
    env.set('PASSWORD_RESET_ORIGIN', 'https://dev.example.invalid')
    const id = randomUUID()
    const videoId = randomUUID()
    let calls = 0
    await sendCorrectionDigest(
      {
        id,
        day: '2026-12-01',
        recipient: 'owner@example.invalid',
        videos: [{ id: videoId, title: 'Mon mème', corrections: 2 }],
      },
      async (url, init) => {
        calls++
        assert.equal(url, 'https://api.brevo.com/v3/smtp/email')
        const body = JSON.parse(String(init?.body))
        assert.deepEqual(body.to, [{ email: 'owner@example.invalid' }])
        assert.equal(body.headers.idempotencyKey, id)
        assert.include(body.textContent, 'Mon mème · 2 corrections')
        assert.include(body.textContent, 'https://dev.example.invalid/m/' + videoId)
        return Response.json({ messageId: randomUUID() }, { status: 201 })
      }
    )
    assert.equal(calls, 1)
  })
})
