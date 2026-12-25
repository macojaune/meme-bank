import { test } from '@japa/runner'
import { createHash } from 'node:crypto'
import { rewards, commentReason } from '#services/zikak/rules'
import { identityFor, syncConfig } from '#services/zikak/worker'

test('ZIKAK counts words and digits outside URLs, mentions and keycaps', ({ assert }) => {
  for (const text of [
    '😀',
    'ℹ️ 1️⃣ @toto.bot_23',
    '😂 https://tiktok.com/@a/video/456',
    'www.test.org 👋🏾',
    'exemple.fr/salut',
    '🫶🏿 !',
  ]) {
    assert.equal(rewards[commentReason(text)], 1, text)
  }
  for (const text of ['😎 42', '@zoé.12 ay', 'https://test.org 👋🏾 Wi', '中文', '١']) {
    assert.equal(rewards[commentReason(text)], 2, text)
  }
})

test('ZIKAK requires proof for the precise current email', ({ assert }) => {
  const user = { id: 'subject', email: 'member@example.test', verified_email_hash: null }
  const proof = createHash('sha256').update(user.email).digest('hex')
  assert.isFalse(identityFor(user).emails![0].verified)
  const verified = { ...user, verified_email_hash: proof }
  assert.isTrue(identityFor(verified).emails![0].verified)
  assert.isFalse(identityFor({ ...verified, email: 'other@example.test' }).emails![0].verified)
})

test('ZIKAK is opt-in and rejects cross-environment credentials', ({ assert }) => {
  assert.isNull(syncConfig({}))
  assert.isNull(syncConfig({ ZIKAK_SYNC_ENABLED: 'false' }))
  assert.throws(() =>
    syncConfig({
      ZIKAK_SYNC_ENABLED: 'true',
      COOLIFY_BRANCH: 'develop',
      ZIKAK_APPLICATION_ID: 'memebank-prod',
      ZIKAK_API_ORIGIN: 'https://example.test',
      ZIKAK_INTEGRATION_TOKEN: 'x'.repeat(43),
    })
  )
})
