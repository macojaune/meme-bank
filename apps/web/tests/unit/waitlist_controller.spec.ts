import { test } from '@japa/runner'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import WaitlistController from '#controllers/waitlist_controller'
import env from '#start/env'

function requestFrom(remoteAddress: string) {
  const ctx = new HttpContextFactory().create()
  Object.defineProperty(ctx.request.request, 'socket', { value: { remoteAddress } })
  return ctx
}

test.group('Waitlist destination', () => {
  test('refuses missing or invalid destination IDs before contacting Brevo', async ({ assert }) => {
    const originalFetch = globalThis.fetch
    const originalKey = env.get('BREVO_API_KEY')
    const originalList = env.get('BREVO_BETA_LIST_ID')
    const originalTemplate = env.get('BREVO_WELCOME_TEMPLATE_ID')
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return new Response(null, { status: 204 })
    }
    env.set('BREVO_API_KEY', 'simulated-key')

    try {
      const destinations = [
        [undefined, 14],
        [10, undefined],
        [0, 14],
        [10, -1],
        [1.5, 14],
      ]
      for (const [index, [listId, templateId]] of destinations.entries()) {
        env.set('BREVO_BETA_LIST_ID', listId)
        env.set('BREVO_WELCOME_TEMPLATE_ID', templateId)
        const ctx = requestFrom(`203.0.113.${index + 1}`)
        ctx.request.updateBody({ email: 'fixture@example.invalid', consent: true })
        await new WaitlistController().store(ctx)
        assert.equal(ctx.response.getStatus(), 503)
      }
      assert.lengthOf(calls, 0)

      // IDs are account-specific: preserve exactly the operator's explicit destination.
      for (const listId of [10, 913]) {
        env.set('BREVO_BETA_LIST_ID', listId)
        env.set('BREVO_WELCOME_TEMPLATE_ID', 714)
        const ctx = requestFrom('203.0.113.20')
        ctx.request.updateBody({ email: 'fixture@example.invalid', consent: true })
        await new WaitlistController().store(ctx)
        assert.equal(ctx.response.getStatus(), 201)
        assert.deepEqual(calls.at(-2)?.body.listIds, [listId])
        assert.equal(calls.at(-1)?.body.templateId, 714)
      }
      assert.lengthOf(calls, 4)
    } finally {
      globalThis.fetch = originalFetch
      env.set('BREVO_API_KEY', originalKey)
      env.set('BREVO_BETA_LIST_ID', originalList)
      env.set('BREVO_WELCOME_TEMPLATE_ID', originalTemplate)
    }
  })
})

test.group('Waitlist client IP', (group) => {
  const proxy = '10.0.0.42'
  const edge = '173.245.48.1'
  const original = env.get('WAITLIST_TRUSTED_PROXY_HOST')

  group.each.setup(() => {
    env.set('WAITLIST_TRUSTED_PROXY_HOST', proxy)
    return () => env.set('WAITLIST_TRUSTED_PROXY_HOST', original)
  })

  async function submit(peer: string, forwarded: string, client: string) {
    const ctx = requestFrom(peer)
    ctx.request.request.headers['x-forwarded-for'] = forwarded
    ctx.request.request.headers['cf-connecting-ip'] = client
    ctx.request.request.headers['x-real-ip'] = client
    ctx.request.updateBody({ email: 'fixture@example.invalid', consent: false })
    await new WaitlistController().store(ctx)
    return ctx.response.getStatus()
  }

  test('tracks each client across Cloudflare edges without sharing the proxy quota', async ({
    assert,
  }) => {
    for (let i = 0; i < 5; i++) {
      assert.equal(await submit('::ffff:' + proxy, edge, '2001:db8::1'), 400)
    }
    assert.equal(await submit(proxy, '2606:4700::1', '2001:0db8::01'), 429)
    assert.equal(await submit(proxy, edge, '192.0.2.2'), 400)
  })

  test('rejects spoofed headers from direct clients and non-Cloudflare hops', async ({
    assert,
  }) => {
    for (let i = 1; i <= 6; i++) {
      const expected = i === 6 ? 429 : 400
      const forged = '192.0.2.' + (10 + i)
      assert.equal(await submit('10.0.0.43', edge, forged), expected)
      assert.equal(await submit(proxy, '198.51.100.1', forged), expected)
      assert.equal(await submit(proxy, edge + ', 198.51.100.2', forged), expected)
    }
  })

  test('rejects ambiguous or malformed client headers at a trusted edge', async ({ assert }) => {
    for (let i = 1; i <= 6; i++) {
      const client = i % 2 ? '192.0.2.1, 192.0.2.2' : 'fe80::1%zone' + i
      assert.equal(await submit(proxy, '104.16.0.9', client), i === 6 ? 429 : 400)
    }
  })

  test('ignores all headers without a configured proxy, including on loopback', async ({
    assert,
  }) => {
    env.set('WAITLIST_TRUSTED_PROXY_HOST', undefined)
    for (let i = 1; i <= 6; i++) {
      assert.equal(await submit('127.0.0.1', '192.0.2.' + i, '192.0.2.' + i), i === 6 ? 429 : 400)
    }
  })
})
