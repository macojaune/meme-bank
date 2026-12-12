import { test } from '@japa/runner'
import { searchMatch, searchTerms } from '#services/search_match'

test.group('Contexte de recherche', () => {
  test('évite de couper les mots autour de la réplique', ({ assert }) => {
    const text = 'Caraïbe '.repeat(8) + 'zòt' + ' tiboug'.repeat(12)
    const match = searchMatch(text, 'zot', 1)!
    assert.equal(match.text, '…' + 'Caraïbe '.repeat(5) + 'zòt' + ' tiboug'.repeat(9) + '…')
    assert.include(searchMatch('a'.repeat(60) + 'zòt' + 'b'.repeat(80), 'zot', 1)!.text, 'zòt')
  })

  test('conserve les accents décomposés et les espaces du passage original', ({ assert }) => {
    const phrase = 'A pa le\u0300  a ’ y'
    const text = 'Avant. '.repeat(60) + phrase + ' ! Après.'.repeat(60)
    for (const [query, rank] of [
      ["a pa le a'y", 1],
      ['A PA LE A Y', 1],
      ['a pa le ay', 2],
    ] as const) {
      const match = searchMatch(text, searchTerms(query)[rank], rank)!
      assert.include(match.text, phrase)
      assert.isTrue(match.text.startsWith('…') && match.text.endsWith('…'))
      assert.isBelow(match.text.length, 150)
      assert.isNull(match.startMs)
    }
  })

  test('repère la bonne occurrence avec la graphie exacte même après une variante', ({
    assert,
  }) => {
    const transcriptionText = 'Zòt la. Zot la.'
    const segments = [
      { start: 0, end: 1.5, text: 'Zòt la.' },
      { start: 2.125, end: 3, text: 'Zot la.' },
    ]
    const current = { transcriptionText, segments, segmentsJson: null }
    assert.equal(searchMatch(transcriptionText, 'zot', 0, current, 4)?.startMs, 2125)
    assert.equal(searchMatch(transcriptionText, 'zòt', 0, current, 4)?.startMs, 0)
  })

  test('refuse les repères périmés, incomplets, inversés ou hors média', ({ assert }) => {
    const transcriptionText = 'Dòktè'
    const segment = { start: 1, end: 2, text: transcriptionText }
    for (const segments of [
      null,
      [],
      [{ ...segment, start: -1 }],
      [{ ...segment, end: Number.NaN }],
      [{ ...segment, start: 2 }],
      [{ ...segment, end: 4.1 }],
      [{ ...segment, text: 'Ancienne correction' }],
      [segment, { ...segment, start: 1.5, end: 3 }],
    ]) {
      const current = { transcriptionText, segments, segmentsJson: null }
      assert.deepEqual(searchMatch(transcriptionText, 'dokte', 1, current, 4), {
        text: transcriptionText,
        startMs: null,
      })
    }
    const current = { transcriptionText, segments: [segment], segmentsJson: null }
    assert.isNull(searchMatch(transcriptionText, 'dokte', 1, current, null)?.startMs)
  })
})
