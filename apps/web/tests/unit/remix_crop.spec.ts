import { test } from '@japa/runner'
import { formats, validCrop } from '../../shared/remix_crop.js'
import {
  changeFormat,
  moveCrop,
  originalCrop,
  resizeCrop,
  viewport,
  zoomCrop,
  zoomRange,
} from '../../inertia/components/remix/crop_geometry.js'

test.group('Remix crop geometry', () => {
  test('moves a half-size locked frame entirely inside both sources', ({ assert }) => {
    for (const [width, height] of [
      [1920, 1080],
      [1080, 1920],
      [360, 626],
    ]) {
      const initial = originalCrop({ width, height })
      for (const format of formats) {
        const fitted = changeFormat(initial, format)
        const half = zoomCrop(fitted, zoomRange(fitted).max / 2)
        const moved = moveCrop(half, 30, 70)
        assert.isTrue(validCrop(moved))
        assert.deepEqual([moved.x, moved.y], [30, 70])
        assert.isBelow(moved.x + moved.width, width)
        assert.isBelow(moved.y + moved.height, height)
        assert.equal(moveCrop(half, -1000, -1000).x, 0)
        assert.equal(moveCrop(half, 9999, 9999).y, height - half.height)
        if (format === '16:9') assert.equal(half.width * 9, half.height * 16)
        if (format === '9:16') assert.equal(half.width * 16, half.height * 9)
      }
    }
  })

  test('preserves the zoom and center when switching ratios, then unlocks either axis', ({
    assert,
  }) => {
    const source = originalCrop({ width: 1920, height: 1080 })
    const half = zoomCrop(source, zoomRange(source).max / 2)
    const inner = moveCrop(half, 240, 180)
    assert.deepEqual([inner.width, inner.height, inner.x, inner.y], [960, 540, 240, 180])
    const portrait = changeFormat(inner, '9:16')
    assert.closeTo(portrait.x + portrait.width / 2, 720, 0.5)
    assert.closeTo(portrait.y + portrait.height / 2, 450, 0.5)
    assert.closeTo(zoomRange(portrait).max / zoomRange(portrait).current, 2, 0.05)
    const free = resizeCrop(changeFormat(portrait, 'free'), { width: 341, height: 293 })
    assert.isTrue(validCrop(free))
    assert.isFalse(validCrop({ ...free, format: '1:1' }))
  })

  test('positions the preview relative to the image inside a letterboxed phone or desktop player', ({
    assert,
  }) => {
    const source = originalCrop({ width: 1920, height: 1080 })
    const inner = moveCrop(zoomCrop(source, 60), 240, 180)
    for (const box of [
      { width: 390, height: 300 },
      { width: 640, height: 360 },
      { width: 850, height: 450 },
    ]) {
      const view = viewport(inner, box)
      assert.closeTo(view.width / view.height, 16 / 9, 0.00001)
      assert.closeTo(
        (view.left - (box.width - source.width * view.scale) / 2) / view.scale,
        240,
        0.001
      )
      assert.closeTo(
        (view.top - (box.height - source.height * view.scale) / 2) / view.scale,
        180,
        0.001
      )
      assert.include(view.transform, 'scale(2)')
    }
  })
})
