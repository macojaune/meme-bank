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
  const detail = detailMarkdown(video, 'salut', 'data:image/jpeg;base64,abc')
  assert.ok(detail.startsWith('![Couverture](data:image/jpeg;base64,abc?raycast-height=190)'))
  assert.match(detail, /Extrait.*Salut.*Sam.*Joie.*Salut tout le monde/s)
  assert.doesNotMatch(detailMarkdown(video, ''), /Extrait|Couverture|undefined/)
})

test('le texte du catalogue ne peut pas insérer une image Markdown', () => {
  const detail = detailMarkdown({ title: '![x](https://example.org)' }, '')
  assert.ok(!detail.includes('![x]('))
})
