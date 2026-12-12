import { test } from '@japa/runner'
import {
  clock,
  highlightRange,
  readFilters,
  reliableStart,
  searchParams,
} from '../../inertia/utils/gallery.js'

test.group('Explorer', () => {
  test('preserves the original French and Creole spelling, including combining marks', ({
    assert,
  }) => {
    for (const [phrase, query, expected] of [
      ['Mi dòktè la', 'DOKTE', 'dòktè'],
      ['Un vrai voyou !', 'voyou', 'voyou'],
      ['Sa zòt ka fè ?', 'zot', 'zòt'],
      ['Mi l’oiseau', "l\'oiseau", 'l’oiseau'],
      ['Là   misié !', 'la misie', 'Là   misié'],
      ['🤣 Mé dòtè̀ !', 'dote', 'dòtè̀'],
    ]) {
      const match = highlightRange(phrase, query)
      assert.isNotNull(match)
      assert.equal(phrase.slice(match!.start, match!.end), expected)
    }
    assert.isNull(highlightRange('ab cd', 'abcd'))
    assert.isNull(highlightRange('Rien ici', 'ailleurs'))
    assert.isNull(highlightRange('Rien ici', ''))
  })

  test('keeps all filters and family grouping during pagination', ({ assert }) => {
    const filters = readFilters(
      '?q=maire&since=2026-01-02&region=guyane&minViews=0&sortBy=likes&mode=mine'
    )
    const params = searchParams(filters, 2)
    assert.deepEqual(Object.fromEntries(params), {
      q: 'maire',
      since: '2026-01-02',
      region: 'guyane',
      minViews: '0',
      sortBy: 'likes',
      mode: 'mine',
      page: '2',
      limit: '20',
      groupFamilies: '1',
    })
    assert.deepEqual(readFilters('mode=bogus&sortBy=bogus'), readFilters())
    assert.isFalse(searchParams(readFilters(), 1).has('q'))
    assert.isFalse(searchParams(readFilters('?q=voyou'), 1).has('sortBy'))
  })

  test('rejects invalid time cues without inventing timestamps', ({ assert }) => {
    for (const start of [undefined, null, -1, 12000, 20000, Number.NaN, Infinity, 123.45]) {
      assert.isNull(reliableStart(start, 12))
    }
    assert.equal(reliableStart(0, 12), 0)
    assert.equal(reliableStart(11200, 12), 11200)
    assert.equal(clock(62.5), '1:02')
  })
})

test('cancel leaves the video intact and acceptance sends exactly one delete request', async ({
  assert,
  cleanup,
}) => {
  const { router } = await import('@inertiajs/react')
  const { deleteVideo } = await import('../../inertia/utils/delete_video.js')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalDelete = router.delete
  cleanup(() => {
    router.delete = originalDelete
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  let accept = false
  let confirmations = 0
  const requests: string[] = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      confirm() {
        confirmations++
        return accept
      },
    },
  })
  router.delete = (url: unknown) => {
    requests.push(String(url))
  }
  deleteVideo('example')
  assert.equal(confirmations, 1)
  assert.isEmpty(requests)
  accept = true
  deleteVideo('example')
  assert.equal(confirmations, 2)
  assert.deepEqual(requests, ['/videos/example'])
})
