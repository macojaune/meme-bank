import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import env from '#start/env'
import { trackMemeDownloaded, trackZikakEarned } from '#services/umami'
import { trackEvent } from '../../inertia/utils/analytics.js'

function mockWindow(value: object) {
  Object.defineProperty(globalThis, 'window', { value, configurable: true })
}

test.group('Analytics', (group) => {
  group.each.setup(() => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
    return () => {
      if (original) Object.defineProperty(globalThis, 'window', original)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })

  test('does nothing during server-side rendering', async () => {
    Reflect.deleteProperty(globalThis, 'window')
    await trackEvent('waitlist_success')
  })

  test('does nothing when Umami is blocked or has not loaded', async () => {
    mockWindow({})
    await trackEvent('waitlist_submit')
  })

  test('tracks conversions without personal data', async ({ assert }) => {
    const calls: unknown[][] = []
    mockWindow({ umami: { track: (...args: unknown[]) => calls.push(args) } })

    await trackEvent('waitlist_submit')
    await trackEvent('waitlist_success')
    await trackEvent('waitlist_error')
    await trackEvent('preview_search')

    assert.deepEqual(calls, [
      ['waitlist_submit', undefined],
      ['waitlist_success', undefined],
      ['waitlist_error', undefined],
      ['preview_search', undefined],
    ])
  })

  test('keeps the home visit and removes private titles, identifiers and query text', async ({
    assert,
  }) => {
    const layout = await readFile(
      new URL('../../resources/views/inertia_layout.edge', import.meta.url),
      'utf8'
    )
    assert.include(layout, 'data-exclude-search="true"')
    assert.include(layout, 'data-before-send="memebankAnalytics"')
    const script = layout.match(/<script>([\s\S]*?)<\/script>/)![1]
    const browser: { memebankAnalytics?: (type: string, data: object) => object } = {}
    runInNewContext(script, { window: browser })
    const sanitize = browser.memebankAnalytics!
    assert.deepEqual(sanitize('event', { url: '/', title: 'Home' }), { url: '/', title: 'Home' })
    assert.deepEqual(
      sanitize('event', {
        url: '/members/member-id/followers?q=private#token',
        title: 'Private name',
        referrer: '/playlists/playlist-id?search=private',
        name: 'search_started',
      }),
      {
        url: '/members/:id/followers',
        title: 'MemeBank',
        referrer: '/playlists/:id',
        name: 'search_started',
      }
    )
  })

  test('sends only anonymous named server events from known deployments', ({ assert }) => {
    const original = globalThis.fetch
    const origin = env.get('PASSWORD_RESET_ORIGIN')
    const mode = env.get('NODE_ENV')
    const calls: unknown[] = []
    const agents: (string | null)[] = []
    try {
      globalThis.fetch = async (url, init) => {
        agents.push(new Headers(init?.headers).get('User-Agent'))
        calls.push([String(url), JSON.parse(String(init?.body))])
        throw new Error('Simulated analytics outage')
      }
      env.set('NODE_ENV', 'production')
      env.set('PASSWORD_RESET_ORIGIN', 'https://other.invalid')
      trackMemeDownloaded()
      env.set('PASSWORD_RESET_ORIGIN', 'https://dev-memebank.marvinl.com')
      trackZikakEarned(0, 'comment_text')
      trackZikakEarned(2, 'arbitrary text')
      trackZikakEarned(2, 'comment_text')
      trackMemeDownloaded()
      const base = {
        website: '843431ff-54a3-4b20-bcd6-00d495adc690',
        hostname: 'dev-memebank.marvinl.com',
        language: 'fr-FR',
      }
      const endpoint = 'https://analytics.macojaune.com/api/send'
      assert.deepEqual(agents, Array(2).fill('MemeBank/1.0 (AdonisJS; analytics)'))
      assert.deepEqual(calls, [
        [
          endpoint,
          {
            type: 'event',
            payload: {
              ...base,
              url: '/dashboard',
              name: 'zikak_earned',
              data: { amount: 2, reason: 'comment_text' },
            },
          },
        ],
        [
          endpoint,
          { type: 'event', payload: { ...base, url: '/gallery', name: 'meme_downloaded' } },
        ],
      ])
    } finally {
      env.set('NODE_ENV', mode)
      env.set('PASSWORD_RESET_ORIGIN', origin)
      globalThis.fetch = original
    }
  })

  test('tracks only the selected territory or video ID for preview engagement', async ({
    assert,
  }) => {
    const calls: unknown[][] = []
    mockWindow({ umami: { track: (...args: unknown[]) => calls.push(args) } })

    await trackEvent('preview_filter', { region: 'guadeloupe' })
    await trackEvent('preview_video_play', { video_id: 'preview-video-id' })

    assert.deepEqual(calls, [
      ['preview_filter', { region: 'guadeloupe' }],
      ['preview_video_play', { video_id: 'preview-video-id' }],
    ])
  })

  test('does not propagate synchronous tracking failures', async () => {
    mockWindow({
      umami: {
        track: () => {
          throw new Error('Tracker unavailable')
        },
      },
    })
    await trackEvent('waitlist_success')
  })

  test('does not propagate rejected tracking requests', async () => {
    mockWindow({ umami: { track: () => Promise.reject(new Error('Network blocked')) } })
    await trackEvent('preview_video_play', { video_id: 'preview-video-id' })
  })
})
