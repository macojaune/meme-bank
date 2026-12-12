import { test } from '@japa/runner'
import { canManageVideo, canViewVideo } from '#services/video_access'

test.group('Video access', () => {
  const owner = { id: 'owner', isAdmin: false }
  const member = { id: 'member', isAdmin: false }
  const admin = { id: 'admin', isAdmin: true }
  const video = { userId: owner.id, isPublished: true }

  test('only the owner can see and manage a draft', ({ assert }) => {
    const draft = { ...video, isPublished: false }
    assert.isTrue(canManageVideo(draft, owner))
    assert.isTrue(canViewVideo(draft, owner.id))
    for (const other of [member, admin]) {
      assert.isFalse(canViewVideo(draft, other.id))
      assert.isFalse(canManageVideo(draft, other))
    }
  })

  test('a published video is manageable by its owner or an administrator', ({ assert }) => {
    assert.isTrue(canManageVideo(video, owner))
    assert.isTrue(canManageVideo(video, admin))
    assert.isFalse(canManageVideo(video, member))
    assert.isTrue(canManageVideo({ ...video, userId: null }, admin))
    assert.isFalse(canManageVideo({ ...video, userId: null }, member))
  })
})
