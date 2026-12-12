import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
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
  isRemix: boolean
  family?: { count: number }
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
  let root: Video
  let child: Video
  let sibling: Video
  let excerpt: Video
  let privateRemix: Video
  let secondRoot: Video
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

    root = await video(author, 'Festival original', {
      skipAutoTranscription: false,
      filePath: 'videos/899f3dd4-6a85-4886-9995-263b4c86e67e.mp4',
      viewCount: 100,
      createdAt: DateTime.utc(2025, 2, 1),
    })
    child = await video(other, 'Festival première branche', {
      remixedFromVideoId: root.id,
      durationSeconds: 5,
      viewCount: 50,
      createdAt: DateTime.utc(2025, 2, 2),
    })
    sibling = await video(author, 'Festival autre branche', {
      remixedFromVideoId: root.id,
      region: 'martinique',
      likeCount: 13,
      createdAt: DateTime.utc(2025, 2, 3),
    })
    excerpt = await video(author, 'Festival court', {
      skipAutoTranscription: false,
      filePath: 'videos/9772f8cb-d666-4a2e-8a5a-c2ae53559850.mp4',
      remixedFromVideoId: child.id,
      durationSeconds: 2,
      viewCount: 8,
      createdAt: DateTime.utc(2025, 2, 4),
    })
    privateRemix = await video(author, 'Festival confidentiel', {
      remixedFromVideoId: child.id,
      isPublished: false,
      durationSeconds: 1,
    })
    secondRoot = await video(other, 'Festival voisin', {
      viewCount: 22,
      likeCount: 4,
      createdAt: DateTime.utc(2025, 2, 5),
    })
    await transcribe(root, 'Avant, sa pété. Après.')
    await transcribe(child, 'Avant, sa pété.')
    await transcribe(excerpt, 'Sa pété.')
    await transcribe(privateRemix, 'Sa pété. Inédit.')
    await transcribe(secondRoot, 'Sa pété aussi.')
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

  test('groupe les versions visibles avant pagination et trie les représentants', async ({
    assert,
  }) => {
    const params = { q: 'sa pete', groupFamilies: '1', sortBy: 'views', limit: '1' }
    for (const headers of [member, owner, token]) {
      const first = await search(params, headers)
      const second = await search({ ...params, page: '2' }, headers)
      assert.equal(first.meta.total, 2)
      assert.equal(first.meta.lastPage, 2)
      assert.deepEqual(ids(first.data), [secondRoot.id])
      assert.deepEqual(first.data[0].family, { count: 1 })
      assert.isFalse(first.data[0].isRemix)
      assert.deepEqual(ids(second.data), [excerpt.id])
      assert.deepEqual(second.data[0].match, { text: 'Sa pété.', startMs: null })
      assert.isTrue(second.data[0].isRemix)
      assert.deepEqual(second.data[0].family, { count: 4 })
      assert.equal(second.data[0].filePath, '/api/v1/videos/' + excerpt.id + '/media')
      assert.notInclude(JSON.stringify(second), privateRemix.id)
      assert.notInclude(JSON.stringify(second), privateRemix.title)
    }
    const limited = await search({ ...params, minViews: '40' }, token)
    assert.deepEqual(ids(limited.data), [child.id])
    assert.equal(limited.meta.total, 1)
    assert.deepEqual(limited.data[0].family, { count: 4 })
    const branch = await search({ q: 'Festival', region: 'martinique', groupFamilies: '1' }, member)
    assert.deepEqual(ids(branch.data), [sibling.id])
    assert.deepEqual(branch.data[0].family, { count: 4 })
    const words = await search({ q: 'apres', groupFamilies: '1' }, token)
    assert.deepEqual(ids(words.data), [root.id])
    assert.deepEqual(
      await resultIds(
        { q: 'sa pete', groupFamilies: '1', mode: 'originals', sortBy: 'oldest' },
        member
      ),
      [root.id, secondRoot.id]
    )
    assert.deepEqual(
      await resultIds({ q: 'sa pete', groupFamilies: '1', mode: 'remixes' }, token),
      [excerpt.id]
    )
  })

  test('préserve les versions individuelles et les identifiants directs', async ({ assert }) => {
    const q = 'festival'
    const flat = await search({ q, sortBy: 'oldest', limit: '2' }, token)
    assert.equal(flat.meta.total, 5)
    assert.equal(flat.meta.lastPage, 3)
    assert.deepEqual(ids(flat.data), [root.id, child.id])
    assert.notProperty(flat.data[0], 'family')
    const videoIds = [root.id, child.id, sibling.id, excerpt.id, privateRemix.id].join(',')
    const recent = await search({ videoIds, groupFamilies: '1', sortBy: 'oldest' }, token)
    assert.deepEqual(ids(recent.data), [root.id, child.id, sibling.id, excerpt.id])
    assert.notProperty(recent.data[0], 'family')
    assert.deepEqual(await resultIds({ q, mode: 'remixes', sortBy: 'likes', limit: '1' }, token), [
      sibling.id,
    ])
    const plain = await search({ groupFamilies: '1', sortBy: 'views', limit: '1' }, member)
    assert.deepEqual(ids(plain.data), [root.id])
    assert.deepEqual(plain.data[0].family, { count: 4 })
  })

  test('sert les octets du bon média au jeton de lecture et refuse les brouillons', async ({
    assert,
  }) => {
    const { data } = await search({ videoIds: [root.id, excerpt.id].join(',') }, token)
    assert.lengthOf(data, 2)
    for (const version of [root, excerpt]) {
      const row = data.find((item) => item.id === version.id)!
      const media = await fetch(origin + row.filePath, { headers: token })
      assert.equal(media.status, 200)
      const fixture = await readFile(app.makePath('resources/seed/memes', version.filePath))
      assert.isTrue(Buffer.from(await media.arrayBuffer()).equals(fixture))
    }
    for (const headers of [member, token]) {
      const media = await fetch(origin + '/api/v1/videos/' + privateRemix.id + '/media', {
        headers,
      })
      assert.equal(media.status, 404)
    }
  })

  test('isole les créations personnelles et refuse le mode privé aux jetons', async ({
    assert,
  }) => {
    const params = { q: 'festival', mode: 'mine', sortBy: 'oldest' }
    assert.deepEqual(await resultIds(params, owner), [
      root.id,
      sibling.id,
      excerpt.id,
      privateRemix.id,
    ])
    assert.deepEqual(await resultIds(params, member), [child.id, secondRoot.id])
    const personal = await search({ ...params, q: 'inedit', groupFamilies: '1' }, owner)
    assert.deepEqual(ids(personal.data), [privateRemix.id])
    assert.deepEqual(personal.data[0].family, { count: 5 })
    assert.deepEqual(await resultIds({ ...params, q: 'inedit', groupFamilies: '1' }, member), [])
    for (const headers of [owner, member, token]) {
      const shared = await search({ mode: 'all', q: 'inedit', includeOwnImports: '1' }, headers)
      assert.deepEqual(shared.data, [])
      assert.equal(shared.meta.total, 0)
    }
    const forbidden = await fetch(endpoint + '?mode=mine&includeOwnImports=1', { headers: token })
    assert.equal(forbidden.status, 403)
    for (const query of ['mode=bad', 'mode=mine&mode=all', 'groupFamilies=true']) {
      const response = await fetch(endpoint + '?' + query, { headers: token })
      assert.equal(response.status, 400)
    }
  })

  test('un parent privé ne relie pas deux branches visibles et ne laisse aucune donnée', async ({
    assert,
  }) => {
    const hidden = await video(author, 'Parent secret', { isPublished: false })
    const left = await video(other, 'Enfant A', { remixedFromVideoId: hidden.id })
    const right = await video(other, 'Enfant B', { remixedFromVideoId: hidden.id })
    for (const headers of [member, token]) {
      const response = await search({ q: 'enfant', groupFamilies: '1' }, headers)
      assert.sameMembers(ids(response.data), [left.id, right.id])
      for (const item of response.data) assert.deepEqual(item.family, { count: 1 })
      assert.notInclude(JSON.stringify(response), hidden.id)
      assert.notInclude(JSON.stringify(response), hidden.title)
    }
  })

  test('actualise le passage, le représentant et le nombre après correction et retrait', async ({
    assert,
  }) => {
    const source = await video(author, 'Séquence de test')
    const remix = await video(other, 'Micro-extrait', { remixedFromVideoId: source.id })
    await transcribe(source, 'An nou ay.')
    const revision = await transcribe(remix, 'An nou ay.')
    const params = { q: 'an nou ay', groupFamilies: '1' }
    const before = await search(params, token)
    assert.deepEqual(ids(before.data), [remix.id])
    assert.deepEqual(before.data[0].family, { count: 2 })

    await revision.merge({ isCurrent: false }).save()
    await transcribe(remix, 'Mèsi anpil.', { revisionNumber: 2 })
    assert.deepEqual(await resultIds(params, token), [source.id])
    const corrected = await search({ ...params, q: 'mesi anpil' }, token)
    assert.deepEqual(ids(corrected.data), [remix.id])
    assert.deepEqual(corrected.data[0].match, { text: 'Mèsi anpil.', startMs: null })

    await remix.merge({ isPublished: false }).save()
    const after = await search(params, token)
    assert.deepEqual(after.data[0].family, { count: 1 })
    assert.deepEqual(await resultIds({ videoIds: remix.id }, token), [])
    assert.deepEqual(await resultIds({ q: 'mesi anpil' }, owner), [])
    assert.deepEqual(await resultIds({ q: 'mesi anpil', mode: 'mine' }, member), [remix.id])
  })
})
