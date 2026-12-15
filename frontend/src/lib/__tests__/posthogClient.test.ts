// @vitest-environment node
import type { CaptureResult } from 'posthog-js'
import { describe, expect, it } from 'vitest'
import { appAt, maskInput, prepareEvent, replayRequest } from '../posthogClient'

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

  it('scrubs invite tokens and query strings from the addresses and typed text in a replay snapshot', () => {
    const snapshot = event('$snapshot', {
      $snapshot_data: [
        { type: 4, data: { href: 'https://anthonyl.im/trips/join/secret-token?x=1', width: 1, height: 1 }, timestamp: 1 },
        { type: 5, data: { tag: '$url_changed', payload: { href: 'https://anthonyl.im/trips/join/secret-token' } }, timestamp: 2 },
        { type: 3, data: { source: 5, id: 7, text: 'https://anthonyl.im/trips/join/secret-token', isChecked: false }, timestamp: 3 },
        { type: 2, data: 'gzipped', timestamp: 4 },
      ],
    })
    const sent = prepareEvent(snapshot)
    expect(JSON.stringify(sent)).not.toMatch(/secret-token|x=1/)
    const [meta, custom, input, full] = sent?.properties.$snapshot_data as { data: unknown }[]
    expect(meta.data).toEqual({ href: 'https://anthonyl.im/trips/join/[token]?[query]', width: 1, height: 1 })
    expect(custom.data).toEqual({ tag: '$url_changed', payload: { href: 'https://anthonyl.im/trips/join/[token]' } })
    expect(input.data).toMatchObject({ text: 'https://anthonyl.im/trips/join/[token]' })
    expect(full.data).toBe('gzipped')
    expect(sent?.properties.app).toBeUndefined()
  })

  it('scrubs a snapshot that carries a single record', () => {
    const sent = prepareEvent(event('$snapshot', { $snapshot_data: { type: 4, data: { href: '/trips/join/secret-token' } } }))
    expect(sent?.properties.$snapshot_data).toEqual({ type: 4, data: { href: '/trips/join/[token]' } })
  })
})

describe('maskInput', () => {
  const field = (type: string) => ({ type, hasAttribute: () => false }) as unknown as HTMLElement

  it('records what an input shows, minus invite tokens and queries', () => {
    expect(maskInput('https://anthonyl.im/trips/join/secret-token', field('text'))).toBe('https://anthonyl.im/trips/join/[token]')
    expect(maskInput('https://anthonyl.im/sign-in?__clerk_ticket=abc', field('url'))).toBe('https://anthonyl.im/sign-in?[query]')
    expect(maskInput('Kyoto in April', field('text'))).toBe('Kyoto in April')
  })

  it('keeps password fields masked', () => {
    expect(maskInput('hunter2', field('password'))).toBe('*******')
    const shown = { type: 'text', hasAttribute: (name: string) => name === 'data-rr-is-password' } as unknown as HTMLElement
    expect(maskInput('hunter2', shown)).toBe('*******')
  })
})

describe('private inbox data', () => {
  it('drops Gmail and consent traffic from the network recording', () => {
    for (const host of ['gmail.googleapis.com', 'accounts.google.com', 'oauth2.googleapis.com']) {
      expect(replayRequest({ name: 'https://' + host + '/path', headers: { Authorization: 'secret' } })).toBeNull()
    }
    expect(replayRequest({ name: '/api/trips/example/bookings/parse', body: 'private' })).toBeNull()
    for (const path of ['journal/day-1', 'photo-landmark']) {
      expect(replayRequest({name:'https://example.org/api/trips/example/'+path, body:'private JPEG'})).toBeNull()
    }
    const paste = { hasAttribute: () => false, closest: (selector: string) => selector === '.ph-no-capture' } as unknown as HTMLElement
    expect(maskInput('inbox', paste)).toBe('*****')
    expect(replayRequest({ name: 'https://example.org/path?q=1' })).toEqual({ name: 'https://example.org/path?[query]' })
  })

  it('scrubs message ids from resource spans even without a hostname', () => {
    const sent = prepareEvent(event('$snapshot', {
      $snapshot_data: { type: 5, data: { url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/privateId?format=full',
        path: '/gmail/v1/users/me/messages/privateId' } },
    }))
    expect(JSON.stringify(sent)).not.toMatch(/gmail|privateId|format=full/)
  })
})
