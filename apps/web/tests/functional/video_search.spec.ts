import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { DateTime } from 'luxon'
import User from '#models/user'
import Video from '#models/video'
import VideoTranscription, { TranscriptionStatus } from '#models/video_transcription'
import Person from '#models/person'
import Category from '#models/category'

const origin = 'http://127.0.0.1:46358'
const password = randomUUID()
const endpoint = origin + '/api/v1/search'

async function login(user: User) {
  const cookies = new Map<string, string>()
  function collect(response: Response) {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      const separator = pair.indexOf('=')
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
  }
  const cookie = () => [...cookies].map(([key, value]) => key + '=' + value).join('; ')
  collect(await fetch(origin + '/login', { headers: { 'x-inertia': 'true' } }))
  const response = await fetch(origin + '/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cookie': cookie(),
      'x-xsrf-token': decodeURIComponent(cookies.get('XSRF-TOKEN') ?? ''),
    },
    body: JSON.stringify({ email: user.email, password }),
    redirect: 'manual',
  })
  if (response.status !== 302 || response.headers.get('location')?.includes('error')) {
    throw new Error('Échec de connexion du compte de test, HTTP ' + response.status)
  }
  collect(response)
  return { cookie: cookie() }
}

type Result = {
  id: string
  title: string
  filePath: string
  isPublished: boolean
  match?: { text: string; startMs: number | null }
}

async function search(params: Record<string, string>, headers: Record<string, string>) {
  const response = await fetch(endpoint + '?' + new URLSearchParams(params), { headers })
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + (await response.text()))
  return (await response.json()) as {
    data: Result[]
    meta: { total: number; currentPage: number; lastPage: number }
  }
}

const ids = (results: Result[]) => results.map(({ id }) => id)

async function resultIds(params: Record<string, string>, headers: Record<string, string>) {
  const { data } = await search(params, headers)
  return ids(data)
}

async function video(user: User, title: string, extra: Partial<Video> = {}) {
  return Video.create({
    title,
    userId: user.id,
    uploadDate: DateTime.now(),
    filePath: 'fixtures/' + randomUUID() + '.mp4',
    isPublished: true,
    skipAutoTranscription: true,
    durationSeconds: 8,
    region: 'guadeloupe',
    ...extra,
  })
}

async function transcribe(item: Video, text: string, extra: Partial<VideoTranscription> = {}) {
  return VideoTranscription.create({
    videoId: item.id,
    transcriptionText: text,
    generatedAt: DateTime.now(),
    status: TranscriptionStatus.IMPORTED,
    isCurrent: true,
    ...extra,
  })
}

test.group('Recherche — HTTP et PostgreSQL isolés', (group) => {
  if (process.env.MEMEBANK_SEARCH_TESTS !== '1') {
    test('requires a disposable PostgreSQL database').skip()
    return
  }

  let author: User
  let other: User
  let owner: Record<string, string>
  let member: Record<string, string>
  let token: Record<string, string>
  let original: Video
  let exact: Video
  let draft: Video
  let person: Person
  let guest: Person
  const phrase = 'Misié, zòt sé dòktè ?'

  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_PORT !== '46355' ||
      process.env.DB_DATABASE !== 'memebank_search_fixture' ||
      process.env.PORT !== '46358' ||
      (await db.connection().schema.hasTable('users'))
    ) {
      throw new Error('Use a fresh disposable PostgreSQL search fixture')
    }
    const migrations = new MigrationRunner(db, app, { direction: 'up' })
    await migrations.run()
    if (migrations.error) throw migrations.error

    author = await User.create({ email: 'author@example.invalid', password })
    other = await User.create({ email: 'other@example.invalid', password })
    owner = await login(author)
    member = await login(other)
    const read = await User.catalogTokens.create(author, ['video:read'])
    token = { Authorization: 'Bearer ' + read.value!.release() }

    original = await video(author, 'A pa le\u0300 a’y', {
      description: 'Un café à Cayenne',
      viewCount: 93,
      createdAt: DateTime.utc(2025, 1, 1),
    })
    await transcribe(original, 'Révision obsolète', { isCurrent: false })
    await transcribe(original, 'Un voyou. ' + phrase, {
      revisionNumber: 2,
      segmentsJson: JSON.stringify([
        { start: 0, end: 1, text: 'Un voyou.' },
        { start: 1.375, end: 3, text: phrase },
      ]),
    })
    exact = await video(other, 'Dokte', {
      region: 'guyane',
      likeCount: 8,
      createdAt: DateTime.utc(2024, 1, 1),
    })
    draft = await video(author, 'Dòktè invisible', { isPublished: false })
    person = await Person.create({ name: 'Élodie D’Anjou' })
    guest = await Person.create({ name: 'Invité surprise' })
    await original.related('persons').attach([person.id, guest.id])
    await exact.related('persons').attach([person.id])
    const category = await Category.create({ name: 'Réactions drôles', slug: 'reactions' })
    await db.table('video_categories').insert({
      id: randomUUID(),
      video_id: original.id,
      category_id: category.id,
      created_at: new Date(),
    })
  })

  test('retrouve la bonne graphie et les seuls repères de la transcription courante', async ({
    assert,
  }) => {
    for (const q of ['misié', 'MISIE', 'zot', 'ZÒT', 'zot   se\u00a0dokte', 'dòktè ?']) {
      const { data } = await search({ q }, member)
      assert.deepEqual(ids(data), [original.id], q)
      assert.deepEqual(data[0].match, { text: 'Un voyou. ' + phrase, startMs: 1375 })
    }
    for (const q of [
      "a pa le a'y",
      'a pa le a y',
      'a pa le ay',
      'a pa le a ’ y',
      'cafe a cayenne',
      'elodie danjou',
      'reactions droles',
    ]) {
      const { data } = await search({ q }, token)
      assert.include(ids(data), original.id, q)
      assert.isNull(data[0].match?.startMs)
    }
    for (const q of [
      'obsolete',
      'misié dòktè',
      'voyouzot',
      'anjou invite',
      '%',
      '_',
      'invisible',
    ]) {
      assert.deepEqual(await resultIds({ q }, token), [], q)
    }
  })

  test('favorise le texte exact par défaut et conserve les tris, les filtres et la pagination', async ({
    assert,
  }) => {
    const q = 'dokte'
    const first = await search({ q, limit: '1' }, member)
    assert.deepEqual(ids(first.data), [exact.id])
    assert.equal(first.meta.total, 2)
    assert.equal(first.meta.lastPage, 2)
    assert.deepEqual(await resultIds({ q, limit: '1', page: '2' }, member), [original.id])
    for (const sortBy of ['newest', 'views']) {
      assert.deepEqual(await resultIds({ q, sortBy }, member), [original.id, exact.id])
    }
    for (const sortBy of ['oldest', 'likes']) {
      assert.deepEqual(await resultIds({ q, sortBy }, member), [exact.id, original.id])
    }
    const filters = {
      q,
      region: 'guadeloupe',
      since: '2025-01-01',
      minViews: '93',
      personId: person.id + ',' + guest.id,
    }
    assert.deepEqual(await resultIds(filters, member), [original.id])
    assert.deepEqual(await resultIds({ ...filters, minViews: '94' }, member), [])
    assert.deepEqual(await resultIds({ q, personId: guest.id, region: 'guyane' }, member), [])
  })

  test('refuse les accès anonymes et hors périmètre, conserve les imports personnels', async ({
    assert,
  }) => {
    const invalid = await User.catalogTokens.create(author, ['video:upload'])
    for (const value of ['', 'mbr_invalid', invalid.value!.release()]) {
      const response = await fetch(endpoint, { headers: { Authorization: 'Bearer ' + value } })
      assert.equal(response.status, 401)
    }
    const params = { videoIds: [original.id, draft.id].join(','), includeOwnImports: '1' }
    for (const headers of [member, token]) {
      const { data } = await search(params, headers)
      assert.deepEqual(ids(data), [original.id])
      assert.notProperty(data[0], 'match')
    }
    assert.include(await resultIds(params, owner), draft.id)
    for (const query of ['page=0', 'limit=-1', 'q=%00', 'personId=invalid', 'videoIds=invalid']) {
      const response = await fetch(endpoint + '?' + query, { headers: token })
      assert.equal(response.status, 400, query)
    }
  })
})
