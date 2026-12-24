import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import User from '#models/user'
import Video from '#models/video'
import Comment from '#models/comment'
import {
  activateAccount,
  recordComment,
  recordPublication,
  rememberEdit,
  rememberMedia,
} from '#services/zikak/ledger'
import { backfill } from '#services/zikak/backfill'
import { syncPass } from '#services/zikak/worker'
import { leaderboard, totalZikak } from '#services/zikak/totals'
import type { deliver } from '#services/zikak/client'

test.group('ZIKAK — PostgreSQL', (group) => {
  if (process.env.MEMEBANK_ZIKAK_TESTS !== '1') {
    test('requires an empty, disposable PostgreSQL fixture').skip()
    return
  }
  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_DATABASE !== 'memebank_zikak_fixture' ||
      (await db.connection().schema.hasTable('users'))
    )
      throw new Error('Disposable fixture required')
    await mkdir(app.tmpPath(), { recursive: true })
    const path = await mkdtemp(app.tmpPath('zikak-'))
    const config = db.getRawConnection('postgres')!.config
    const saved = config.migrations
    try {
      for (const name of [
        '1749780238747_create_users_table',
        '1749784541346_create_create_videos_table',
        '1749784743543_create_create_comments_table',
        '1769927084000_add_total_points_to_users',
        '1795800000000_create_agent_video_imports',
        '1795900000000_create_video_remixes',
        '1797000000489_add_user_admin',
        '1797000000493_create_zikak_ledger',
      ])
        await copyFile(app.migrationsPath(name + '.ts'), join(path, name + '.ts'))
      config.migrations = { ...saved, paths: [path] }
      const runner = new MigrationRunner(db, app, { direction: 'up' })
      await runner.run()
      if (runner.error) throw runner.error
    } finally {
      config.migrations = saved
      await rm(path, { recursive: true, force: true })
    }
  })
  group.each.setup(async () => {
    await db.rawQuery('TRUNCATE users, zikak_ledger, zikak_media, zikak_publications CASCADE')
  })

  const member = (isAdmin = false, email = randomUUID() + '@example.test') =>
    User.create({ email, isAdmin, password: randomUUID(), totalPoints: 37 })
  async function video(user: User, hash: string, imported = false, published = true) {
    return db.transaction(async (trx) => {
      const row = await Video.create(
        {
          userId: user.id,
          title: randomUUID(),
          filePath: randomUUID(),
          uploadDate: DateTime.now(),
          isPublished: published,
        },
        { client: trx }
      )
      await rememberMedia(trx, row, hash, !imported && !user.isAdmin)
      return row
    })
  }
  test('simulates and replays without changing old totals or rewarding imports, duplicates, drafts and admins', async ({
    assert,
  }) => {
    const author = await member()
    const admin = await member(true)
    const source = await video(author, 'original')
    await video(author, 'original')
    await video(author, 'draft', false, false)
    await video(admin, 'admin')
    await video(author, 'agent', true)
    await Comment.create({ videoId: source.id, userId: author.id, content: '👏' })
    await Comment.create({ videoId: source.id, userId: admin.id, content: 'Bonjour' })
    const plan = await backfill()
    assert.equal(plan.entries, 3)
    assert.equal(plan.zikak, 11)
    assert.equal(await totalZikak(author.id), 0)
    const applied = await backfill(true)
    assert.equal(applied.zikak, 11)
    const replay = await backfill(true)
    assert.equal(replay.entries, 0)
    assert.equal(await totalZikak(admin.id), 0)
    await author.refresh()
    assert.equal(author.totalPoints, 37)
    const leader = await leaderboard().firstOrFail()
    assert.equal(leader.zikak, 11)
  })
  test('content, comments and accounts keep their claim after edits, deletion, recreation and racing retries', async ({
    assert,
  }) => {
    const user = await member()
    const source = await video(user, 'a')
    await Promise.all(
      [1, 2].map(() =>
        db.transaction(async (trx) => {
          await activateAccount(trx, user)
          await recordPublication(trx, source)
        })
      )
    )
    await db.transaction(async (trx) => {
      const first = await Comment.create(
        { videoId: source.id, userId: user.id, content: '😂' },
        { client: trx }
      )
      await recordComment(trx, source, user, first)
      await first.merge({ content: 'modifié' }).save()
      await recordComment(trx, source, user, first)
      await first.merge({ content: '', isHidden: true }).save()
      const next = await Comment.create(
        { videoId: source.id, userId: user.id, content: 'du texte' },
        { client: trx }
      )
      await recordComment(trx, source, user, next)
      await rememberEdit(trx, source, 'a', 'b')
    })
    assert.equal(await totalZikak(user.id), 11)
    await source.delete()
    await user.delete()
    const again = await member(false, user.email)
    const copy = await video(again, 'b')
    await video(again, 'a')
    await Comment.create({ videoId: copy.id, userId: again.id, content: 'Bis' })
    const replay = await backfill(true)
    assert.equal(replay.entries, 0)
    assert.equal(await totalZikak(again.id), 0)
  })
  test('a rollback cancels the entry and more than ten same-day publications are eligible', async ({
    assert,
  }) => {
    const author = await member()
    await assert.rejects(
      () =>
        db.transaction(async (trx) => {
          await activateAccount(trx, author)
          throw new Error('rollback')
        }),
      /rollback/
    )
    assert.equal(await totalZikak(author.id), 0)
    for (let i = 0; i < 12; i++) {
      const post = await video(author, randomUUID())
      await db.transaction((trx) => recordPublication(trx, post))
    }
    assert.equal(await totalZikak(author.id), 60)
  })
  test('leased deliveries persist, retry identically and reject application changes', async ({
    assert,
  }) => {
    const config = {
      origin: 'http://127.0.0.1',
      applicationId: 'memebank-local',
      token: randomUUID(),
    }
    const author = await member()
    await db.transaction((trx) => activateAccount(trx, author))
    const calls: string[] = []
    const send: typeof deliver = async (_config, identity, movement, retry) => {
      assert.isFalse(identity.emails![0].verified)
      calls.push(JSON.stringify(movement))
      if (!retry) return { status: 'pending', error: 'identity_unresolved' }
      return {
        status: 'sent',
        receipt: {
          batch_id: movement.reference,
          application_id: config.applicationId,
          entries_count: 1,
          applied: true,
          applied_at: new Date().toISOString(),
        },
      }
    }
    await Promise.all([syncPass(config, send), syncPass(config, send)])
    assert.lengthOf(calls, 1)
    const pending = await db.from('zikak_ledger').firstOrFail()
    assert.equal(pending.status, 'pending')
    await db.from('zikak_ledger').update({ next_attempt_at: new Date(0) })
    await syncPass(config, send)
    await syncPass(config, send)
    assert.lengthOf(calls, 2)
    assert.equal(calls[0], calls[1])
    const sent = await db.from('zikak_ledger').firstOrFail()
    assert.equal(sent.receipt.applied, true)
    await assert.rejects(() => syncPass({ ...config, applicationId: 'other' }, send))
  })
})
