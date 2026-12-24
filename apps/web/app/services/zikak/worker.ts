import { createHash, randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { deliver, type Identity, type ZikakConfig } from './client.js'

export function syncConfig(env: NodeJS.ProcessEnv): ZikakConfig | null {
  if (env.ZIKAK_SYNC_ENABLED !== 'true') return null
  const {
    ZIKAK_APPLICATION_ID: applicationId,
    ZIKAK_API_ORIGIN: origin,
    ZIKAK_INTEGRATION_TOKEN: token,
  } = env
  const validTarget =
    (applicationId === 'memebank-dev' && env.COOLIFY_BRANCH === 'develop') ||
    (applicationId === 'memebank-prod' && env.COOLIFY_BRANCH === 'main') ||
    (applicationId === 'memebank-local' && env.NODE_ENV !== 'production' && !env.COOLIFY_BRANCH)
  if (!validTarget || !origin || !token || !/^[a-zA-Z0-9_-]{32,128}$/.test(token)) {
    throw new Error('Configuration ZIKAK invalide')
  }
  return { origin, applicationId, token }
}

export function identityFor(user: {
  id: string
  email: string
  verified_email_hash: string | null
}): Identity {
  const address = user.email.trim().toLowerCase()
  const verified = user.verified_email_hash === createHash('sha256').update(address).digest('hex')
  return {
    subject_id: user.id,
    emails: [
      {
        address,
        verified,
        ...(verified ? { verification_source: 'memebank_password_reset' } : {}),
      },
    ],
  }
}

async function claimNext() {
  // A single atomic lease, even during rolling deployments. No transaction stays open over HTTP.
  const { rows } = await db.rawQuery(
    `UPDATE zikak_ledger SET lease = ?, attempts = attempts + 1,
        next_attempt_at = now() + interval '1 minute'
      WHERE reference = (
        SELECT reference FROM zikak_ledger AS candidate
        WHERE status IN ('queued','retry','pending') AND next_attempt_at <= now()
          AND (reverses IS NULL OR EXISTS (
            SELECT 1 FROM zikak_ledger AS gain
            WHERE gain.reference = candidate.reverses AND gain.status = 'sent'
          ))
        ORDER BY next_attempt_at, reference LIMIT 1 FOR UPDATE SKIP LOCKED
      ) RETURNING *`,
    [randomUUID()]
  )
  return rows[0]
}

export async function syncPass(config: ZikakConfig, send = deliver) {
  const binding = await db.rawQuery(
    'UPDATE zikak_settings SET application_id = ? WHERE application_id IS NULL RETURNING application_id',
    [config.applicationId]
  )
  const settings =
    binding.rows[0] ?? (await db.from('zikak_settings').select('application_id').firstOrFail())
  if (settings.application_id !== config.applicationId)
    throw new Error('Application ZIKAK différente')

  for (let count = 0; count < 25; count++) {
    const row = await claimNext()
    if (!row) return
    const user = await db
      .from('users')
      .select('id', 'email', 'verified_email_hash')
      .where('id', row.user_id)
      .first()
    // A published video can outlive its owner. The acknowledged gain already
    // has a bound subject, so a reversal doesn't require a retained email.
    const identity = user ? identityFor(user) : row.reverses ? { subject_id: row.user_id } : null
    const result = identity
      ? await send(
          config,
          identity,
          {
            reference: row.reference,
            subject_id: row.user_id,
            amount: row.amount,
            reason: row.reason,
            occurred_at: row.occurred_at.toISOString(),
          },
          row.attempts > 1
        )
      : ({ status: 'blocked', error: 'missing_account' } as const)

    const entry = db.from('zikak_ledger').where({ reference: row.reference, lease: row.lease })
    if (result.status === 'sent') {
      await entry.update({ status: 'sent', lease: null, receipt: result.receipt, error_code: null })
    } else {
      const base = result.status === 'pending' ? 60 : 5
      const seconds = Math.min(3600, base * 2 ** Math.min(row.attempts - 1, 10))
      await entry.update({
        status: result.status,
        lease: null,
        error_code: result.error,
        next_attempt_at: db.connection().knexRawQuery("now() + ? * interval '1 second'", [seconds]),
      })
      if (
        result.status === 'retry' ||
        ['http_401', 'http_403', 'invalid_config', 'identity_mismatch'].includes(result.error)
      )
        return
    }
  }
}

export function startZikakWorker() {
  let config: ZikakConfig | null
  try {
    config = syncConfig(process.env)
  } catch {
    logger.error('Configuration ZIKAK invalide, envoi suspendu')
    return null
  }
  if (!config) {
    logger.info('Synchronisation ZIKAK désactivée')
    return null
  }
  const enabled = config
  let running: Promise<void> | undefined
  function tick() {
    if (running) return
    running = syncPass(enabled)
      .catch(() => {
        logger.error('Synchronisation ZIKAK interrompue, reprise automatique')
      })
      .finally(() => {
        running = undefined
      })
  }
  const timer = setInterval(tick, 3000)
  tick()
  return {
    async close() {
      clearInterval(timer)
      await running
    },
  }
}
