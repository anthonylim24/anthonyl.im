// @vitest-environment node
import type { CaptureResult } from 'posthog-js'
import { describe, expect, it } from 'vitest'
import { appAt, prepareEvent } from '../posthogClient'

const event = (name: string, properties: Record<string, unknown>): CaptureResult => ({
  uuid: 'u',
  event: name,
  properties,
})

describe('appAt', () => {
  it('names the app that owns a path', () => {
    expect(appAt('/')).toBe('lim')
    expect(appAt('/lab')).toBe('lab')
    expect(appAt('/breathwork/session')).toBe('breathwork')
    expect(appAt('/Trips/abc/day/2')).toBe('trips')
    expect(appAt('/korea')).toBe('trips')
    expect(appAt('/sign-up')).toBe('sign-in')
    expect(appAt('/preview/pr/12/littlebite')).toBe('littlebite')
    expect(appAt('/tripsy')).toBe('other')
  })
})

describe('prepareEvent', () => {
  it('tags each event with its app', () => {
    expect(prepareEvent(event('$pageview', { $pathname: '/breathwork' }))?.properties.app).toBe('breathwork')
  })

  it('scrubs invite tokens and query strings from every string', () => {
    const sent = prepareEvent(
      event('$pageview', {
        $pathname: '/trips/join/secret-token',
        $current_url: 'https://anthonyl.im/trips/join/secret-token?ref=x',
        $referrer: 'https://anthonyl.im/sign-in?__clerk_ticket=abc',
      }),
    )
    expect(JSON.stringify(sent)).not.toMatch(/secret-token|__clerk_ticket|ref=x/)
    expect(sent?.properties.$current_url).toBe('https://anthonyl.im/trips/join/[token]?[query]')
  })

  it('drops what a private page would quote', () => {
    for (const name of ['$autocapture', '$rageclick', '$dead_click', '$copy_autocapture']) {
      expect(prepareEvent(event(name, { $pathname: '/trips/abc' }))).toBeNull()
    }
    expect(prepareEvent(event('$pageview', { $pathname: '/trips/abc' }))?.properties.app).toBe('trips')
  })

  it('never sends the tab title, which lags behind the page and names a trip', () => {
    const view = prepareEvent(event('$pageview', { $pathname: '/lab', title: 'Kyoto with Mum · Trips' }))
    expect(view?.properties).not.toHaveProperty('title')
  })

  it('keeps click text on public pages', () => {
    const click = prepareEvent(event('$autocapture', { $pathname: '/breathwork', $el_text: 'Begin' }))
    expect(click?.properties.$el_text).toBe('Begin')
  })

  it('passes replay snapshots through untouched', () => {
    const snapshot = event('$snapshot', { $snapshot_data: ['https://x.test/?q=1'] })
    expect(prepareEvent(snapshot)).toBe(snapshot)
    expect(snapshot.properties.app).toBeUndefined()
  })
})
