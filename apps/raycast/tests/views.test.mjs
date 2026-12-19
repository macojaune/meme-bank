import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readView, summary, detailMarkdown } from '../src/views.ts'

test('démarre en détail et restaure les trois choix', () => {
  assert.equal(readView(), 'detail')
  assert.equal(readView('inconnu'), 'detail')
  for (const mode of ['compact', 'grid', 'detail']) assert.equal(readView(mode), mode)
})

test('résume la version avec sa durée et sa région, sans inventer les champs absents', () => {
  assert.equal(
    summary({ isRemix: true, durationSeconds: 68, region: 'guyane' }),
    'Remix · 1:08 · Guyane'
  )
  assert.equal(summary({ isRemix: false }), 'Original')
  assert.equal(summary({}), '')
})

test('présente la couverture, le passage recherché et les métadonnées du mème', () => {
  const video = {
    title: 'Souvenir',
    match: { text: 'Salut' },
    transcription: { text: 'Salut tout le monde' },
    tags: [{ name: 'Joie' }],
    persons: [{ name: 'Sam' }],
  }
  const detail = detailMarkdown(video, 'salut', 'file:///tmp/cover.jpeg')
  assert.ok(detail.startsWith('![Couverture](file:///tmp/cover.jpeg?raycast-height=190)'))
  assert.match(detail, /Extrait.*Salut.*Sam.*Joie.*Salut tout le monde/s)
  assert.doesNotMatch(detailMarkdown(video, ''), /Extrait|Couverture|undefined/)
})

test('le texte du catalogue ne peut pas insérer une image Markdown', () => {
  const detail = detailMarkdown({ title: '![x](https://example.org)' }, '')
  assert.ok(!detail.includes('![x]('))
})

test('la couverture du détail utilise un fichier privé court, supprimé après sélection', async (t) => {
  const { readFile, stat, mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const root = await mkdtemp(tmpdir() + '/memebank-test-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const { createCover, prepareCovers } = await import('../src/cover.ts')
  const bytes = Buffer.alloc(64000, 255)
  const directory = await prepareCovers(root)
  const source = 'data:image/jpeg;base64,' + bytes.toString('base64')
  const stale = await createCover(directory, source)
  await prepareCovers(root)
  await assert.rejects(stat(stale.url), { code: 'ENOENT' })
  const cover = await createCover(directory, source)
  try {
    assert.deepEqual(await readFile(cover.url), bytes)
    assert.equal((await stat(cover.url)).mode & 0o777, 0o600)
    const markdown = detailMarkdown({ title: 'Jiré manman' }, '', cover.url.href)
    assert.match(markdown, /^!\[Couverture\]\(file:.*\.jpeg\?raycast-height=190\)/)
    assert.ok(markdown.length < 500)
  } finally {
    await cover.dispose()
  }
  await assert.rejects(stat(cover.url), { code: 'ENOENT' })
})
