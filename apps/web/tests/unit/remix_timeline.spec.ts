import { test } from '@japa/runner'
import {
  clipError,
  initialBounds,
  moveHandle,
  nextBoundary,
  timedSegments,
} from '../../shared/remix_timeline.js'

test.group('Remix timeline', () => {
  test('opens at the current position, including the last tenth of a second', ({ assert }) => {
    assert.deepEqual(initialBounds(3500, 100000), { startMs: 3500, endMs: 63500 })
    assert.deepEqual(initialBounds(2999, 3000), { startMs: 2900, endMs: 3000 })
    assert.deepEqual(initialBounds(0, 100), { startMs: 0, endMs: 100 })
    assert.isNotEmpty(clipError({ startMs: 0, endMs: 99 }, 100))
    assert.isNotEmpty(clipError({ startMs: 0, endMs: 60001 }, 120000))
    assert.isNotEmpty(clipError({ startMs: 0, endMs: 600 }, 599))
  })

  test('clamps crossing handles and keeps the selected edge on a long source', ({ assert }) => {
    const bounds = { startMs: 100, endMs: 2000 }
    assert.deepEqual(moveHandle(bounds, 'startMs', 2100, 5000), { startMs: 1900, endMs: 2000 })
    assert.deepEqual(moveHandle(bounds, 'endMs', 0, 5000), { startMs: 100, endMs: 200 })
    assert.deepEqual(moveHandle(bounds, 'endMs', 99999, 80000), { startMs: 20000, endMs: 80000 })
  })

  test('steps by presentation time on variable-rate media and uses ms without an index', ({
    assert,
  }) => {
    const times = [0, 33, 75, 120]
    assert.equal(nextBoundary(times, 33, 1, 150), 75)
    assert.equal(nextBoundary(times, 36, -1, 150), 33)
    assert.equal(nextBoundary(times, 75, -1, 150), 33)
    assert.equal(nextBoundary(times, 120, 1, 150), 150)
    assert.equal(nextBoundary([], 120, -1, 150), 119)
  })

  test('discards absent, invalid, stale and placeholder timings', ({ assert }) => {
    const valid = { start: 1.2, end: 1.73, text: 'Bonjou' }
    assert.deepEqual(timedSegments([valid], 'Bonjou'), [valid])
    assert.deepEqual(timedSegments([valid], 'Bonjou tout moun'), [])
    assert.deepEqual(timedSegments([valid], 'Bonjou', 0.2), [])
    assert.deepEqual(timedSegments([{ ...valid, confidence: 0.1 }], 'Bonjou'), [])
    assert.deepEqual(timedSegments([valid, valid], 'Bonjou Bonjou'), [])
    assert.deepEqual(timedSegments([{ ...valid, end: Number.NaN }], 'Bonjou'), [])
    assert.deepEqual(timedSegments([{ ...valid, start: -1 }], 'Bonjou'), [])
    assert.deepEqual(timedSegments([valid], '[Transcription placeholder for: Bonjou]'), [])
    assert.deepEqual(timedSegments(null, 'Bonjou'), [])
  })
})
