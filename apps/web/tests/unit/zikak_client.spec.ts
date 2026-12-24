import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from '@japa/runner'
import { deliver, type ZikakConfig } from '#services/zikak/client'

const identity = {
  subject_id: 'test-subject',
  emails: [{ address: 'fixture@example.test', verified: false }],
}
const movement = {
  reference: 'test:1',
  subject_id: identity.subject_id,
  amount: 2,
  reason: 'comment',
  occurred_at: '2026-10-29T00:00:00.000Z',
}
const linked = {
  application_id: 'memebank-local',
  subject_id: identity.subject_id,
  status: 'linked',
  can_sync_points: true,
}
const receipt = {
  application_id: linked.application_id,
  batch_id: movement.reference,
  entries_count: 1,
  applied: true,
  applied_at: '2026-10-29T00:01:00Z',
}

type Call = { route: string; authorized: boolean; data?: unknown }
type Step = [status: number, body?: unknown] | 'disconnect'

async function withServer(
  steps: Step[],
  run: (config: ZikakConfig, calls: Call[]) => Promise<void>
) {
  const calls: Call[] = []
  const token = randomUUID()
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    calls.push({
      route: `${req.method} ${req.url}`,
      authorized: req.headers.authorization === `Bearer ${token}`,
      data: data ? JSON.parse(data) : undefined,
    })
    const step = steps.shift() ?? [500]
    if (step === 'disconnect') return res.destroy()
    const [status, body] = step
    if (status === 307) res.setHeader('location', '/unexpected')
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing local server')
    const origin = `http://127.0.0.1:${address.port}`
    await run({ origin, applicationId: linked.application_id, token }, calls)
  } finally {
    server.close()
  }
}

async function statusOf(...args: Parameters<typeof deliver>) {
  const result = await deliver(...args)
  return result.status
}

const resolve = 'POST /api/integrations/v1/subjects/resolve'
const submit = 'POST /api/integrations/v1/point-batches'
const confirm = 'GET /api/integrations/v1/point-batches/test%3A1'

test.group('ZIKAK integration client', () => {
  test('sends claims only for resolution, then one movement and stores a vetted receipt', async ({
    assert,
  }) => {
    await withServer(
      [
        [200, linked],
        [200, { ...receipt, extra: 'private' }],
      ],
      async (config, calls) => {
        const result = await deliver(config, identity, movement, false)
        assert.deepEqual(result, { status: 'sent', receipt })
        assert.deepEqual(calls, [
          { route: resolve, authorized: true, data: identity },
          {
            route: submit,
            authorized: true,
            data: { batch_id: movement.reference, entries: [movement] },
          },
        ])
      }
    )
  })

  test('never submits an unresolved, inconsistent, or foreign identity', async ({ assert }) => {
    await withServer(
      [
        [200, { ...linked, status: 'pending', can_sync_points: false }],
        [200, { ...linked, status: 'pending' }],
        [200, { ...linked, subject_id: 'other' }],
        [200, { ...linked, application_id: 'other' }],
      ],
      async (config, calls) => {
        for (const status of ['pending', 'blocked', 'blocked', 'blocked']) {
          assert.equal(await statusOf(config, identity, movement, false), status)
        }
        assert.deepEqual(
          calls.map((c) => c.route),
          [resolve, resolve, resolve, resolve]
        )
      }
    )
  })

  test('requires a verification source and keeps it out of the batch', async ({ assert }) => {
    await withServer(
      [
        [200, linked],
        [200, receipt],
      ],
      async (config, calls) => {
        const email = { address: 'fixture@example.test', verified: true }
        const incomplete = { ...identity, emails: [email] }
        assert.equal(await statusOf(config, incomplete, movement, false), 'blocked')
        assert.lengthOf(calls, 0)
        const verified = { ...identity, emails: [{ ...email, verification_source: 'fixture' }] }
        assert.equal(await statusOf(config, verified, movement, false), 'sent')
        assert.deepEqual(calls[0].data, verified)
        assert.deepEqual(calls[1].data, { batch_id: movement.reference, entries: [movement] })
      }
    )
  })

  test('recovers a lost reply and a restarted job by reading the same receipt', async ({
    assert,
  }) => {
    await withServer(
      [[200, linked], 'disconnect', [200, receipt], [200, receipt]],
      async (config, calls) => {
        for (const retry of [false, true]) {
          assert.deepEqual(await deliver(config, identity, movement, retry), {
            status: 'sent',
            receipt,
          })
        }
        assert.deepEqual(
          calls.map((c) => c.route),
          [resolve, submit, confirm, confirm]
        )
        assert.isTrue(calls.every((c) => c.authorized))
      }
    )
  })

  test('replays the exact batch only after 404, never after an unavailable GET', async ({
    assert,
  }) => {
    await withServer(
      [[200, linked], [503], [503], [404], [200, { ...linked, status: 'new' }], [200, receipt]],
      async (config, calls) => {
        assert.equal(await statusOf(config, identity, movement, false), 'retry')
        assert.equal(await statusOf(config, identity, movement, true), 'retry')
        assert.equal(await statusOf(config, identity, movement, true), 'sent')
        assert.deepEqual(
          calls.map((c) => c.route),
          [resolve, submit, confirm, confirm, resolve, submit]
        )
        assert.deepEqual(calls[1].data, calls[5].data)
      }
    )
  })

  test('distinguishes unresolved identities, conflicts and credentials without leaking details', async ({
    assert,
  }) => {
    await withServer(
      [
        [200, linked],
        [409, { error: 'identity_unresolved', subject_id: identity.subject_id }],
        [200, linked],
        [409, { error: 'sensitive' }],
        [401, { error: 'sensitive' }],
        [429],
      ],
      async (config) => {
        assert.equal(await statusOf(config, identity, movement, false), 'pending')
        for (const status of [409, 401]) {
          assert.deepEqual(await deliver(config, identity, movement, false), {
            status: 'blocked',
            error: `http_${status}`,
          })
        }
        assert.equal(await statusOf(config, identity, movement, false), 'retry')
      }
    )
  })

  test('refuses redirects, insecure configuration, wrong subjects and invalid receipts', async ({
    assert,
  }) => {
    const badReceipts = [
      { application_id: 'foreign' },
      { batch_id: 'other' },
      { applied: false },
      { entries_count: 2 },
      { applied_at: null },
    ]
    const steps: Step[] = [[307]]
    for (const fields of badReceipts) steps.push([200, { ...receipt, ...fields }])
    await withServer(steps, async (config, calls) => {
      const unsafe = { ...config, applicationId: 'memebank-prod' }
      assert.equal(await statusOf(unsafe, identity, movement, false), 'blocked')
      const other = { subject_id: 'other' }
      assert.equal(await statusOf(config, other, movement, false), 'blocked')
      assert.lengthOf(calls, 0)
      assert.equal(await statusOf(config, identity, movement, false), 'blocked')
      assert.lengthOf(calls, 1)
      for (let index = 0; index < badReceipts.length; index++) {
        assert.deepEqual(await deliver(config, identity, movement, true), {
          status: 'blocked',
          error: 'invalid_receipt',
        })
      }
      assert.lengthOf(calls, 1 + badReceipts.length)
    })
  })
})
