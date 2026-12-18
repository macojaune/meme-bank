import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const videoId = '93c4bd71-0fc7-45b9-8bff-05d2862c381d'
const bytes = Buffer.from('synthetic video upload fixture')
const cli = fileURLToPath(new URL('../upload.mjs', import.meta.url))
const transport = new URL('../fixtures/transport.mjs', import.meta.url)
const htmlSecret = randomUUID()
const testToken = randomUUID()
const uploads = []
const listings = []
let listStatus
let listBody
const sources = []
const commonsRequests = []
const commonsPage = 'https://commons.wikimedia.org/wiki/File:'
const results = new Set()
let folder
let video
let origin
let server

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'memebank-cli-test-'))
  video = join(folder, 'recette.mp4')
  await writeFile(video, bytes)
  server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://fixture.test')
    if (url.pathname === '/w/api.php') {
      commonsRequests.push({ url, headers: request.headers })
      const title = url.searchParams.get('titles')
      if (title === 'File:OversizedMetadata.webm') {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(' '.repeat(65537))
        return
      }
      const file = {
        mediatype: 'VIDEO',
        mime: 'video/webm',
        url: 'https://upload.wikimedia.org/wikipedia/commons/fixture.webm',
        size: bytes.length,
      }
      if (title === 'File:Missing.webm') file.mediatype = 'UNKNOWN'
      if (title === 'File:Large.webm') file.size = 51 * 1024 * 1024
      if (title === 'File:Truncated.webm') file.size++
      if (title === 'File:Unexpected.webm') file.url = 'https://fixtures.invalid/other.webm'
      if (title === 'File:Redirected.webm')
        file.url = 'https://upload.wikimedia.org/wikipedia/commons/redirect.webm'
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ query: { pages: [{ ns: 6, imageinfo: [file] }] } }))
      return
    }
    if (url.pathname.startsWith('/wikipedia/commons/')) {
      commonsRequests.push({ url, headers: request.headers })
      if (url.pathname.endsWith('redirect.webm')) {
        response.writeHead(302, { Location: 'https://commons.wikimedia.org/moved.webm' }).end()
      } else {
        response.writeHead(200, { 'Content-Type': 'video/webm' }).end(bytes)
      }
      return
    }
    if (request.url.startsWith('/source/')) {
      sources.push(request.headers)
      if (request.url === '/source/redirect') {
        response.writeHead(302, { Location: '/source/file' }).end()
      } else if (request.url === '/source/private') {
        response.writeHead(302, { Location: 'http://127.0.0.1/secret' }).end()
      } else if (request.url === '/source/large') {
        response.writeHead(200, { 'Content-Type': 'video/mp4' })
        response.write(Buffer.alloc(50 * 1024 * 1024))
        response.end('x')
      } else if (request.url === '/source/html') {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end(htmlSecret)
      } else {
        response.writeHead(200, { 'Content-Type': 'video/mp4' }).end(bytes)
      }
      return
    }
    if (request.url === '/api/agent/categories') {
      listings.push({ method: request.method, headers: request.headers })
      if (listStatus === 307) response.setHeader('Location', '/source/file')
      response.writeHead(listStatus, { 'Content-Type': 'application/json' }).end(listBody)
      return
    }
    if (request.url !== '/api/agent/video-import') {
      response.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = new Response(Buffer.concat(chunks), { headers: request.headers })
    const form = await body.formData()
    const file = form.get('video')
    const key = request.headers['idempotency-key']
    uploads.push({
      headers: request.headers,
      key,
      form,
      bytes: Buffer.from(await file.arrayBuffer()),
    })
    switch (key) {
      case 'disabled':
      case 'create':
      case 'unknown':
      case 'large-error':
        response.writeHead(key === 'disabled' ? 422 : 403, {
          'Content-Type': 'application/json; charset=utf-8',
        })
        response.end(
          JSON.stringify({
            error:
              key === 'disabled'
                ? 'category_disabled'
                : key === 'unknown'
                  ? htmlSecret
                  : 'category_creation_not_allowed',
            message: key === 'large-error' ? 'a'.repeat(5000) : htmlSecret,
          })
        )
        return
      case 'deny':
        response.writeHead(403).end(htmlSecret)
        return
      case 'redirect':
        response.writeHead(307, { Location: '/source/file' }).end()
        return
    }
    const replayed = results.has(key)
    results.add(key)
    response.writeHead(replayed ? 200 : 201, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify({
        videoId,
        replayed,
        isPublished: key !== 'not-published' && form.get('publish') === 'true',
        ...(key === 'queue-down' ? { processingQueued: false, secret: htmlSecret } : {}),
      })
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
})

beforeEach(() => {
  listings.length = 0
  listStatus = 200
  listBody = JSON.stringify({
    categories: [{ name: 'Carnaval' }, { name: 'Défilé' }],
    canCreateCategories: false,
  })
  uploads.length = 0
  sources.length = 0
  commonsRequests.length = 0
  results.clear()
})

after(async () => {
  if (server?.listening) {
    server.close()
    await once(server, 'close')
  }
  if (folder) await rm(folder, { recursive: true, force: true })
})

function run(args, env = {}, intercept = false) {
  const config = {
    ...process.env,
    MEMEBANK_URL: origin,
    MEMEBANK_UPLOAD_TOKEN: testToken,
    MEMEBANK_DEV_BASIC_AUTH: '',
    ...env,
  }
  if (intercept) {
    config.NODE_OPTIONS = `--import=${transport.href}`
    config.MEMEBANK_TEST_ORIGIN = origin
  }
  const command = config.MEMEBANK_TEST_BIN ?? process.execPath
  const argv = config.MEMEBANK_TEST_BIN ? args : [cli, ...args]
  return exec(command, argv, { env: config, timeout: 6000 })
}

async function expectError(args, code, env, intercept) {
  await assert.rejects(run(args, env, intercept), (failure) => {
    assert.equal(failure.code, 1)
    assert.equal(failure.stdout, '')
    assert.equal(JSON.parse(failure.stderr).error.code, code)
    assert.equal(failure.stderr.includes(testToken), false)
    assert.equal(failure.stderr.includes(htmlSecret), false)
    return true
  })
}

test('liste les catégories sans source, clé d’idempotence ni publication', async () => {
  const { stdout, stderr } = await run(['--list-categories'])
  assert.equal(stderr, '')
  assert.deepEqual(JSON.parse(stdout), {
    categories: ['Carnaval', 'Défilé'],
    canCreateCategories: false,
  })
  assert.equal(listings.length, 1)
  const [{ method, headers }] = listings
  assert.equal(method, 'GET')
  assert.equal(headers.authorization, `Bearer ${testToken}`)
  assert.equal(headers.accept, 'application/json')
  assert.equal(headers['x-memebank-upload-token'], undefined)
  assert.equal(headers['idempotency-key'], undefined)
  assert.equal(headers['content-type'], undefined)
  assert.equal(uploads.length, 0)
})

test('refuse de mélanger la liste avec une source ou des options d’import', async () => {
  for (const extra of [
    [video],
    ['--publish'],
    ['--title', 'Titre'],
    ['--category', 'Carnaval'],
    ['--person', 'Léa'],
    ['--region', 'guyane'],
    ['--description', ''],
    ['--name', 'Titre'],
    ['--transcript-file', 'absent'],
    ['--transcript', 'texte'],
    ['--idempotency-key', 'abc'],
  ]) {
    await expectError(['--list-categories', ...extra], 'INVALID_ARGUMENTS')
  }
  await expectError(['--list-categories'], 'INVALID_MEMEBANK_URL', {
    MEMEBANK_URL: origin + '/api',
  })
  await expectError(['--list-categories'], 'INVALID_UPLOAD_TOKEN', { MEMEBANK_UPLOAD_TOKEN: '' })
  assert.equal(listings.length + uploads.length, 0)
})

test('accepte plusieurs milliers de catégories et refuse une réponse dépassant 1 Mio', async () => {
  const categories = Array.from({ length: 4000 }, (_, i) => ({ name: 'Catégorie ' + i }))
  listBody = JSON.stringify({ categories, canCreateCategories: true })
  const { stdout } = await run(['--list-categories'])
  assert.deepEqual(JSON.parse(stdout), {
    categories: categories.map(({ name }) => name),
    canCreateCategories: true,
  })
  listBody = listBody.padEnd(1024 * 1024 + 1)
  await expectError(['--list-categories'], 'INVALID_RESPONSE')
})

test('refuse les listes mal formées ou contenant des champs inattendus', async () => {
  for (const invalid of [
    '{',
    JSON.stringify({ categories: [] }),
    JSON.stringify({ categories: [], canCreateCategories: 'false' }),
    JSON.stringify({ categories: [], canCreateCategories: true, extra: htmlSecret }),
    ...[
      null,
      ['Carnaval'],
      [null],
      [{ name: 1 }],
      [{ name: '  ' }],
      [{ name: 'Zouk', id: htmlSecret }],
    ].map((categories) => JSON.stringify({ categories, canCreateCategories: false })),
  ]) {
    listBody = invalid
    await expectError(['--list-categories'], 'INVALID_RESPONSE')
  }
})

test('signale les erreurs HTTP de la liste sans redirection ni contenu serveur', async () => {
  listBody = JSON.stringify({ error: 'category_creation_not_allowed', message: htmlSecret })
  for (const [status, code] of [
    [307, 'UPLOAD_REDIRECT'],
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'ENDPOINT_NOT_FOUND'],
    [429, 'RATE_LIMITED'],
    [503, 'CATEGORY_LIST_FAILED'],
  ]) {
    listStatus = status
    await assert.rejects(run(['--list-categories']), (failure) => {
      assert.equal(failure.code, 1)
      assert.equal(failure.stdout, '')
      assert.equal(failure.stderr.includes(htmlSecret), false)
      const { error } = JSON.parse(failure.stderr)
      assert.equal(error.status, status)
      assert.equal(error.code, code)
      if (status === 403) {
        assert.match(error.message, /video:upload/)
        assert.doesNotMatch(error.message, /video:publish/)
      }
      return true
    })
  }
  assert.equal(sources.length, 0)
})

test('le fichier minimal arrive intact et la clé reste stable à la relance', async () => {
  const { stdout, stderr } = await run([video])
  const first = uploads.at(-1)
  assert.equal(stderr, '')
  assert.deepEqual(JSON.parse(stdout), { videoId, replayed: false, isPublished: true })
  assert.equal(first.headers.authorization, `Bearer ${testToken}`)
  assert.match(first.key, /^[a-f0-9]{64}$/)
  assert.deepEqual(first.bytes, bytes)
  assert.deepEqual([...first.form.keys()], ['video', 'publish'])
  assert.equal(first.form.get('video').name, 'recette.mp4')
  assert.equal(first.form.get('video').type, 'video/mp4')

  assert.equal(first.form.get('publish'), 'true')
  const replay = await run([video, '--publish'])
  assert.equal(uploads.at(-1).key, first.key)
  assert.equal(JSON.parse(replay.stdout).replayed, true)
})

test('le titre et la transcription UTF-8 changent la clé et publient la vidéo', async () => {
  await run([video])
  const transcript = join(folder, 'transcription.txt')
  await writeFile(transcript, 'An nou ay.\nKréyòl.')
  const { stdout } = await run([video, '--name', 'Titre créole', '--transcript-file', transcript])
  const attempt = uploads.at(-1)
  assert.equal(attempt.form.get('title'), 'Titre créole')
  assert.equal(attempt.form.get('transcript').replaceAll('\r\n', '\n'), 'An nou ay.\nKréyòl.')
  assert.equal(attempt.form.get('publish'), 'true')
  assert.notEqual(attempt.key, uploads[0].key)
  assert.equal(JSON.parse(stdout).isPublished, true)
  const inline = await run([
    video,
    '--title',
    'Titre créole',
    '--transcript',
    'An nou ay.\r\nKréyòl.',
  ])
  assert.equal(attempt.key, uploads.at(-1).key)
  assert.equal(JSON.parse(inline.stdout).replayed, true)
})

test('la publication sans transcription et la clé personnalisée sont explicites', async () => {
  const { stdout } = await run([video, '--publish', '--idempotency-key', 'approval-42'])
  const attempt = uploads.at(-1)
  assert.equal(attempt.key, 'approval-42')
  assert.equal(attempt.form.get('publish'), 'true')
  assert.equal(attempt.form.has('transcript'), false)
  assert.equal(JSON.parse(stdout).isPublished, true)
  await expectError([video, '--idempotency-key', 'deny'], 'FORBIDDEN')
  assert.equal(uploads.at(-1).form.get('publish'), 'true')
})

test('une réponse réussie sans publication ne donne pas un succès CLI', async () => {
  await expectError([video, '--idempotency-key', 'not-published'], 'PUBLICATION_NOT_CONFIRMED')
})

for (const devOrigin of ['https://dev-memebank.marvinl.com', 'https://memebank-dev.marvinl.com']) {
  test(`le mode DEV sépare les identifiants ingress et le jeton applicatif sur ${devOrigin}`, async () => {
    const env = {
      MEMEBANK_URL: devOrigin,
      MEMEBANK_DEV_BASIC_AUTH: `fixture:${randomUUID()}`,
    }
    await run([video], env, true)
    const { headers } = uploads.at(-1)
    assert.equal(
      headers.authorization,
      'Basic ' + Buffer.from(env.MEMEBANK_DEV_BASIC_AUTH).toString('base64')
    )
    assert.equal(headers['x-memebank-upload-token'], testToken)
    listBody = JSON.stringify({ categories: [], canCreateCategories: true })
    const { stdout } = await run(['--list-categories'], env, true)
    assert.deepEqual(JSON.parse(stdout), { categories: [], canCreateCategories: true })
    const listing = listings.at(-1)
    assert.equal(listing.method, 'GET')
    assert.equal(listing.headers.authorization, headers.authorization)
    assert.equal(listing.headers['x-memebank-upload-token'], testToken)
    await expectError(['--list-categories'], 'INVALID_DEV_AUTH', { ...env, MEMEBANK_URL: origin })
    await expectError([video], 'INVALID_DEV_AUTH', { ...env, MEMEBANK_URL: origin })
  })
}

test('le lien direct télécharge avant l’envoi et les requêtes source restent anonymes', async () => {
  await run([video])
  const { stdout } = await run(['http://93.184.215.14/source/redirect'], {}, true)
  assert.deepEqual(uploads.at(-1).bytes, bytes)
  assert.equal(uploads.at(-1).key, uploads[0].key)
  assert.deepEqual(JSON.parse(stdout), { videoId, replayed: true, isPublished: true })
  assert.equal(sources.length, 2)
  for (const headers of sources) {
    assert.equal(headers.authorization, undefined)
    assert.equal(headers['x-memebank-upload-token'], undefined)
    assert.equal(headers['idempotency-key'], undefined)
    assert.equal(headers.cookie, undefined)
  }
})

test('une adresse privée, une redirection privée, une page HTML ou un flux trop gros bloquent l’import', async () => {
  const count = uploads.length
  await expectError(['http://127.0.0.1/secret'], 'SOURCE_ADDRESS_BLOCKED')
  await expectError(['http://localhost/secret'], 'SOURCE_ADDRESS_BLOCKED')
  await expectError(['http://[::ffff:127.0.0.1]/secret'], 'SOURCE_ADDRESS_BLOCKED')
  await expectError(['http://93.184.215.14/source/private'], 'SOURCE_ADDRESS_BLOCKED', {}, true)
  await expectError(['http://93.184.215.14/source/html'], 'UNSUPPORTED_SOURCE', {}, true)
  await expectError(['http://93.184.215.14/source/large'], 'SOURCE_TOO_LARGE', {}, true)
  assert.equal(uploads.length, count)
})

test('les redirections MemeBank ne transmettent aucun en-tête à leur destination', async () => {
  const count = sources.length
  await expectError([video, '--idempotency-key', 'redirect'], 'UPLOAD_REDIRECT')
  assert.equal(sources.length, count)
})

test('un défaut de mise en file est visible sans relayer les champs inconnus', async () => {
  const { stdout } = await run([video, '--idempotency-key', 'queue-down'])
  assert.deepEqual(JSON.parse(stdout), {
    videoId,
    replayed: false,
    isPublished: true,
    processingQueued: false,
  })
})

test('les limites locales et un fichier de transcription non UTF-8 bloquent l’envoi', async () => {
  const count = uploads.length
  const large = join(folder, 'large.mp4')
  const transcript = join(folder, 'bad.txt')
  await writeFile(large, '')
  await truncate(large, 50 * 1024 * 1024 + 1)
  await writeFile(transcript, Buffer.from([0xff]))
  await expectError([large], 'FILE_TOO_LARGE')
  await expectError([video, '--transcript-file', transcript], 'INVALID_TRANSCRIPT')
  await expectError([video, '--title', 'x'.repeat(256)], 'INVALID_TITLE')
  await expectError([video, '--title', 'Titre', '--name', 'Nom'], 'INVALID_ARGUMENTS')
  await expectError([video, '--idempotency-key', 'invalid:key'], 'INVALID_IDEMPOTENCY_KEY')
  await writeFile(transcript, 'x\n'.repeat(25_000))
  await expectError([video, '--transcript-file', transcript], 'INVALID_TRANSCRIPT')
  assert.equal(uploads.length, count)
})

test('une fiche Wikimedia Commons résout le WebM original et le rejeu garde le même identifiant', async () => {
  const link = commonsPage + 'Vid%C3%A9o_d%27essai.webm'
  const initial = await run([link], {}, true)
  assert.deepEqual(JSON.parse(initial.stdout), { videoId, replayed: false, isPublished: true })
  assert.deepEqual(uploads[0].bytes, bytes)
  assert.equal(uploads[0].form.get('video').type, 'video/webm')
  assert.deepEqual([...uploads[0].form.keys()], ['video', 'publish'])
  assert.equal(commonsRequests[0].url.searchParams.get('titles'), "File:Vidéo_d'essai.webm")
  assert.equal(commonsRequests[1].url.pathname, '/wikipedia/commons/fixture.webm')
  for (const { headers } of commonsRequests) {
    assert.match(headers['user-agent'], /^memebank-upload\//)
    assert.equal(headers.authorization, undefined)
    assert.equal(headers.cookie, undefined)
    assert.equal(headers['x-memebank-upload-token'], undefined)
  }

  const replay = await run([link], {}, true)
  assert.deepEqual(JSON.parse(replay.stdout), { videoId, replayed: true, isPublished: true })
  assert.equal(uploads[0].key, uploads[1].key)
})

test('une fiche Wikimedia sans vidéo ou avec une réponse incohérente est refusée', async () => {
  await expectError([commonsPage + 'Missing.webm'], 'COMMONS_VIDEO_UNAVAILABLE', {}, true)
  await expectError([commonsPage + 'OversizedMetadata.webm'], 'COMMONS_INVALID_RESPONSE', {}, true)
  await expectError([commonsPage + 'Truncated.webm'], 'COMMONS_INVALID_RESPONSE', {}, true)
  await expectError([commonsPage + 'Sample.webm?oldid=12'], 'COMMONS_VIDEO_UNAVAILABLE', {}, true)
  await expectError([commonsPage + 'Sample%7CInjected.webm'], 'COMMONS_VIDEO_UNAVAILABLE', {}, true)
  assert.equal(uploads.length, 0)
})

test('la taille annoncée et les destinations Wikimedia hors périmètre bloquent avant envoi', async () => {
  await expectError([commonsPage + 'Large.webm'], 'SOURCE_TOO_LARGE', {}, true)
  await expectError([commonsPage + 'Unexpected.webm'], 'COMMONS_UNEXPECTED_ORIGIN', {}, true)
  assert.equal(commonsRequests.length, 2)
  await expectError([commonsPage + 'Redirected.webm'], 'COMMONS_UNEXPECTED_ORIGIN', {}, true)
  assert.equal(commonsRequests.length, 4)
  assert.equal(uploads.length, 0)
})

test('accepte un fichier juste sous 50 Mio et refuse un octet au-dessus', async () => {
  const near = join(folder, 'juste-en-dessous.mp4')
  const above = join(folder, 'juste-au-dessus.mp4')
  await writeFile(near, bytes)
  await writeFile(above, bytes)
  await truncate(near, 50 * 1024 * 1024 - 1)
  await truncate(above, 50 * 1024 * 1024 + 1)
  await run([near])
  assert.equal(uploads.at(-1).bytes.length, 50 * 1024 * 1024 - 1)
  await expectError([above], 'FILE_TOO_LARGE')
  assert.equal(uploads.length, 1)
})

test('les métadonnées sont transmises en JSON et la clé ignore ordre, casse et doublons', async () => {
  const fields = [video, '--region', 'guyane', '--description', 'Un texte\nsur deux lignes']
  await run([
    ...fields,
    '--person',
    ' Jose\u0301, Paul ',
    '--person',
    'Léa',
    '--person',
    'LÉA',
    '--category',
    'Concert',
    '--category',
    'Été',
    '--category',
    'ÉTÉ',
  ])
  const { form, key } = uploads[0]
  assert.equal(form.get('region'), 'guyane')
  assert.equal(form.get('description').replaceAll('\r\n', '\n'), 'Un texte\nsur deux lignes')
  assert.deepEqual(JSON.parse(form.get('persons')), ['José, Paul', 'Léa'])
  assert.deepEqual(JSON.parse(form.get('categories')), ['Concert', 'Été'])
  await run([
    ...fields,
    '--person',
    'léa',
    '--person',
    'José, Paul',
    '--category',
    'e\u0301té',
    '--category',
    'concert',
  ])
  assert.equal(uploads.at(-1).key, key)

  await run([video])
  await run([video, '--region', 'guyane'])
  await run([video, '--description', 'Légende'])
  await run([video, '--person', 'Léa'])
  await run([video, '--category', 'Léa'])
  assert.equal(new Set(uploads.slice(2).map((upload) => upload.key)).size, 5)
})

test('les limites sont vérifiées avant envoi et avant dédoublonnage', async () => {
  const repeat = (flag, count, value) => Array(count).fill([flag, value]).flat()
  await expectError([video, '--region', 'ailleurs'], 'INVALID_REGION')
  await expectError([video, '--description', 'a'.repeat(5001)], 'INVALID_DESCRIPTION')
  for (const [option, limit, error] of [
    ['--person', 100, 'INVALID_PERSONS'],
    ['--category', 60, 'INVALID_CATEGORIES'],
  ]) {
    await expectError([video, option, ' a '], error)
    await expectError([video, option, 'a'.repeat(limit + 1)], error)
    await expectError([video, ...repeat(option, 21, 'Nom')], error)
  }
  assert.equal(uploads.length, 0)
  await run([
    video,
    '--region',
    'guadeloupe',
    '--description',
    'a'.repeat(5000),
    ...repeat('--person', 20, 'a'.repeat(100)),
    ...repeat('--category', 20, 'a'.repeat(60)),
  ])
  assert.equal(uploads.length, 1)
})

test('seuls les codes d’erreur connus et de taille bornée sont repris', async () => {
  await expectError([video, '--idempotency-key', 'create'], 'CATEGORY_CREATION_NOT_ALLOWED')
  await expectError([video, '--idempotency-key', 'disabled'], 'CATEGORY_DISABLED')
  await expectError([video, '--idempotency-key', 'unknown'], 'FORBIDDEN')
  await expectError([video, '--idempotency-key', 'large-error'], 'FORBIDDEN')
})
