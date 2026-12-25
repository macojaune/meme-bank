import env from '#start/env'
import { publicHost } from '../../shared/public_site.js'

const reasons = new Set(['account_activated', 'meme_published', 'comment_text', 'comment_emoji'])

// The worker has no HTTP request. Use the same trusted public origin as the
// email links, never a request header or a member's browser/session details.
async function send(
  name: 'zikak_earned' | 'meme_downloaded',
  data?: { amount: number; reason: string }
) {
  const origin = env.get('PASSWORD_RESET_ORIGIN')
  if (env.get('NODE_ENV') !== 'production' || !origin) return
  if (!['https://dev-memebank.marvinl.com', 'https://' + publicHost].includes(origin)) return

  const response = await fetch('https://analytics.macojaune.com/api/send', {
    method: 'POST',
    // Umami ignores generic server agents even when it responds with HTTP 200.
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'MemeBank/1.0 (AdonisJS; analytics)',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
    body: JSON.stringify({
      type: 'event',
      payload: {
        website: '843431ff-54a3-4b20-bcd6-00d495adc690',
        hostname: new URL(origin).hostname,
        language: 'fr-FR',
        url: name === 'zikak_earned' ? '/dashboard' : '/gallery',
        name,
        data,
      },
    }),
  })
  await response.body?.cancel()
}

export function trackZikakEarned(amount: number, reason: string): void {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !reasons.has(reason)) return
  void send('zikak_earned', { amount, reason }).catch(() => {})
}

export function trackMemeDownloaded(): void {
  void send('meme_downloaded').catch(() => {})
}
