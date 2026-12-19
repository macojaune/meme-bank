import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cachedVideo } from '../src/video-files.ts'
import {
  assetUrl,
  bearerForOrigin,
  catalogOrigin,
  mediaUrl,
  memeUrl,
  orderByRecentIds,
  searchVideos,
  subtitle,
  videoLabels,
} from '../src/catalog.ts'
import { transferAttachment } from '../src/attachment.ts'

test('ouvre la version sélectionnée sur la bonne instance, sans jeton', () => {
  const base = 'https://catalog.example'
  assert.equal(memeUrl(base, 'v1'), base + '/m/v1')
  assert.equal(memeUrl(base, 'v2', true), base + '/m/v2?action=remix')
  assert.equal(memeUrl(base, 'v?token=x'), base + '/m/v%3Ftoken%3Dx')
})

test('recherche une réplique contenant des caractères spéciaux sur la bonne page', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ id: '2', title: 'Souvenir' }], meta: { currentPage: 2, lastPage: 3 } })
  )
  const result = await searchVideos('https://catalog.example', 'thé & café', 2, {
    Authorization: 'Bearer test',
  })
  const url = request.mock.calls[0].arguments[0]
  assert.equal(url.pathname, '/api/v1/search')
  assert.equal(url.searchParams.get('q'), 'thé & café')
  assert.equal(url.searchParams.get('page'), '2')
  assert.equal(result.hasMore, true)
})

test('réhydrate seulement les récents encore publiés, dans leur ordre local', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: [{ id: 'a' }, { id: 'autre' }, { id: 'b' }],
      meta: { currentPage: 1, lastPage: 1 },
    })
  )
  const ids = ['b', 'disparu', 'a']
  const { data, hasMore } = await searchVideos('https://catalog.example', '', 1, {}, { ids })
  assert.equal(request.mock.calls[0].arguments[0].searchParams.get('videoIds'), ids.join(','))
  assert.deepEqual(
    orderByRecentIds(ids, data).map((v) => v.id),
    ['b', 'a']
  )
  assert.equal(hasMore, false)
})

test('résout les médias importés et ceux sur CDN', () => {
  const base = catalogOrigin('https://catalog.example/')
  assert.equal(
    mediaUrl(base, { id: 'a', filePath: 'https://cdn.example/a.mp4' }),
    'https://cdn.example/a.mp4'
  )
  assert.equal(mediaUrl(base, { id: 'a', filePath: '/seed/a.mp4' }), base + '/seed/a.mp4')
  assert.equal(
    mediaUrl(base, { id: 'a', skipAutoTranscription: true }),
    base + '/api/v1/videos/a/media'
  )
  assert.throws(() => mediaUrl(base, { id: 'a' }), /mise à jour/)
  assert.equal(assetUrl(base, 'file:///tmp/video.mp4'), undefined)
  assert.throws(() => catalogOrigin('https://user:pass@catalog.example'), /identifiants/)
  assert.equal(catalogOrigin('http://127.0.0.1:3333/'), 'http://127.0.0.1:3333')
})

test('une réplique trouvée loin dans la transcription apparaît dans la liste', () => {
  const text = 'Ce matin, '.repeat(100) + 'il pleuvait.'
  assert.match(subtitle({ transcription: { text } }, 'pleuvait'), /pleuvait/)
})

for (const mode of ['copy', 'paste', 'refused']) {
  test('pièce jointe macOS et historique (' + mode + ')', async () => {
    const calls = []
    const clipboard = {
      copy: async (content) => {
        calls.push(['copy', content])
      },
      paste: async (content) => {
        calls.push(['paste', content])
        if (mode === 'refused') throw new Error('focus')
      },
    }
    const file = '/tmp/meme.mp4'
    const outcome = await transferAttachment(file, clipboard, mode !== 'copy', async () => {
      calls.push(['history'])
    })
    assert.deepEqual(calls, [
      ['copy', { file }],
      ['history'],
      ...(mode === 'copy' ? [] : [['paste', { file }]]),
    ])
    assert.equal(
      outcome,
      { copy: 'copied', paste: 'paste-requested', refused: 'manual-paste' }[mode]
    )
  })
}

test('une copie échouée ne compte pas comme une utilisation', async () => {
  const clipboard = {
    copy: async () => {
      throw new Error('clipboard')
    },
    paste: assert.fail,
  }
  await assert.rejects(transferAttachment('/tmp/a.mp4', clipboard, true, assert.fail), /clipboard/)
})

test('le jeton reste sur son origine et les appels authentifiés refusent les redirections', async (t) => {
  const base = 'https://catalog.example'
  const token = 'jeton-simule'
  const headers = bearerForOrigin(base + '/api/v1/search', base, token)
  assert.deepEqual(headers, { Authorization: 'Bearer ' + token })
  assert.deepEqual(bearerForOrigin('https://catalog.example.cdn.test/file', base, token), {})
  assert.deepEqual(bearerForOrigin('http://catalog.example/file', base, token), {})
  assert.deepEqual(bearerForOrigin(base + ':444/file', base, token), {})
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }))
  await assert.rejects(searchVideos(base, '', 1, headers), /jeton/)
  const opts = fetch.mock.calls[0].arguments[1]
  assert.deepEqual(opts.headers, headers)
  assert.equal(opts.redirect, 'error')
})

test('affiche les tags et les personnes sans doublons et accepte les anciennes réponses', () => {
  assert.deepEqual(
    videoLabels({ tags: [{ name: 'Humour' }], persons: [{ name: ' Jo ' }, { name: 'Humour' }] }),
    ['Humour', 'Jo']
  )
  assert.deepEqual(videoLabels({}), [])
  assert.equal(subtitle({ description: 'Une description sans transcription' }, ''), '')
})

test('montre le passage original et distingue le remix même avec plusieurs tags', () => {
  const remix = {
    title: 'Tiboug sympa',
    tags: [{ name: 'Humour' }, { name: 'Scène' }, { name: 'Réaction' }],
    isRemix: true,
    transcription: { text: 'Début. '.repeat(60) + 'Misié, zòt sé dòktè ?' },
    match: { text: '…Misié, zòt sé dòktè ?', startMs: 1200 },
  }
  assert.deepEqual(videoLabels(remix).slice(0, 3), ['Remix', 'Humour', 'Scène'])
  assert.equal(subtitle(remix, 'dokte'), '…Misié, zòt sé dòktè ?')
  assert.equal(subtitle({ ...remix, match: { text: "A pa lè a'y", startMs: null } }, 'ay'), "A pa lè a'y")
})

test('deux versions de même titre restent sélectionnables et copient leurs propres octets', async (t) => {
  const base = 'https://catalog.example'
  const headers = { Authorization: 'Bearer fixture' }
  const directory = await mkdtemp(join(tmpdir(), 'memebank-remix-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const versions = ['original', 'remix'].map((id) => ({
    id,
    title: 'Même titre',
    isRemix: id === 'remix',
    filePath: '/api/v1/videos/' + id + '/media',
  }))
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.deepEqual(options.headers, headers)
    const request = new URL(url)
    if (request.pathname === '/api/v1/search') {
      assert.equal(request.searchParams.get('groupFamilies'), null)
      assert.equal(request.searchParams.get('q'), 'misie')
      return Response.json({ data: versions, meta: { currentPage: 1, lastPage: 1 } })
    }
    const selected = versions.find((video) => video.filePath === request.pathname)
    assert.ok(selected)
    return new Response('fichier-' + selected.id, { headers: { 'content-type': 'video/mp4' } })
  })
  const { data } = await searchVideos(base, 'misie', 1, headers)
  const copied = []
  const history = []
  const clipboard = {
    copy: async ({ file }) => copied.push(await readFile(file, 'utf8')),
    paste: assert.fail,
  }
  for (const video of orderByRecentIds(['remix', 'original', 'supprimé'], data)) {
    const file = await cachedVideo(directory, mediaUrl(base, video), headers, video.title)
    await transferAttachment(file, clipboard, false, async () => history.push(video.id))
  }
  assert.deepEqual(copied, ['fichier-remix', 'fichier-original'])
  assert.deepEqual(history, ['remix', 'original'])
})
