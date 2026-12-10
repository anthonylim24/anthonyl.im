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
    // The router decodes a path and ignores its case, so these are the same pages.
    expect(appAt('/%74rips/%6aoin/x')).toBe('trips')
    expect(appAt('/SIGN-%49N/factor-one')).toBe('sign-in')
    expect(appAt('/Preview/PR/12/Trips')).toBe('trips')
    expect(appAt('/%zz')).toBe('other')
    expect(appAt('/constructor')).toBe('other')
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

  it('keeps clicks, their text and the tab title on every app, Trips and sign-in included', () => {
    for (const path of ['/breathwork', '/trips/abc', '/sign-in']) {
      const click = prepareEvent(event('$autocapture', { $pathname: path, $el_text: 'Begin', title: 'Kyoto · Trips' }))
      expect(click?.properties.$el_text).toBe('Begin')
      expect(click?.properties.title).toBe('Kyoto · Trips')
    }
  })

  it('passes replay snapshots through untouched', () => {
    const snapshot = event('$snapshot', { $snapshot_data: ['https://x.test/?q=1'] })
    expect(prepareEvent(snapshot)).toBe(snapshot)
    expect(snapshot.properties.app).toBeUndefined()
  })
})
