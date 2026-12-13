import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Category from '#models/category'
import Person from '#models/person'
import Tag from '#models/tag'
import User from '#models/user'
import Video from '#models/video'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import { videoDisk } from '#services/video_storage'
import { completeVideoMedia } from '#services/video_metadata'
import MemePreviewSeeder from '#database/seeders/meme_preview_seeder'
import RemixSeeder from '#database/seeders/remix_seeder'

const origin = 'http://127.0.0.1:46398'
const objectEndpoint = 'http://127.0.0.1:46397'
const publicBucket = 'memebank-remix-fixture'
const privateBucket = 'memebank-remix-fixture-private'
const password = randomUUID()

type Remix = {
  id: string
  status: 'queued' | 'processing' | 'ready' | 'failed'
  videoId: string | null
  error: string | null
}

type RequestOptions = {
  method?: 'GET' | 'POST'
  payload?: object
  key?: string
  skipCsrf?: boolean
}

class Session {
  private cookies = new Map<string, string>()

  async request(path: string, options: RequestOptions = {}) {
    const headers = new Headers({
      accept: 'application/json',
      cookie: [...this.cookies].map(([key, value]) => key + '=' + value).join('; '),
    })
    if (options.method === 'POST' && !options.skipCsrf) {
      headers.set('x-xsrf-token', decodeURIComponent(this.cookies.get('XSRF-TOKEN') ?? ''))
    }
    if (options.key) headers.set('idempotency-key', options.key)
    if (options.payload) headers.set('content-type', 'application/json')
    const response = await fetch(origin + path, {
      headers,
      method: options.method,
      body: JSON.stringify(options.payload),
      redirect: 'manual',
    })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0]
      const separator = pair.indexOf('=')
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    return response
  }

  async login(user: User) {
    await this.request('/login')
    const response = await this.request('/login', {
      method: 'POST',
      payload: { email: user.email, password },
    })
    if (response.headers.get('location') !== '/gallery') throw new Error('Fixture login failed')
  }

  submit(source: Video, payload: object, key = randomUUID()) {
    return this.request('/api/v1/videos/' + source.id + '/remixes', {
      method: 'POST',
      key,
      payload,
    })
  }

  status(id: string, resource: 'remixes' | 'video-edits' = 'remixes') {
    return this.request('/api/v1/' + resource + '/' + id)
  }
}

// Decode one pixel per frame to prove the clips contain the selected shots.
function colors(bytes: Buffer) {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-vf',
      'scale=1:1',
      '-pix_fmt',
      'rgb24',
      '-an',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { input: bytes, timeout: 10_000 }
  )
  return Array.from({ length: raw.length / 3 }, (_, i) => {
    const red = raw[i * 3]
    const blue = raw[i * 3 + 2]
    return red > blue + 100 ? 'red' : blue > red + 100 ? 'blue' : 'unknown'
  })
}

async function inspectStreams(bytes: Buffer, path: string) {
  await writeFile(path, bytes, { flag: 'wx' })
  return JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,duration,width,height',
        '-of',
        'json',
        path,
      ],
      { timeout: 10_000, encoding: 'utf8' }
    )
  ) as {
    streams: {
      codec_type: string
      codec_name: string
      duration: string
      width?: number
      height?: number
    }[]
  }
}

test.group('Meme remixes — isolated HTTP, storage and worker', (group) => {
  if (process.env.MEMEBANK_REMIX_TESTS !== '1') {
    test('requires the disposable services from tests/scripts/run-video-remix.sh').skip()
    return
  }

  let originalBytes: Buffer
  let fixtureDir: string
  let source: Video
  let privateSource: Video
  let member: User
  const ownerSession = new Session()
  const memberSession = new Session()
  const guest = new Session()
  let worker: ChildProcess
  let workerLog = ''

  async function waitFor(
    id: string,
    target: Remix['status'],
    session = memberSession,
    resource: 'remixes' | 'video-edits' = 'remixes'
  ) {
    for (let i = 0; i < 120; i++) {
      const response = await session.status(id, resource)
      if (!response.ok) throw new Error('Remix status HTTP ' + response.status)
      const state = (await response.json()) as Remix
      if (state.status === target) return state
      if (state.status === 'failed')
        throw new Error('Remix worker failed: ' + state.error + '\n' + workerLog)
      if (worker.exitCode !== null) throw new Error('Remix worker exited: ' + workerLog)
      await sleep(250)
    }
    throw new Error('Remix worker timeout: ' + workerLog)
  }

  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.HOST !== '127.0.0.1' ||
      process.env.PORT !== '46398' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_PORT !== '46395' ||
      process.env.DB_DATABASE !== 'memebank_remix_fixture' ||
      process.env.DB_USER !== 'memebank_remix_fixture' ||
      process.env.REDIS_HOST !== '127.0.0.1' ||
      process.env.REDIS_PORT !== '46396' ||
      process.env.MINIO_ENDPOINT !== objectEndpoint ||
      process.env.MINIO_BUCKET !== publicBucket ||
      process.env.MINIO_PRIVATE_BUCKET !== privateBucket ||
      process.env.R2_ENDPOINT ||
      !process.env.MEMEBANK_REMIX_TEST_FILE ||
      (await db.connection().schema.hasTable('users'))
    ) {
      throw new Error('Run tests/scripts/run-video-remix.sh with fresh disposable services')
    }
    const sourceFile = process.env.MEMEBANK_REMIX_TEST_FILE
    originalBytes = await readFile(sourceFile)
    fixtureDir = dirname(sourceFile)
    const migrations = new MigrationRunner(db, app, { direction: 'up' })
    await migrations.run()
    if (migrations.error) throw migrations.error
    const s3 = new S3Client({
      endpoint: objectEndpoint,
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.MINIO_ACCESS_KEY!,
        secretAccessKey: process.env.MINIO_SECRET_KEY!,
      },
    })
    try {
      for (const Bucket of [publicBucket, privateBucket])
        await s3.send(new CreateBucketCommand({ Bucket }))
    } finally {
      s3.destroy()
    }
    const owner = await User.create({
      fullName: 'Recette source',
      email: 'remix-source@example.invalid',
      password,
    })
    member = await User.create({
      fullName: 'Recette extrait',
      email: 'remix-member@example.invalid',
      password,
    })
    const filePath = 'test-fixtures/remix-source.mp4'
    await videoDisk(false).put(filePath, originalBytes, { contentType: 'video/mp4' })
    await videoDisk(true).put(filePath, originalBytes, { contentType: 'video/mp4' })
    const original = {
      userId: owner.id,
      filePath,
      title: 'Deux répliques',
      region: 'guadeloupe',
      uploadDate: DateTime.now(),
      durationSeconds: 0,
    }
    source = await Video.create({ ...original, isPublished: true, skipAutoTranscription: false })
    privateSource = await Video.create({
      ...original,
      isPublished: false,
      skipAutoTranscription: true,
    })
    await VideoTranscription.create({
      videoId: source.id,
      revisionNumber: 1,
      status: TranscriptionStatus.IMPORTED,
      transcriptionText: 'Première puis deuxième réplique.',
      language: 'fr',
      isCurrent: true,
      pointsAwarded: 0,
      generatedAt: DateTime.now(),
    })
    await Promise.all([
      ownerSession.login(owner),
      memberSession.login(member),
      guest.request('/login'),
    ])
    worker = spawn(process.execPath, ['ace', 'queue:work', 'remix'], { cwd: app.makePath() })
    worker.stdout?.on('data', (data) => {
      workerLog = (workerLog + data).slice(-5000)
    })
    worker.stderr?.on('data', (data) => {
      workerLog = (workerLog + data).slice(-5000)
    })
  })

  group.teardown(async () => {
    if (!worker || worker.exitCode !== null) return
    const closed = once(worker, 'close')
    worker.kill('SIGTERM')
    await Promise.race([closed, sleep(3_000, undefined, { ref: false })])
    if (worker.exitCode === null && worker.signalCode === null) {
      worker.kill('SIGKILL')
      await closed
    }
  })

  test('refuses crossed accounts and invalid bounds or missing CSRF', async ({ assert }) => {
    const payload = { startMs: 350, endMs: 1190, title: 'Première réplique' }
    const privateAttempt = await memberSession.submit(privateSource, payload)
    assert.equal(privateAttempt.status, 404, await privateAttempt.clone().text())
    const anonymous = await guest.submit(source, payload)
    assert.equal(anonymous.status, 401, await anonymous.clone().text())
    const withoutCsrf = await memberSession.request('/api/v1/videos/' + source.id + '/remixes', {
      method: 'POST',
      payload,
      key: randomUUID(),
      skipCsrf: true,
    })
    assert.include([302, 419], withoutCsrf.status)
    const reversedBounds = await memberSession.submit(source, {
      ...payload,
      startMs: 2500,
      endMs: 1000,
    })
    const tooLong = await memberSession.submit(source, { ...payload, endMs: 70_000 })
    assert.equal(reversedBounds.status, 422)
    assert.equal(tooLong.status, 422)
    assert.lengthOf(await db.from('video_remixes'), 0)
  })

  test('returns only aligned, reliable timestamps for an accessible video', async ({ assert }) => {
    const path = '/api/v1/videos/' + source.id + '/transcription'
    const read = async () => {
      const result = await memberSession.request(path)
      assert.equal(result.status, 200)
      return ((await result.json()) as { data: { segments: unknown[] } }).data.segments
    }
    const query = () => db.from('video_transcriptions').where('video_id', source.id)
    const first = { start: 0.35, end: 1.19, text: 'Première' }
    const second = { start: 2.35, end: 3.27, text: 'puis deuxième réplique.' }
    assert.deepEqual(await read(), [])
    for (const invalid of [
      'historique',
      [first],
      [first, { ...second, start: 0.5 }],
      [first, { ...second, confidence: 0.2 }],
      [first, { ...second, end: null }],
    ]) {
      await query().update({ segments_json: JSON.stringify(invalid) })
      assert.deepEqual(await read(), [])
    }
    await query().update({ segments_json: JSON.stringify([first, second]) })
    assert.deepEqual(await read(), [first, second])
    const denied = await memberSession.request(
      '/api/v1/videos/' + privateSource.id + '/transcription'
    )
    assert.equal(denied.status, 404)
  })

  test('creates two distinct private clips then lets only their owner publish', async ({
    assert,
  }) => {
    const category = await Category.create({ name: 'Réaction', slug: 'reaction' })
    const tag = await Tag.create({ name: 'Étonnement', slug: 'etonnement' })
    const person = await Person.create({ name: 'Personne fictive' })
    await source
      .related('categories')
      .attach({ [category.id]: { id: randomUUID(), display_order: 3 } })
    await source.related('tags').attach({ [tag.id]: { id: randomUUID() } })
    await source.related('persons').attach({ [person.id]: { notes: 'Note propre à la source' } })
    const first = { startMs: 350, endMs: 1190, title: 'Première réplique' }
    const second = { startMs: 2350, endMs: 3270, title: 'Deuxième réplique' }
    const key = randomUUID()
    const [created, replay, other] = await Promise.all([
      memberSession.submit(source, first, key),
      memberSession.submit(source, first, key),
      memberSession.submit(source, second),
    ])
    for (const response of [created, replay, other]) {
      assert.equal(response.status, 202, await response.clone().text())
    }
    const [one, duplicate, two] = (await Promise.all([
      created.json(),
      replay.json(),
      other.json(),
    ])) as Remix[]
    assert.equal(duplicate.id, one.id)
    assert.notEqual(one.id, two.id)
    const collision = await memberSession.submit(source, { ...first, title: 'Collision' }, key)
    const crossedStatus = await ownerSession.status(one.id)
    const guestStatus = await guest.status(one.id)
    assert.equal(collision.status, 409)
    assert.equal(crossedStatus.status, 404)
    assert.equal(guestStatus.status, 401)
    const [a, b] = await Promise.all([waitFor(one.id, 'ready'), waitFor(two.id, 'ready')])
    assert.isString(a.videoId)
    assert.isString(b.videoId)
    assert.notEqual(a.videoId, b.videoId)
    assert.lengthOf(await db.from('video_remixes').where('requester_id', member.id), 2)
    assert.lengthOf(await Video.query().where('user_id', member.id), 2)
    const existing = await memberSession.submit(source, first, key)
    assert.equal(((await existing.json()) as Remix).videoId, a.videoId)
    assert.sameMembers([...new Set(colors(originalBytes))], ['red', 'blue'])

    const clips = [
      { id: a.videoId!, selection: first, expectedColor: 'red' },
      { id: b.videoId!, selection: second, expectedColor: 'blue' },
    ]
    for (const { id, selection, expectedColor } of clips) {
      const video = await Video.findOrFail(id)
      assert.equal(video.userId, member.id)
      assert.equal(video.title, selection.title)
      assert.isFalse(video.isPublished)
      assert.isTrue(video.skipAutoTranscription)
      assert.equal(video.region, source.region)
      const categories = await db
        .from('video_categories')
        .where('video_id', id)
        .select('category_id', 'display_order')
      assert.deepEqual(categories, [{ category_id: category.id, display_order: 3 }])
      assert.deepEqual(await db.from('video_tags').where('video_id', id).select('tag_id'), [
        { tag_id: tag.id },
      ])
      assert.deepEqual(
        await db.from('video_persons').where('video_id', id).select('person_id', 'notes'),
        [{ person_id: person.id, notes: null }]
      )
      assert.equal(video.remixedFromVideoId, source.id)
      assert.lengthOf(await VideoTranscription.query().where('video_id', id), 0)
      const path = '/api/v1/videos/' + id
      const crossedDetails = await ownerSession.request(path + '/details')
      const crossedMedia = await ownerSession.request(path + '/media')
      assert.equal(crossedDetails.status, 404)
      assert.equal(crossedMedia.status, 404)
      const draft = await memberSession.request(path + '/details')
      assert.equal(draft.status, 200)
      assert.deepEqual(((await draft.json()) as { source: object }).source, {
        id: source.id,
        title: source.title,
      })
      const stored = await memberSession.request(path + '/media')
      assert.equal(stored.status, 200)
      assert.equal(stored.headers.get('content-type'), 'video/mp4')
      const bytes = Buffer.from(await stored.arrayBuffer())
      assert.isFalse(bytes.equals(originalBytes))
      const decodedColors = colors(bytes)
      assert.isAbove(decodedColors.length, 12)
      assert.deepEqual([...new Set(decodedColors)], [expectedColor])
      const { streams } = await inspectStreams(bytes, join(fixtureDir, id + '.mp4'))
      assert.isTrue(
        streams.some(({ codec_type, codec_name }) => codec_type === 'audio' && codec_name === 'aac')
      )
      const duration = Number(streams.find(({ codec_type }) => codec_type === 'video')?.duration)
      assert.closeTo(duration, (selection.endMs - selection.startMs) / 1000, 0.1)
      const raw = await fetch(objectEndpoint + '/' + privateBucket + '/' + video.filePath)
      assert.isFalse(raw.ok)
    }
    assert.isTrue(originalBytes.equals(await videoDisk(false).getBytes(source.filePath)))
    const preserved = await Video.findOrFail(source.id)
    const originalTranscript = await VideoTranscription.query()
      .where('video_id', source.id)
      .firstOrFail()
    assert.equal(preserved.title, 'Deux répliques')
    assert.equal(originalTranscript.transcriptionText, 'Première puis deuxième réplique.')

    const route = '/videos/' + a.videoId + '/publish'
    const crossedPublication = await ownerSession.request(route, { method: 'POST' })
    assert.equal(crossedPublication.status, 403)
    const published = await memberSession.request(route, { method: 'POST' })
    assert.equal(published.headers.get('location'), '/dashboard')
    const publicClip = await Video.findOrFail(a.videoId!)
    const privateClip = await Video.findOrFail(b.videoId!)
    assert.isTrue(publicClip.isPublished)
    assert.isFalse(privateClip.isPublished)
    const open = await ownerSession.request('/api/v1/videos/' + a.videoId + '/media')
    assert.equal(open.status, 200)
    assert.deepEqual([...new Set(colors(Buffer.from(await open.arrayBuffer())))], ['red'])

    await privateClip.merge({ region: 'martinique' }).save()
    await privateClip.related('categories').detach()
    const child = await memberSession.submit(privateClip, {
      title: 'Nouvelle version',
      startMs: 0,
      endMs: 500,
    })
    const nested = await waitFor(((await child.json()) as Remix).id, 'ready')
    const descendant = await Video.findOrFail(nested.videoId!)
    assert.equal(descendant.region, 'martinique')
    assert.isEmpty(await descendant.related('categories').query())
    const descendantPersons = await descendant.related('persons').query().firstOrFail()
    assert.equal(descendantPersons.id, person.id)
    const sourceCategories = await source.related('categories').query().firstOrFail()
    assert.equal(sourceCategories.id, category.id)
    await source.merge({ isPublished: false }).save()
    const hidden = await memberSession.request('/api/v1/videos/' + a.videoId + '/details')
    assert.isNull(((await hidden.json()) as { source: object | null }).source)
    await source.delete()
    const withoutSource = await Video.findOrFail(a.videoId!)
    assert.isNull(withoutSource.remixedFromVideoId)
    assert.isTrue(withoutSource.isPublished)
    const withoutSourceCategories = await withoutSource.related('categories').query().firstOrFail()
    assert.equal(withoutSourceCategories.id, category.id)
    const withoutSourceTags = await withoutSource.related('tags').query().firstOrFail()
    assert.equal(withoutSourceTags.id, tag.id)
    const withoutSourcePersons = await withoutSource.related('persons').query().firstOrFail()
    assert.equal(withoutSourcePersons.id, person.id)
  }).timeout(60_000)

  test('rejects bounds beyond the stored media duration without creating a video', async ({
    assert,
  }) => {
    const accepted = await ownerSession.submit(privateSource, {
      startMs: 4100,
      endMs: 4800,
      title: 'Hors de la vidéo',
    })
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const { id } = (await accepted.json()) as Remix
    const failed = await waitFor(id, 'failed', ownerSession)
    assert.isNull(failed.videoId)
    assert.include(failed.error, 'dépasse la durée')
    assert.lengthOf(await Video.query().where('user_id', privateSource.userId!), 1)
  }).timeout(60_000)

  test('validates crop coordinates, ratio and exclusive cover bounds before enqueueing', async ({
    assert,
  }) => {
    const crop = {
      format: 'original',
      sourceWidth: 160,
      sourceHeight: 120,
      x: 10,
      y: 30,
      width: 80,
      height: 60,
    }
    const selection = { title: 'Cadre privé', startMs: 200, endMs: 1500, coverMs: 200, crop }
    const denied = await memberSession.submit(privateSource, selection)
    assert.equal(denied.status, 404)
    for (const invalid of [
      { x: -1 },
      { y: 61 },
      { width: 151 },
      { format: '16:9' },
      { format: 'unknown' },
      { height: 60.5 },
      { height: 0 },
      { sourceWidth: 4097 },
      { x: '10' },
    ]) {
      const result = await ownerSession.submit(privateSource, {
        ...selection,
        crop: { ...crop, ...invalid },
      })
      assert.equal(result.status, 422, JSON.stringify(invalid))
    }
    for (const coverMs of [199, 1500]) {
      const response = await ownerSession.submit(privateSource, { ...selection, coverMs })
      assert.equal(response.status, 422)
    }
    const response = await ownerSession.submit(privateSource, {
      ...selection,
      crop: { ...crop, sourceWidth: 320, sourceHeight: 240 },
    })
    assert.equal(response.status, 202)
    const failed = await waitFor(((await response.json()) as Remix).id, 'failed', ownerSession)
    assert.isNull(failed.videoId)
    assert.include(failed.error, 'cadre')
  }).timeout(60_000)

  test('renders interior landscape, portrait and rotated crops, including silent and nested remixes', async ({
    assert,
  }) => {
    // All four coloured areas are entirely inside the black canvas. The first 400 ms
    // are white, so a wrong start or any black border changes the decoded samples.
    const landscape = join(fixtureDir, 'landscape.mp4')
    const portrait = join(fixtureDir, 'portrait.mp4')
    const rotated = join(fixtureDir, 'rotated.mp4')
    const chart = [
      'drawbox=240:180:480:270:red:fill',
      'drawbox=720:180:480:270:blue:fill',
      'drawbox=240:450:480:270:lime:fill',
      'drawbox=720:450:480:270:yellow:fill',
      "drawbox=0:0:iw:ih:white:fill:enable='lt(t,0.4)'",
    ].join(',')
    const ffmpeg = (...args: string[]) =>
      execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { timeout: 20_000 })
    ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'color=black:size=1920x1080:rate=25:duration=1.6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.6',
      '-vf',
      chart,
      '-c:v',
      'libx264',
      '-threads',
      '2',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      landscape
    )
    ffmpeg(
      '-i',
      landscape,
      '-vf',
      'transpose=cclock',
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      '-preset',
      'ultrafast',
      portrait
    )
    // Newer FFmpeg builds no longer convert the rotate tag into a display matrix.
    if (ffmpeg('-h', 'long').includes('-display_rotation')) {
      ffmpeg('-display_rotation:v:0', '90', '-i', landscape, '-c', 'copy', rotated)
    } else {
      ffmpeg('-i', landscape, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', rotated)
    }
    const horizontal = {
      format: '16:9',
      sourceWidth: 1920,
      sourceHeight: 1080,
      x: 240,
      y: 180,
      width: 960,
      height: 540,
    }
    const vertical = {
      format: '9:16',
      sourceWidth: 1080,
      sourceHeight: 1920,
      x: 180,
      y: 720,
      width: 540,
      height: 960,
    }
    const red = [255, 0, 0]
    const blue = [0, 0, 255]
    const green = [0, 255, 0]
    const yellow = [255, 255, 0]
    let draft: Video | undefined
    for (const { path, crop, corners, startMs } of [
      { path: landscape, crop: horizontal, corners: [red, blue, green, yellow], startMs: 480 },
      { path: portrait, crop: vertical, corners: [blue, yellow, red, green], startMs: 0 },
      {
        path: rotated,
        crop: { ...vertical, format: 'original' },
        corners: [blue, yellow, red, green],
        startMs: 480,
      },
    ]) {
      const sourceBytes = await readFile(path)
      const filePath = 'test-fixtures/' + randomUUID() + '.mp4'
      await videoDisk(false).put(filePath, sourceBytes, { contentType: 'video/mp4' })
      const chartVideo = await Video.create({
        userId: privateSource.userId,
        title: 'Mire de test',
        filePath,
        isPublished: true,
        uploadDate: DateTime.now(),
        skipAutoTranscription: false,
      })
      const payload = { title: 'Cadre intérieur', startMs, endMs: 1600, coverMs: 800, crop }
      const key = randomUUID()
      const accepted = await memberSession.submit(chartVideo, payload, key)
      assert.equal(accepted.status, 202, await accepted.clone().text())
      const { id } = (await accepted.json()) as Remix
      const ready = await waitFor(id, 'ready')
      const row = await db.from('video_remixes').where('id', id).first()
      assert.deepEqual(row.crop, crop)
      assert.equal(row.cover_ms, 800)
      const replay = await memberSession.submit(chartVideo, payload, key)
      assert.equal(((await replay.json()) as Remix).videoId, ready.videoId)
      const coverConflict = await memberSession.submit(
        chartVideo,
        { ...payload, coverMs: 801 },
        key
      )
      const cropConflict = await memberSession.submit(
        chartVideo,
        { ...payload, crop: { ...crop, x: crop.x + 2 } },
        key
      )
      assert.equal(coverConflict.status, 409)
      assert.equal(cropConflict.status, 409)
      draft = await Video.findOrFail(ready.videoId!)
      assert.isFalse(draft.isPublished)
      assert.equal(draft.remixedFromVideoId, chartVideo.id)
      const url = '/api/v1/videos/' + draft.id + '/media'
      const denied = await ownerSession.request(url)
      assert.equal(denied.status, 404)
      const served = await memberSession.request(url)
      assert.equal(served.status, 200)
      const rendered = Buffer.from(await served.arrayBuffer())
      const downloaded = await memberSession.request('/videos/' + draft.id + '/download')
      assert.equal(downloaded.status, 200)
      assert.isTrue(rendered.equals(Buffer.from(await downloaded.arrayBuffer())))
      const output = join(fixtureDir, id + '.mp4')
      const { streams } = await inspectStreams(rendered, output)
      const video = streams.find((s) => s.codec_type === 'video')!
      assert.deepEqual([video.width, video.height], [crop.width, crop.height])
      assert.closeTo(Number(video.duration), (1600 - startMs) / 1000, 0.045)
      const audio = streams.find((s) => s.codec_type === 'audio')
      if (path === portrait) assert.isUndefined(audio)
      else {
        assert.equal(audio?.codec_name, 'aac')
        assert.closeTo(Number(audio?.duration), Number(video.duration), 0.045)
      }
      const frame = ffmpeg(
        '-ss',
        startMs ? '0' : '0.5',
        '-i',
        output,
        '-frames:v',
        '1',
        '-vf',
        'scale=32:32',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1'
      )
      for (const [i, offset] of [0, 31, 31 * 32, 32 * 32 - 1].entries()) {
        for (const [channel, expected] of corners[i].entries()) {
          assert.closeTo(frame[3 * offset + channel], expected, 18, path + ' corner ' + i)
        }
      }
      assert.isTrue(sourceBytes.equals(await videoDisk(false).getBytes(filePath)))
    }
    for (const crop of [
      { format: '1:1', sourceWidth: 540, sourceHeight: 960, x: 80, y: 90, width: 160, height: 160 },
      {
        format: 'free',
        sourceWidth: 540,
        sourceHeight: 960,
        x: 55,
        y: 65,
        width: 182,
        height: 246,
      },
    ]) {
      const response = await memberSession.submit(draft!, {
        title: 'Remix de remix',
        startMs: 0,
        endMs: 500,
        crop,
      })
      const nested = await waitFor(((await response.json()) as Remix).id, 'ready')
      const video = await Video.findOrFail(nested.videoId!)
      assert.equal(video.remixedFromVideoId, draft!.id)
      assert.isFalse(video.isPublished)
      const bytes = Buffer.from(await videoDisk(true).getBytes(video.filePath))
      const { streams } = await inspectStreams(bytes, join(fixtureDir, video.id + '.mp4'))
      const stream = streams.find((s) => s.codec_type === 'video')
      assert.deepEqual([stream?.width, stream?.height], [crop.width, crop.height])
      assert.deepEqual([...new Set(colors(bytes))], ['blue'])
    }
  }).timeout(120_000)

  test('uses the absolute cover time on the cropped private clip', async ({ assert }) => {
    // At 1.7s the source is red. Both the clip midpoint and 1.7s into the clip are blue.
    const response = await ownerSession.submit(privateSource, {
      title: 'Couverture rouge',
      startMs: 1000,
      endMs: 3600,
      coverMs: 1700,
      crop: {
        format: '1:1',
        sourceWidth: 160,
        sourceHeight: 120,
        x: 10,
        y: 12,
        width: 80,
        height: 80,
      },
    })
    assert.equal(response.status, 202)
    const ready = await waitFor(((await response.json()) as Remix).id, 'ready', ownerSession)
    const clip = await Video.findOrFail(ready.videoId!)
    assert.match(clip.thumbnailPath!, /^thumbnails\/remixes\//)
    const poster = await ownerSession.request('/api/v1/videos/' + clip.id + '/thumbnail')
    assert.equal(poster.status, 200)
    assert.deepEqual(colors(Buffer.from(await poster.arrayBuffer())), ['red'])
    assert.isFalse(clip.isPublished)
    const thumbnail = await videoDisk(true).getBytes(clip.thumbnailPath!)
    assert.deepEqual(colors(Buffer.from(thumbnail)), ['red'])
  }).timeout(30_000)

  const square = {
    format: '1:1',
    sourceWidth: 160,
    sourceHeight: 120,
    x: 40,
    y: 20,
    width: 80,
    height: 80,
  }

  async function editFixture() {
    const owner = await User.create({ email: randomUUID() + '@example.invalid', password })
    const author = new Session()
    await author.login(owner)
    const filePath = 'test-fixtures/' + randomUUID() + '.mp4'
    await videoDisk(false).put(filePath, originalBytes, { contentType: 'video/mp4' })
    const video = await Video.create({
      userId: owner.id,
      title: 'Source à recadrer',
      thumbnailPath: null,
      filePath,
      isPublished: true,
      uploadDate: DateTime.now(),
      durationSeconds: 4,
      likeCount: 7,
      viewCount: 42,
      skipAutoTranscription: false,
    })
    await completeVideoMedia(video, { thumbnail: true, duration: false })
    await video.refresh()
    const url = '/api/v1/videos/' + video.id
    const details = async (session: Session) => {
      const response = await session.request(url + '/details')
      if (!response.ok) throw new Error('Edit details HTTP ' + response.status)
      return (await response.json()) as {
        canEditVideo: boolean
        mediaVersion: string
        coverVersion: string
        video: { filePath: string; thumbnailPath: string }
      }
    }
    return { author, video, url, details }
  }

  test('changes only the cover and preserves the exact file, transcript and chosen frame', async ({
    assert,
  }) => {
    const { author, video, url, details } = await editFixture()
    const before = await details(author)
    const endpoint = url + '/cover'
    const payload = { coverVersion: before.coverVersion, coverMs: 500, endMs: 4000 }
    const revision = await VideoTranscription.create({
      videoId: video.id,
      revisionNumber: 1,
      status: TranscriptionStatus.IMPORTED,
      transcriptionText: 'Sans changement',
      language: 'fr',
      isCurrent: true,
      pointsAwarded: 0,
      generatedAt: DateTime.now(),
    })
    const post = (session: Session, body: object, key = randomUUID()) =>
      session.request(endpoint, { method: 'POST', payload: body, key })
    const denied = await post(memberSession, payload)
    assert.equal(denied.status, 403)
    const csrf = await author.request(endpoint, {
      method: 'POST',
      payload,
      key: randomUUID(),
      skipCsrf: true,
    })
    assert.equal(csrf.status, 419)
    const outside = await post(author, { ...payload, coverMs: 4000 })
    assert.equal(outside.status, 422)
    const key = randomUUID()
    const accepted = await post(author, payload, key)
    assert.equal(accepted.status, 202)
    const { id } = (await accepted.json()) as Remix
    const ready = await waitFor(id, 'ready', author, 'video-edits')
    assert.equal(ready.videoId, video.id)
    const replay = await post(author, payload, key)
    assert.deepEqual(await replay.json(), ready)
    const stale = await post(author, { ...payload, coverMs: 2500 })
    assert.equal(stale.status, 409)
    const after = await details(author)
    assert.equal(after.mediaVersion, before.mediaVersion)
    assert.equal(after.video.filePath, before.video.filePath)
    assert.notEqual(after.coverVersion, before.coverVersion)
    assert.notEqual(after.video.thumbnailPath, before.video.thumbnailPath)
    const poster = await author.request(after.video.thumbnailPath)
    assert.deepEqual(colors(Buffer.from(await poster.arrayBuffer())), ['red'])
    const saved = await Video.findOrFail(video.id)
    assert.equal(saved.filePath, video.filePath)
    assert.equal(saved.durationSeconds, video.durationSeconds)
    const disk = videoDisk(false)
    assert.isTrue(originalBytes.equals(await disk.getBytes(saved.filePath)))
    assert.isFalse(await disk.exists(video.thumbnailPath!))
    const row = await db.from('video_edits').where('id', id).first()
    assert.isTrue(row.cover_only)
    assert.equal(row.output_path, video.filePath)
    assert.equal(row.cover_ms, 500)
    const revisions = await db.from('video_transcriptions').where('video_id', video.id)
    assert.deepEqual(
      revisions.map((r) => r.id),
      [revision.id]
    )
    assert.isTrue(revisions[0].is_current)
    const regenerated = await completeVideoMedia(saved, { thumbnail: false, duration: false }, true)
    assert.isFalse(regenerated.thumbnail)
    await disk.delete(saved.thumbnailPath!)
    await completeVideoMedia(saved, { thumbnail: true, duration: false })
    await saved.refresh()
    assert.deepEqual(colors(Buffer.from(await disk.getBytes(saved.thumbnailPath!))), ['red'])
  }).timeout(60_000)

  test('replaces the original media and cover once without creating a remix', async ({
    assert,
  }) => {
    const { author, video, url, details } = await editFixture()
    const excluded = 'Goyave hors champ.'
    const retained = 'Mangue retenue.'
    const revision = await VideoTranscription.create({
      videoId: video.id,
      revisionNumber: 1,
      status: TranscriptionStatus.IMPORTED,
      transcriptionText: excluded + ' ' + retained,
      language: 'fr',
      segmentsJson: JSON.stringify([
        { start: 0.1, end: 1, text: excluded },
        { start: 1.3, end: 3.3, text: retained },
      ]),
      isCurrent: true,
      generatedAt: DateTime.now(),
    })
    const found = async (q: string) => {
      const match = await memberSession.request('/api/v1/search?' + new URLSearchParams({ q }))
      assert.equal(match.status, 200)
      const { data } = (await match.json()) as { data: { id: string }[] }
      return data.some((entry) => entry.id === video.id)
    }
    assert.isTrue(await found('Goyave'))
    const original = await details(author)
    assert.isTrue(original.canEditVideo)
    assert.isString(original.mediaVersion)
    const inventory = async () => ({
      videos: await db.from('videos').select('id').orderBy('id'),
      remixes: await db.from('video_remixes').select('id').orderBy('id'),
    })
    const childResponse = await memberSession.submit(video, {
      title: 'Version antérieure',
      startMs: 0,
      endMs: 1000,
    })
    assert.equal(childResponse.status, 202)
    const childJob = (await childResponse.json()) as Remix
    const child = await waitFor(childJob.id, 'ready')
    const childMedia = async () => {
      const response = await memberSession.request('/api/v1/videos/' + child.videoId + '/media')
      assert.equal(response.status, 200)
      return Buffer.from(await response.arrayBuffer())
    }
    const before = await childMedia()
    const initial = await inventory()
    const payload = {
      mediaVersion: original.mediaVersion,
      startMs: 1200,
      endMs: 3600,
      coverMs: 1500,
      crop: square,
    }
    const key = randomUUID()
    const submit = (session: Session, token = key) =>
      session.request(url + '/edits', { method: 'POST', payload, key: token })
    const ordinary = await details(memberSession)
    assert.isFalse(ordinary.canEditVideo)
    const forbidden = await submit(memberSession)
    assert.equal(forbidden.status, 403)
    const csrf = await author.request(url + '/edits', {
      method: 'POST',
      payload,
      key,
      skipCsrf: true,
    })
    assert.include([302, 419], csrf.status)
    const accepted = await submit(author)
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const { id } = (await accepted.json()) as Remix
    const denied = await memberSession.status(id, 'video-edits')
    assert.equal(denied.status, 404)
    const ready = await waitFor(id, 'ready', author, 'video-edits')
    assert.equal(ready.videoId, video.id)
    const replay = await submit(author)
    assert.equal(replay.status, 202)
    assert.deepEqual(await replay.json(), ready)
    const stale = await submit(author, randomUUID())
    assert.equal(stale.status, 409)
    const current = await details(author)
    assert.notEqual(current.mediaVersion, original.mediaVersion)
    assert.equal(original.video.filePath, url + '/media')
    assert.equal(current.video.filePath, url + '/media?v=' + current.mediaVersion)
    assert.equal(current.video.thumbnailPath, url + '/thumbnail?v=' + current.mediaVersion)
    assert.deepEqual(await inventory(), initial)
    const descendant = await Video.findOrFail(child.videoId!)
    assert.equal(descendant.remixedFromVideoId, video.id)
    assert.isTrue(before.equals(await childMedia()))
    const transcription = await memberSession.request(url + '/transcription')
    assert.equal(transcription.status, 200)
    const { data } = (await transcription.json()) as { data: { text: string; segments: unknown[] } }
    assert.equal(data.text, retained)
    assert.deepEqual(data.segments, [{ start: 0.1, end: 2.1, text: retained }])
    await revision.refresh()
    assert.isFalse(revision.isCurrent)
    assert.equal(revision.transcriptionText, excluded + ' ' + retained)
    assert.isFalse(await found('Goyave'))
    assert.isTrue(await found('Mangue'))
    const saved = await Video.findOrFail(video.id)
    assert.notEqual(saved.filePath, video.filePath)
    assert.notEqual(saved.thumbnailPath, video.thumbnailPath)
    assert.equal(saved.userId, video.userId)
    assert.equal(saved.title, video.title)
    assert.isNull(saved.remixedFromVideoId)
    assert.isTrue(saved.isPublished)
    assert.equal(saved.likeCount, 7)
    assert.equal(saved.viewCount, 42)
    const media = await memberSession.request(current.video.filePath)
    assert.equal(media.status, 200)
    const bytes = Buffer.from(await media.arrayBuffer())
    const { streams } = await inspectStreams(bytes, join(fixtureDir, id + '.mp4'))
    const stream = streams.find((s) => s.codec_type === 'video')!
    assert.deepEqual([stream.width, stream.height], [80, 80])
    assert.closeTo(Number(stream.duration), 2.4, 0.05)
    assert.closeTo(colors(bytes).indexOf('blue'), 20, 1)
    // The chosen frame is red; the midpoint of the new clip is blue.
    const cover = await memberSession.request(current.video.thumbnailPath)
    assert.equal(cover.status, 200)
    assert.deepEqual(colors(Buffer.from(await cover.arrayBuffer())), ['red'])
  }).timeout(60_000)

  test('keeps the corrected revision for a full-length recrop', async ({ assert }) => {
    const { author, video, url, details } = await editFixture()
    const corrected = await VideoTranscription.create({
      videoId: video.id,
      revisionNumber: 1,
      status: TranscriptionStatus.COMMUNITY_CORRECTED,
      transcriptionText: 'Mi sa man di’w !',
      correctedByUserId: video.userId,
      language: 'fr',
      isCurrent: true,
      generatedAt: DateTime.now(),
      correctedAt: DateTime.now(),
    })
    const { mediaVersion } = await details(author)
    const accepted = await author.request(url + '/edits', {
      method: 'POST',
      key: randomUUID(),
      payload: { mediaVersion, startMs: 0, endMs: 4000, crop: square },
    })
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const { id } = (await accepted.json()) as Remix
    await waitFor(id, 'ready', author, 'video-edits')
    const result = await details(author)
    assert.notEqual(result.mediaVersion, mediaVersion)
    const current = await VideoTranscription.query()
      .where({ videoId: video.id, isCurrent: true })
      .firstOrFail()
    assert.equal(current.id, corrected.id)
    assert.equal(current.transcriptionText, corrected.transcriptionText)
    assert.equal(current.correctedByUserId, corrected.correctedByUserId)
    assert.equal(current.status, TranscriptionStatus.COMMUNITY_CORRECTED)
  }).timeout(60_000)

  test('allows admin edits only on published videos and retains media on render failure', async ({
    assert,
  }) => {
    const admin = new Session()
    await admin.login(
      await User.create({ email: randomUUID() + '@example.invalid', password, isAdmin: true })
    )
    const { author, video, url, details } = await editFixture()
    const original = await details(admin)
    assert.isTrue(original.canEditVideo)
    const payload = {
      mediaVersion: original.mediaVersion,
      startMs: 0,
      endMs: 1000,
      // Valid square but incorrect source dimensions, detectable only by the worker.
      crop: { ...square, sourceWidth: 320, sourceHeight: 240 },
    }
    const submit = (path: string) =>
      admin.request(path + '/edits', { method: 'POST', key: randomUUID(), payload })
    const hidden = await submit('/api/v1/videos/' + privateSource.id)
    assert.equal(hidden.status, 404)
    const accepted = await submit(url)
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const { id } = (await accepted.json()) as Remix
    const failed = await waitFor(id, 'failed', admin, 'video-edits')
    assert.isString(failed.error)
    assert.isNotEmpty(failed.error)
    assert.deepEqual(await details(admin), original)
    const saved = await Video.findOrFail(video.id)
    assert.equal(saved.filePath, video.filePath)
    assert.equal(saved.thumbnailPath, video.thumbnailPath)
    const media = await author.request(url + '/media')
    assert.isTrue(originalBytes.equals(Buffer.from(await media.arrayBuffer())))
    const cover = await author.request(url + '/thumbnail')
    assert.equal(cover.status, 200)
  }).timeout(60_000)

  test('seeds the same private cropped example once', async ({ assert }) => {
    await new MemePreviewSeeder(db.connection()).run()
    const seeder = new RemixSeeder(db.connection())
    await seeder.run()
    await seeder.run()
    const owner = await User.findByOrFail('email', 'seed@memebank.invalid')
    const query = () => db.from('video_remixes').where('requester_id', owner.id)
    for (let attempt = 0; attempt < 60; attempt++) {
      const row = await query().first()
      if (row?.status === 'ready' || row?.status === 'failed') break
      await sleep(250)
    }
    const rows = await query()
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].status, 'ready', rows[0].error)
    const draft = await Video.findOrFail(rows[0].video_id)
    const original = await Video.findOrFail(rows[0].source_video_id)
    assert.equal(draft.region, original.region)
    const draftPersons = await draft.related('persons').query().firstOrFail()
    assert.equal(draftPersons.name, 'Invité de démonstration')
    const draftCategories = await draft.related('categories').query().firstOrFail()
    assert.equal(draftCategories.slug, 'interview')
    const draftTags = await draft.related('tags').query().firstOrFail()
    assert.equal(draftTags.slug, 'le-carbet')
    assert.isFalse(draft.isPublished)
    const denied = await memberSession.request('/api/v1/videos/' + draft.id + '/media')
    assert.equal(denied.status, 404)
  }).timeout(30_000)
})
