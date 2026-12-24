import { test } from '@japa/runner'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { Queue, QueueEvents, Worker } from 'bullmq'
import env from '#start/env'
import Person from '#models/person'
import Category from '#models/category'
import User from '#models/user'
import Video from '#models/video'
import Tag from '#models/tag'
import { DateTime } from 'luxon'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { processTranscriptionJob } from '#jobs/transcription_job'
import { processThumbnailJob } from '#jobs/thumbnail_job'
import { videoDisk } from '#services/video_storage'
import { registerMediaTests } from './media_processing.js'

type ImportResult = {
  videoId: string
  replayed: boolean
  isPublished: boolean
}

const baseUrl = 'http://127.0.0.1:46388'
const transcript = 'Une transcription de recette importée avec la vidéo synthétique.'
const password = randomUUID()
const redis = { host: '127.0.0.1', port: 46386 }
const objectEndpoint = 'http://127.0.0.1:46387'
const privateBucket = 'memebank-agent-fixture-private'

class WebSession {
  private cookies = new Map<string, string>()
  private version?: string

  async request(
    path: string,
    options: {
      login?: string
      inertia?: boolean
      upload?: FormData
      post?: boolean
      skipCsrf?: boolean
    } = {}
  ): Promise<Response> {
    const headers = new Headers({
      cookie: Array.from(this.cookies, ([key, value]) => `${key}=${value}`).join('; '),
    })
    if (options.inertia) {
      headers.set('x-inertia', 'true')
      headers.set('accept', 'text/html, application/xhtml+xml')
      if (this.version) headers.set('x-inertia-version', this.version)
    }
    if ((options.login || options.upload || options.post) && !options.skipCsrf) {
      headers.set('x-xsrf-token', decodeURIComponent(this.cookies.get('XSRF-TOKEN') ?? ''))
    }
    if (options.post) headers.set('accept', 'application/json')
    if (options.login) headers.set('content-type', 'application/json')
    const response = await fetch(baseUrl + path, {
      method: options.login || options.upload || options.post ? 'POST' : 'GET',
      headers,
      body: options.login ? JSON.stringify({ email: options.login, password }) : options.upload,
      redirect: 'manual',
    })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0]
      const separator = pair.indexOf('=')
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    if (options.inertia && response.status === 409 && !this.version) {
      this.version = ((await response.json()) as { version: string }).version
      return this.request(path, options)
    }
    return response
  }

  async login(email: string) {
    await this.request('/login', { inertia: true })
    return this.request('/login', { login: email })
  }
}

async function runMediaJob(videoId: string) {
  const queue = new Queue('video-processing', { connection: redis })
  const events = new QueueEvents('video-processing', { connection: redis })
  const worker = new Worker('video-processing', processThumbnailJob, { connection: redis })
  try {
    await events.waitUntilReady()
    const job = await queue.getJob('upload-' + videoId)
    if (!job) throw new Error('Missing media job')
    await job.waitUntilFinished(events, 15_000)
    return await Video.findOrFail(videoId)
  } finally {
    await Promise.all([worker.close(), events.close(), queue.close()])
  }
}

// This suite runs migrations and leaves fixtures for the disposable services to remove.
test.group('Agent video import — isolated HTTP and queues', (group) => {
  if (process.env.MEMEBANK_AGENT_VIDEO_TESTS !== '1') {
    test('requires disposable PostgreSQL, Redis and MinIO services and a synthetic MP4', () => {}).skip()
    return
  }

  let fixture: Uint8Array<ArrayBuffer>
  let owner: User
  let otherMember: User
  let uploadToken: string
  let publishToken: string
  let otherToken: string
  let unscopedToken: string

  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.HOST !== '127.0.0.1' ||
      process.env.PORT !== '46388' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_PORT !== '46385' ||
      process.env.DB_DATABASE !== 'memebank_agent_fixture' ||
      process.env.DB_USER !== 'memebank_fixture' ||
      process.env.REDIS_HOST !== redis.host ||
      process.env.REDIS_PORT !== String(redis.port) ||
      process.env.MINIO_ENDPOINT !== objectEndpoint ||
      process.env.MINIO_BUCKET !== 'memebank-agent-fixture' ||
      process.env.MINIO_PRIVATE_BUCKET !== privateBucket ||
      process.env.R2_ENDPOINT ||
      !process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE
    ) {
      throw new Error('Use the dedicated local fixtures and set MEMEBANK_AGENT_VIDEO_TEST_FILE')
    }
    fixture = Uint8Array.from(await readFile(process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE))
    if (await db.connection().schema.hasTable('users')) {
      throw new Error('The disposable database must start without the users table')
    }
    const migrations = new MigrationRunner(db, app, { direction: 'up' })
    await migrations.run()
    if (migrations.error) throw migrations.error

    owner = await User.create({ email: 'agent-fixture@example.invalid', password })
    otherMember = await User.create({ email: 'other-fixture@example.invalid', password })
    const token = async (user: User, abilities: string[]) => {
      const issued = await User.uploadTokens.create(user, abilities, { expiresIn: '15m' })
      return issued.value!.release()
    }
    uploadToken = await token(owner, ['video:upload'])
    publishToken = await token(owner, ['video:upload', 'video:publish'])
    otherToken = await token(otherMember, ['video:upload'])
    unscopedToken = await token(owner, ['video:publish'])
  })

  async function upload(
    key: string,
    token?: string,
    fields: Record<string, string> = {},
    transport: 'bearer' | 'basic' = 'bearer'
  ) {
    const headers = new Headers({ 'accept': 'application/json', 'idempotency-key': key })
    if (token && transport === 'basic') {
      headers.set(
        'authorization',
        `Basic ${Buffer.from(`fixture:${randomUUID()}`).toString('base64')}`
      )
      headers.set('x-memebank-upload-token', token)
    } else if (token) {
      headers.set('authorization', `Bearer ${token}`)
    }
    const form = new FormData()
    form.set('video', new Blob([fixture], { type: 'video/mp4' }), 'fixture.mp4')
    for (const [name, value] of Object.entries(fields)) form.set(name, value)
    return fetch(baseUrl + '/api/agent/video-import', {
      method: 'POST',
      headers,
      body: form,
      redirect: 'manual',
    })
  }

  function listCategories(headers: Record<string, string>) {
    return fetch(baseUrl + '/api/agent/categories', {
      headers: { accept: 'application/json', ...headers },
      redirect: 'manual',
    })
  }

  test('requires an upload token with video:upload to list categories', async ({ assert }) => {
    const missing = await listCategories({})
    const invalid = await listCategories({ authorization: 'Bearer mbu_invalid' })
    const forbidden = await listCategories({ authorization: 'Bearer ' + unscopedToken })
    for (const response of [missing, invalid]) {
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { error: 'invalid_upload_token' })
    }
    assert.equal(forbidden.status, 403)
    assert.deepEqual(await forbidden.json(), { error: 'upload_not_allowed' })
  })

  test('lists active names in order and reports creation rights', async ({ assert }) => {
    await Category.create({ name: 'Zouk', slug: 'zouk', displayOrder: 1 })
    await Category.create({ name: 'Masquée', slug: 'masquee', isActive: false })
    await Category.create({ name: 'Carnaval', slug: 'carnaval', displayOrder: 2 })
    const categories = [{ name: 'Carnaval' }, { name: 'Zouk' }]
    const member = await listCategories({ authorization: 'Bearer ' + uploadToken })
    assert.equal(member.status, 200)
    assert.equal(member.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await member.json(), { categories, canCreateCategories: false })

    const admin = await User.create({
      email: 'list-admin@example.invalid',
      password,
      isAdmin: true,
    })
    const token = await User.uploadTokens.create(admin, ['video:upload'])
    const privileged = await listCategories({
      'authorization': 'Basic ' + Buffer.from('fixture:' + randomUUID()).toString('base64'),
      'x-memebank-upload-token': token.value!.release(),
    })
    assert.equal(privileged.status, 200)
    assert.deepEqual(await privileged.json(), { categories, canCreateCategories: true })
  })

  test('rejects invalid credentials and scopes before creating a video', async ({ assert }) => {
    const before = await Video.all()
    for (const token of [undefined, 'invalid-fixture-token']) {
      const denied = await upload(randomUUID(), token)
      assert.equal(denied.status, 401)
    }
    const deniedUpload = await upload(randomUUID(), unscopedToken)
    const deniedPublish = await upload(randomUUID(), uploadToken, { publish: 'true' })
    assert.equal(deniedUpload.status, 403)
    assert.equal(deniedPublish.status, 403)

    const revoked = await User.uploadTokens.create(owner, ['video:upload'])
    await User.uploadTokens.delete(owner, revoked.identifier)
    const deniedRevoked = await upload(randomUUID(), revoked.value!.release())
    assert.equal(deniedRevoked.status, 401)
    const after = await Video.all()
    assert.lengthOf(after, before.length)
  })

  test('issues personal read tokens only from a session with CSRF and rejects crossed scopes', async ({
    assert,
  }) => {
    const session = new WebSession()
    await session.request('/login', { inertia: true })
    const route = '/api/raycast/token'
    const guest = await session.request(route, { post: true })
    assert.equal(guest.status, 401)
    const login = await session.login(owner.email)
    assert.equal(login.headers.get('location'), '/gallery')
    const ownedTokens = () =>
      db.from('video_upload_tokens').where({ type: 'video_catalog_token', tokenable_id: owner.id })
    const before = await ownedTokens().count('* as total').firstOrFail()
    const withoutCsrf = await session.request(route, { post: true, skipCsrf: true })
    assert.equal(withoutCsrf.status, 302)
    assert.deepEqual(await ownedTokens().count('* as total').firstOrFail(), before)
    const issued = await session.request(route, { post: true })
    assert.equal(issued.status, 201)
    assert.equal(issued.headers.get('cache-control'), 'private, no-store')
    const { token } = (await issued.json()) as { token: string }
    const catalog = (value: string) =>
      fetch(baseUrl + '/api/v1/search', {
        headers: { Authorization: 'Bearer ' + value },
      })
    const allowed = await catalog(token)
    assert.equal(allowed.status, 200)
    const catalogWithUploadToken = await catalog(uploadToken)
    assert.equal(catalogWithUploadToken.status, 401)
    const uploadWithCatalogToken = await upload(randomUUID(), token)
    assert.equal(uploadWithCatalogToken.status, 401)
    const row = await ownedTokens().orderBy('id', 'desc').firstOrFail()
    assert.deepEqual(JSON.parse(row.abilities), ['video:read'])
    const tokens = () => db.from('video_upload_tokens').where('id', row.id)
    await tokens().update({ expires_at: new Date(Date.now() - 60000) })
    const expired = await catalog(token)
    assert.equal(expired.status, 401)
    await tokens().update({ expires_at: row.expires_at })
    assert.equal(await User.uploadTokens.delete(owner, row.id), 0)
    assert.equal(await User.catalogTokens.delete(otherMember, row.id), 0)
    const restored = await catalog(token)
    assert.equal(restored.status, 200)
    await User.catalogTokens.delete(owner, row.id)
    const revoked = await catalog(token)
    assert.equal(revoked.status, 401)
  })

  test('only an admin session with CSRF can issue its own CLI token', async ({ assert }) => {
    const route = '/api/agent/token'
    const member = new WebSession()
    await member.request('/login', { inertia: true })
    const anonymous = await member.request(route, { post: true })
    assert.equal(anonymous.status, 401)
    await member.login(owner.email)
    const forbidden = await member.request(route, { post: true })
    assert.equal(forbidden.status, 403)

    const admin = await User.create({ email: 'cli-admin@example.invalid', password, isAdmin: true })
    const session = new WebSession()
    await session.login(admin.email)
    const denied = await session.request(route, { post: true, skipCsrf: true })
    assert.equal(denied.status, 302)
    const issued = await session.request(route, { post: true })
    assert.equal(issued.status, 201)
    assert.equal(issued.headers.get('cache-control'), 'private, no-store')
    const { token } = (await issued.json()) as { token: string }
    const rows = await db
      .from('video_upload_tokens')
      .where({ type: 'video_upload_token', tokenable_id: admin.id })
    assert.lengthOf(rows, 1)
    assert.deepEqual(JSON.parse(rows[0].abilities), ['video:upload', 'video:publish'])
    const categories = await fetch(baseUrl + '/api/agent/categories', {
      headers: { Authorization: 'Bearer ' + token },
    })
    assert.equal(categories.status, 200)
    await User.uploadTokens.delete(admin, rows[0].id)
  })

  test('keeps a minimal import private and replays within each account', async ({ assert }) => {
    const key = randomUUID()
    const attempts = await Promise.all([upload(key, uploadToken), upload(key, uploadToken)])
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 201])
    const created = attempts.find((response) => response.status === 201)!
    const simultaneousReplay = attempts.find((response) => response.status === 200)!
    const saved = (await created.json()) as ImportResult
    assert.deepEqual(saved, {
      videoId: saved.videoId,
      replayed: false,
      isPublished: false,
    })
    assert.deepEqual(await simultaneousReplay.json(), { ...saved, replayed: true })

    const replay = await upload(key, uploadToken, {}, 'basic')
    assert.equal(replay.status, 200)
    assert.deepEqual(await replay.json(), { ...saved, replayed: true })
    const collision = await upload(key, uploadToken, { title: 'Different title' })
    assert.equal(collision.status, 409)

    const other = await upload(key, otherToken)
    assert.equal(other.status, 201)
    const otherVideo = (await other.json()) as ImportResult
    assert.notEqual(otherVideo.videoId, saved.videoId)
    const otherSaved = await Video.findOrFail(otherVideo.videoId)
    assert.equal(otherSaved.userId, otherMember.id)

    const video = await Video.findOrFail(saved.videoId)
    assert.equal(video.userId, owner.id)
    assert.equal(video.title, '')
    assert.equal(await VideoTranscription.query().where('videoId', video.id).first(), null)
    const uploadPoints = await db.from('points_history').where({
      user_id: owner.id,
      reason: 'upload',
      reference_id: video.id,
    })
    assert.lengthOf(uploadPoints, 0)
    assert.isUndefined(await db.from('zikak_ledger').where('user_id', owner.id).first())
    const anonymousObject = await fetch(`${objectEndpoint}/${privateBucket}/${video.filePath}`)
    assert.equal(anonymousObject.status, 403)
    await anonymousObject.body?.cancel()

    const ownerWeb = new WebSession()
    const otherWeb = new WebSession()
    const ownerLogin = await ownerWeb.login(owner.email)
    const otherLogin = await otherWeb.login(otherMember.email)
    assert.equal(ownerLogin.headers.get('location'), '/gallery')
    assert.equal(otherLogin.headers.get('location'), '/gallery')
    for (const [web, visible] of [
      [ownerWeb, true],
      [otherWeb, false],
    ] as const) {
      const gallery = await web.request('/gallery', { inertia: true })
      assert.equal(gallery.status, 200)
      const page = (await gallery.json()) as { props: { videos: { data: { id: string }[] } } }
      assert.equal(
        page.props.videos.data.some((entry) => entry.id === video.id),
        visible
      )
    }
    const ownerStatus = await ownerWeb.request(`/api/v1/videos/${video.id}/status`)
    assert.equal(ownerStatus.status, 200)
    assert.include(((await ownerStatus.json()) as { data: object }).data, {
      isPublished: false,
      hasThumbnail: false,
      hasTranscription: false,
      isComplete: true,
    })
    const ownerStream = await ownerWeb.request(`/videos/stream/${video.id}`)
    assert.equal(ownerStream.status, 200)
    assert.deepEqual(new Uint8Array(await ownerStream.arrayBuffer()), fixture)
    const denied = await otherWeb.request(`/videos/stream/${video.id}`)
    assert.include([403, 404], denied.status)
    const anonymousMedia = await fetch(baseUrl + `/api/v1/videos/${video.id}/media`)
    assert.equal(anonymousMedia.status, 401)
    const privatePreview = await fetch(baseUrl + `/preview/${video.id}/media`)
    assert.equal(privatePreview.status, 404)
    const recent = await otherWeb.request(`/api/v1/search?videoIds=${video.id}`)
    assert.equal(recent.status, 200)
    assert.deepEqual(((await recent.json()) as { data: unknown[] }).data, [])
  })

  test('publishes with scope and preserves the imported transcription through a worker job', async ({
    assert,
  }) => {
    const created = await upload(randomUUID(), publishToken, {
      title: 'Recette publication',
      transcript,
      publish: 'true',
    })
    assert.equal(created.status, 201)
    const { videoId, replayed, isPublished } = (await created.json()) as ImportResult
    assert.isFalse(replayed)
    assert.isTrue(isPublished)
    const video = await Video.findOrFail(videoId)
    assert.isTrue(video.isPublished)

    const processed = await runMediaJob(videoId)
    assert.isAbove(processed.durationSeconds!, 0)
    assert.isTrue(!!processed.thumbnailPath)
    assert.deepEqual(new Uint8Array(await videoDisk(true).getBytes(video.filePath)), fixture)
    assert.isFalse(await videoDisk(false).exists(processed.thumbnailPath!))
    const raw = await fetch(objectEndpoint + '/' + privateBucket + '/' + processed.thumbnailPath)
    assert.equal(raw.status, 403)

    const queue = new Queue('transcription', { connection: redis })
    const events = new QueueEvents('transcription', { connection: redis })
    const worker = new Worker('transcription', processTranscriptionJob, { connection: redis })
    try {
      await events.waitUntilReady()
      const job = await queue.add('transcription', { videoId, filePath: video.filePath })
      const outcome = await job.waitUntilFinished(events, 5000)
      assert.isTrue(outcome.success)
      assert.isTrue(outcome.data.skipped)
      const rows = await VideoTranscription.query().where('videoId', videoId)
      assert.lengthOf(rows, 1)
      assert.equal(rows[0].transcriptionText, transcript)
      assert.equal(rows[0].status, 'imported')
      assert.equal(rows[0].correctedByUserId, owner.id)
      assert.isTrue(rows[0].isCurrent)
    } finally {
      await Promise.all([worker.close(), events.close(), queue.close()])
    }

    const preview = await fetch(baseUrl + `/preview/${videoId}/media`, {
      headers: { range: 'bytes=0-15' },
    })
    assert.equal(preview.status, 206)
    assert.equal(preview.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), fixture.subarray(0, 16))
    const last = await fetch(baseUrl + `/preview/${videoId}/media`, {
      headers: { range: 'bytes=-12' },
    })
    assert.equal(last.status, 206)
    assert.equal(
      last.headers.get('content-range'),
      `bytes ${fixture.length - 12}-${fixture.length - 1}/${fixture.length}`
    )
    assert.deepEqual(new Uint8Array(await last.arrayBuffer()), fixture.subarray(-12))
    const outside = await fetch(baseUrl + `/preview/${videoId}/media`, {
      headers: { range: `bytes=${fixture.length}-` },
    })
    assert.equal(outside.status, 416)
    assert.equal(outside.headers.get('content-range'), `bytes */${fixture.length}`)

    const member = new WebSession()
    const memberLogin = await member.login(otherMember.email)
    assert.equal(memberLogin.headers.get('location'), '/gallery')
    for (const path of [
      '/search',
      '/videos',
      `/videos/${videoId}/media`,
      `/videos/${videoId}/transcription`,
    ]) {
      const unauthenticated = await fetch(baseUrl + '/api/v1' + path)
      assert.equal(unauthenticated.status, 401)
    }
    const media = await member.request(`/api/v1/videos/${videoId}/media`)
    assert.equal(media.status, 200)
    assert.deepEqual(new Uint8Array(await media.arrayBuffer()), fixture)
    const publicList = await member.request('/api/v1/search?q=Recette%20publication')
    assert.equal(publicList.status, 200)
    const { data } = (await publicList.json()) as { data: { id: string; tags: unknown[] }[] }
    assert.deepEqual(data.find((entry) => entry.id === videoId)?.tags, [])

    const tag = await Tag.create({ name: 'Réaction', slug: 'reaction' })
    await video.related('tags').attach({ [tag.id]: { id: randomUUID() } })

    const recent = await member.request(`/api/v1/search?videoIds=${randomUUID()},${videoId}`)
    assert.equal(recent.status, 200)
    const recentRows = (await recent.json()) as { data: { id: string; tags: unknown[] }[] }
    assert.deepEqual(
      recentRows.data.map((row) => row.id),
      [videoId]
    )
    assert.deepEqual(recentRows.data[0].tags, [{ id: tag.id, name: tag.name }])
    const unknown = await member.request(`/api/v1/search?videoIds=${randomUUID()}`)
    assert.deepEqual(((await unknown.json()) as { data: unknown[] }).data, [])
    const invalid = await member.request('/api/v1/search?videoIds=invalid')
    assert.equal(invalid.status, 400)

    const current = await member.request(`/api/v1/videos/${videoId}/transcription`)
    assert.equal(current.status, 200)
    const body = (await current.json()) as { data: { text: string } }
    assert.equal(body.data.text, transcript)
  })

  test('imports names, region and description and replays canonical metadata', async ({
    assert,
  }) => {
    const person = await Person.create({ name: 'Jose\u0301 Mathieu' })
    const category = await Category.create({ name: 'Défilé', slug: 'defile' })
    const key = randomUUID()
    const fields = {
      title: 'Une parade',
      region: 'martinique',
      description: 'La foule danse.',
      persons: JSON.stringify(['josé mathieu', ' Ana, Léa ', 'ANA, LÉA']),
      categories: JSON.stringify(['défile\u0301', 'DÉFILÉ']),
    }
    const created = await upload(key, uploadToken, fields)
    assert.equal(created.status, 201, await created.clone().text())
    const { videoId } = (await created.json()) as ImportResult
    const video = await Video.findOrFail(videoId)
    assert.equal(video.region, fields.region)
    assert.equal(video.description, fields.description)
    await video.load('persons')
    await video.load('categories')
    assert.lengthOf(video.persons, 2)
    assert.isTrue(video.persons.some(({ id }) => id === person.id))
    assert.isTrue(video.persons.some(({ name }) => name === 'Ana, Léa'))
    assert.deepEqual(
      video.categories.map(({ id }) => id),
      [category.id]
    )

    const replay = await upload(key, uploadToken, {
      ...fields,
      persons: JSON.stringify(['Ana, Léa', 'José Mathieu']),
      categories: JSON.stringify(['Défilé']),
    })
    assert.equal(replay.status, 200)
    assert.include(await replay.json(), { videoId, replayed: true })
    for (const change of [
      { region: 'guyane' },
      { description: 'Un autre texte' },
      { persons: '["Une autre personne"]' },
      { categories: '["Catégorie inconnue"]' },
    ]) {
      const collision = await upload(key, uploadToken, { ...fields, ...change })
      assert.equal(collision.status, 409)
    }
  })

  test('serializes concurrent category and person creation by admin and editor', async ({
    assert,
  }) => {
    const admin = await User.create({ email: 'admin@example.invalid', password, isAdmin: true })
    const editor = await User.create({ email: 'editor@example.invalid', password })
    env.set('VIDEO_METADATA_EDITOR_ID', editor.id)
    const issue = async (user: User) => {
      const issued = await User.uploadTokens.create(user, ['video:upload'], { expiresIn: '15m' })
      return issued.value!.release()
    }
    const fields = {
      categories: JSON.stringify(['Musique', 'Concert', 'concert']),
      persons: JSON.stringify(['Artiste unique']),
    }
    const [adminToken, editorToken] = await Promise.all([issue(admin), issue(editor)])
    const results = await Promise.all([
      upload(randomUUID(), adminToken, fields),
      upload(randomUUID(), editorToken, {
        categories: JSON.stringify(['concert', 'musique']),
        persons: JSON.stringify(['artiste unique']),
      }),
    ])
    const links = []
    for (const result of results) {
      assert.equal(result.status, 201, await result.clone().text())
      const { videoId } = (await result.json()) as ImportResult
      const video = await Video.findOrFail(videoId)
      await video.load('categories')
      await video.load('persons')
      assert.lengthOf(video.categories, 2)
      assert.lengthOf(video.persons, 1)
      links.push([...video.categories, ...video.persons].map(({ id }) => id).sort())
    }
    assert.deepEqual(links[0], links[1])
    const created = await upload(randomUUID(), editorToken, { categories: '["Scène"]' })
    assert.equal(created.status, 201)
    const adminCreated = await upload(randomUUID(), adminToken, { categories: '["Danse"]' })
    assert.equal(adminCreated.status, 201)
    await Category.create({ name: 'Interdite', slug: 'interdite', isActive: false })
    const denied = await upload(randomUUID(), adminToken, {
      categories: '["Avant refus", "interdite"]',
      persons: '["Sans crédit"]',
    })
    assert.equal(denied.status, 422)
    assert.deepEqual(await denied.json(), { error: 'category_disabled' })
    assert.isNull(await Category.findBy('name', 'Avant refus'))
    assert.isNull(await Person.findBy('name', 'Sans crédit'))
  })

  test('rejects invalid batches without persisting any rows or reserving the key', async ({
    assert,
  }) => {
    const key = randomUUID()
    const overflow = JSON.stringify(Array(21).fill('Doublon'))
    const counts = () =>
      Promise.all(
        [
          'videos',
          'persons',
          'categories',
          'agent_video_imports',
          'video_categories',
          'video_persons',
        ].map((table) => db.from(table).count('* as total').firstOrFail())
      )
    const before = await counts()
    for (const [field, value, code] of [
      ['region', 'inconnue', 'invalid_region'],
      ['region', '', 'invalid_region'],
      ['description', 'a'.repeat(5001), 'invalid_description'],
      ['description', 'a\0b', 'invalid_description'],
      ['persons', '["x"]', 'invalid_persons'],
      ['persons', JSON.stringify(['a'.repeat(101)]), 'invalid_persons'],
      ['persons', overflow, 'invalid_persons'],
      ['persons', '[false]', 'invalid_persons'],
      ['categories', 'malformed', 'invalid_categories'],
      ['categories', '{}', 'invalid_categories'],
      ['categories', JSON.stringify(['a\0b']), 'invalid_categories'],
      ['categories', JSON.stringify(['a'.repeat(61)]), 'invalid_categories'],
      ['categories', overflow, 'invalid_categories'],
    ]) {
      const result = await upload(key, uploadToken, { [field]: value })
      assert.equal(result.status, 400, field)
      assert.deepEqual(await result.json(), { error: code })
    }
    const denied = await upload(key, uploadToken, {
      persons: '["Sans crédit"]',
      categories: '["Nouvelle catégorie"]',
    })
    assert.equal(denied.status, 403)
    assert.deepEqual(await denied.json(), { error: 'category_creation_not_allowed' })
    assert.deepEqual(await counts(), before)
    const corrected = await upload(key, uploadToken, { region: 'guadeloupe' })
    assert.equal(corrected.status, 201)
  })

  test('publishes and replays a complete CLI import against the HTTP server', async ({
    assert,
  }) => {
    await Category.create({ name: 'Parade', slug: 'parade' })
    const listing = await promisify(execFile)(
      process.execPath,
      [app.makePath('../../cli/upload.mjs'), '--list-categories'],
      { env: { MEMEBANK_URL: baseUrl, MEMEBANK_UPLOAD_TOKEN: uploadToken } }
    )
    const { categories, canCreateCategories } = JSON.parse(listing.stdout)
    assert.isFalse(canCreateCategories)
    assert.include(categories, 'Parade')
    const run = (category: string) =>
      promisify(execFile)(
        process.execPath,
        [
          app.makePath('../../cli/upload.mjs'),
          process.env.MEMEBANK_AGENT_VIDEO_TEST_FILE!,
          '--title',
          'Une parade en musique',
          '--description',
          'Sur la place',
          '--region',
          'guyane',
          '--person',
          'Paul Léon',
          '--category',
          category,
          '--transcript',
          transcript,
          '--publish',
        ],
        { env: { MEMEBANK_URL: baseUrl, MEMEBANK_UPLOAD_TOKEN: publishToken } }
      )
    const initial = await run('Parade')
    const result = JSON.parse(initial.stdout) as ImportResult
    assert.deepEqual(result, { videoId: result.videoId, replayed: false, isPublished: true })
    const video = await Video.findOrFail(result.videoId)
    assert.equal(video.title, 'Une parade en musique')
    assert.equal(video.description, 'Sur la place')
    assert.equal(video.region, 'guyane')
    await video.load('persons')
    await video.load('categories')
    assert.equal(video.persons[0].name, 'Paul Léon')
    assert.equal(video.categories[0].name, 'Parade')
    const revision = await VideoTranscription.query().where('videoId', video.id).firstOrFail()
    assert.equal(revision.transcriptionText, transcript)
    const replay = await run('parade')
    assert.deepEqual(JSON.parse(replay.stdout), { ...result, replayed: true })
    const failure = await run('Absente').then(
      () => null,
      (error) => JSON.parse(error.stderr).error
    )
    assert.include(failure, { code: 'CATEGORY_CREATION_NOT_ALLOWED', status: 403 })
  })

  test('enforces separate file and multipart ceilings', async ({ assert }) => {
    async function sendVideo(size: number) {
      const content = new Uint8Array(size)
      content.set(fixture)
      const form = new FormData()
      form.set('video', new Blob([content], { type: 'video/mp4' }), 'limit.mp4')
      return fetch(baseUrl + '/api/agent/video-import', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${uploadToken}`, 'Idempotency-Key': randomUUID() },
        body: form,
      })
    }
    const ceiling = 50 * 1024 * 1024
    const accepted = await sendVideo(ceiling - 1)
    assert.equal(accepted.status, 201)
    await accepted.body?.cancel()

    const oversizedFile = await sendVideo(ceiling + 1)
    assert.equal(oversizedFile.status, 400)
    const result = (await oversizedFile.json()) as { error: string }
    assert.equal(result.error, 'invalid_video')

    const oversizedRequest = await sendVideo(52 * 1024 * 1024 + 1)
    assert.equal(oversizedRequest.status, 413)
    await oversizedRequest.body?.cancel()
  })

  test('keeps the existing web form upload and its automatic transcription job', async ({
    assert,
  }) => {
    const web = new WebSession()
    const login = await web.login(owner.email)
    assert.equal(login.headers.get('location'), '/gallery')
    const form = new FormData()
    form.set('video', new Blob([fixture], { type: 'video/mp4' }), 'fixture.mp4')
    form.set('title', 'Recette formulaire web')
    const uploadResponse = await web.request('/videos/upload', { upload: form })
    assert.equal(uploadResponse.status, 302)
    assert.equal(uploadResponse.headers.get('location'), '/gallery')

    const video = await Video.query()
      .where({ userId: owner.id, title: 'Recette formulaire web' })
      .firstOrFail()
    assert.isFalse(video.isPublished)
    assert.isFalse(video.skipAutoTranscription)
    const gallery = await web.request('/gallery', { inertia: true })
    assert.equal(gallery.status, 200)
    assert.equal(
      ((await gallery.json()) as { props: { uploadedVideoId: string } }).props.uploadedVideoId,
      video.id
    )
    const stage = async () => {
      const res = await web.request('/api/v1/videos/' + video.id + '/status')
      assert.equal(res.status, 200)
      return ((await res.json()) as { data: { stage: string } }).data.stage
    }
    assert.equal(await stage(), 'transcription')
    const revision = await VideoTranscription.create({
      videoId: video.id,
      revisionNumber: 1,
      status: TranscriptionStatus.FAILED,
      transcriptionText: '',
      language: 'fr',
      isCurrent: true,
      pointsAwarded: 0,
      generatedAt: DateTime.now(),
    })
    assert.equal(await stage(), 'failed')
    revision.status = TranscriptionStatus.AUTO_GENERATED
    await revision.save()
    assert.equal(await stage(), 'thumbnail')
    const processed = await runMediaJob(video.id)
    assert.isTrue(await videoDisk(false).exists(processed.thumbnailPath!))
    assert.isAbove(processed.durationSeconds!, 0)
    assert.isFalse(processed.isPublished)
    assert.equal(await stage(), 'ready')
    const queue = new Queue('transcription', { connection: redis })
    try {
      const waiting = await queue.getJobs(['waiting'])
      assert.isTrue(waiting.some((job) => job.data.videoId === video.id))
    } finally {
      await queue.close()
    }
  })

  if (process.env.MEMEBANK_MEDIA_TESTS === '1') {
    registerMediaTests(() => ({ owner, otherMember, session: () => new WebSession(), runMediaJob }))
  }
})
