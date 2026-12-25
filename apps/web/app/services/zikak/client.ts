export type ZikakConfig = { origin: string; applicationId: string; token: string }

export type Identity = {
  subject_id: string
  emails?: { address: string; verified: boolean; verification_source?: string }[]
}

export type Movement = {
  reference: string
  subject_id: string
  amount: number
  reason: string
  occurred_at: string
}

export type Receipt = {
  batch_id: string
  application_id: string
  applied: true
  entries_count: 1
  applied_at: string
}

export type Delivery =
  | { status: 'sent'; receipt: Receipt }
  | { status: 'pending' | 'retry' | 'blocked'; error: string }

type Reply = { status: number; body: Record<string, unknown> | null }

function apiOrigin({ origin, applicationId }: ZikakConfig) {
  if (!URL.canParse(origin)) return null
  const url = new URL(origin)
  const local =
    applicationId === 'memebank-local' &&
    url.protocol === 'http:' &&
    ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) return null
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
  return url.origin
}

async function readBody(response: Response): Promise<Reply['body']> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let bytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 16_384) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null
}

// Neither fetch errors nor arbitrary response data may reach the persistent job log.
function failure(status: number): Delivery {
  if (!status) return { status: 'retry', error: 'network' }
  if (status === 200) return { status: 'retry', error: 'invalid_response' }
  const transient = status === 408 || status === 429 || status >= 500
  return { status: transient ? 'retry' : 'blocked', error: `http_${status}` }
}

export async function deliver(
  config: ZikakConfig,
  identity: Identity,
  movement: Movement,
  retry: boolean
): Promise<Delivery> {
  const origin = apiOrigin(config)
  if (!origin || !config.applicationId || !config.token) {
    return { status: 'blocked', error: 'invalid_config' }
  }
  const { reference, subject_id: subjectId, amount, reason, occurred_at: occurredAt } = movement
  if (identity.subject_id !== subjectId) return { status: 'blocked', error: 'subject_mismatch' }
  if (identity.emails?.some((email) => email.verified && !email.verification_source?.trim())) {
    return { status: 'blocked', error: 'missing_verification_source' }
  }

  async function request(path: string, payload?: object): Promise<Reply> {
    try {
      const response = await fetch(`${origin}/api/integrations/v1/${path}`, {
        method: payload ? 'POST' : 'GET',
        headers: { 'Authorization': `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: payload && JSON.stringify(payload),
        signal: AbortSignal.timeout(4000),
        redirect: 'manual',
      })
      return { status: response.status, body: await readBody(response).catch(() => null) }
    } catch {
      return { status: 0, body: null }
    }
  }

  function verifyReceipt({ status, body }: Reply): Delivery {
    if (status !== 200 || !body) return failure(status)
    if (
      body.application_id !== config.applicationId ||
      body.batch_id !== reference ||
      body.applied !== true ||
      body.entries_count !== 1 ||
      typeof body.applied_at !== 'string' ||
      !Number.isFinite(Date.parse(body.applied_at))
    ) {
      return { status: 'blocked', error: 'invalid_receipt' }
    }
    return {
      status: 'sent',
      receipt: {
        application_id: config.applicationId,
        batch_id: reference,
        applied: true,
        entries_count: 1,
        applied_at: body.applied_at,
      },
    }
  }

  // The previous worker may have died after acceptance but before storing its receipt.
  const path = `point-batches/${encodeURIComponent(reference)}`
  if (retry) {
    const previous = await request(path)
    if (previous.status !== 404) return verifyReceipt(previous)
  }

  const { status, body } = await request('subjects/resolve', {
    subject_id: subjectId,
    emails: identity.emails,
  })
  if (status !== 200 || !body) return failure(status)
  if (body.application_id !== config.applicationId || body.subject_id !== subjectId) {
    return { status: 'blocked', error: 'identity_mismatch' }
  }
  if (body.can_sync_points === false) return { status: 'pending', error: 'identity_unresolved' }
  if (body.can_sync_points !== true || (body.status !== 'linked' && body.status !== 'new')) {
    return { status: 'blocked', error: 'invalid_resolution' }
  }

  const result = await request('point-batches', {
    batch_id: reference,
    entries: [{ reference, subject_id: subjectId, amount, reason, occurred_at: occurredAt }],
  })
  // ZIKAK rolls back the entire batch on a balance error. A later credit can cover a debit.
  if (result.status === 422 && amount < 0) {
    return { status: 'pending', error: 'balance_unavailable' }
  }
  if (
    result.status === 409 &&
    result.body?.error === 'identity_unresolved' &&
    result.body.subject_id === subjectId
  ) {
    return { status: 'pending', error: 'identity_unresolved' }
  }
  if (!result.status || (result.status === 200 && !result.body)) {
    const confirmation = await request(path)
    if (confirmation.status !== 404) return verifyReceipt(confirmation)
  }
  return verifyReceipt(result)
}
