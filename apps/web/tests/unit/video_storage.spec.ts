import { test } from '@japa/runner'
import { openVideoAsset, videoDisk } from '#services/video_storage'

test('a concurrent deletion returns a missing asset without masking storage failures', async ({
  assert,
}) => {
  const disk = videoDisk(false)
  const sign = disk.getSignedUrl
  const fetch = globalThis.fetch
  try {
    disk.getSignedUrl = async () => 'https://storage.invalid/removed'
    globalThis.fetch = async () => new Response(null, { status: 404 })
    assert.isNull(await openVideoAsset('thumbnails/removed.jpg', false))
    globalThis.fetch = async () => new Response(null, { status: 503 })
    await assert.rejects(async () => {
      await openVideoAsset('thumbnails/removed.jpg', false)
    }, /read failed/)
  } finally {
    disk.getSignedUrl = sign
    globalThis.fetch = fetch
  }
})
