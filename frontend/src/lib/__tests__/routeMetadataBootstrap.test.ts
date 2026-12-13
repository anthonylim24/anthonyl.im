// The inline route-metadata scripts in index.html, run the way a browser meets
// them in production: after the server-injected tags at the top of <head>.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BREATHFLOW_ROUTE_METADATA,
  DEFAULT_ROUTE_METADATA,
  getRouteMetadata,
  LANDING_ROUTE_METADATA,
  LITTLEBITE_ROUTE_METADATA,
  TRIPS_ROUTE_METADATA,
} from '../routeMetadata'

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
const scripts = [...html.matchAll(/<script data-route-metadata="\w+">([\s\S]*?)<\/script>/g)].map((m) => m[1]!)

function serverTags(title: string, description: string, installName: string) {
  return `
    <meta name="description" content="${description}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="apple-mobile-web-app-title" content="${installName}" />
    <meta name="application-name" content="${installName}" />`
}

/** `injected` is what the server writes after `<meta charset>`; the scripts run after it, mid-parse. */
function boot(path: string, injected: string) {
  window.history.replaceState(null, '', path)
  document.head.innerHTML = `${injected}<link rel="icon" type="image/svg+xml" href="/favicon-chat.svg" /><link rel="manifest" href="/trips.webmanifest" /><link rel="icon" type="image/png" sizes="192x192" href="/icons/breathflow-192.png" /><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />`
  for (const code of scripts) new Function(code)()
}

const contents = (selector: string) =>
  [...document.head.querySelectorAll(selector)].map((tag) => tag.getAttribute('content'))

afterEach(() => {
  document.head.innerHTML = ''
})

describe('route metadata bootstrap', () => {
  it('ships four scripts, the shared helper first', () => {
    expect(scripts).toHaveLength(4)
    expect(scripts[0]).toContain('window.__setRouteMeta =')
  })

  it('updates the server-injected tags in place, one of each kind', () => {
    const { title, description } = BREATHFLOW_ROUTE_METADATA
    boot('/breathwork', serverTags(title, 'stale', 'BreathFlow'))

    for (const selector of [
      'meta[name="description"]',
      'meta[property="og:title"]',
      'meta[property="og:description"]',
      'meta[name="twitter:title"]',
      'meta[name="twitter:description"]',
    ]) {
      expect(contents(selector)).toHaveLength(1)
    }
    expect(contents('meta[name="description"]')).toEqual([description])
    expect(document.title).toBe(title)
  })

  it('keeps the trip install name short', () => {
    boot('/trips', serverTags('Trips — Plan trips on a map', 'Plan trips', 'Trips'))
    expect(contents('meta[name="apple-mobile-web-app-title"]')).toEqual(['Trips'])
    expect(contents('meta[name="application-name"]')).toEqual(['Trips'])
  })

  it('gives Trips its own icons, under a preview base too, and leaves the other apps\' alone', () => {
    const icons = () =>
      ['link[rel="icon"][type="image/svg+xml"]', 'link[rel="icon"][type="image/png"]', 'link[rel="apple-touch-icon"]'].map(
        (selector) => document.head.querySelector(selector)?.getAttribute('href'),
      )

    boot('/trips/tokyo/day/1', '')
    expect(icons()).toEqual(['/favicon-trips.svg', '/icons/trips-192.png', '/apple-touch-icon-trips.png'])
    boot('/preview/pr/12/trips', '')
    expect(icons()).toEqual([
      '/preview/pr/12/favicon-trips.svg',
      '/preview/pr/12/icons/trips-192.png',
      '/preview/pr/12/apple-touch-icon-trips.png',
    ])
    boot('/', '')
    expect(icons()).toEqual(['/favicon-chat.svg', '/icons/breathflow-192.png', '/apple-touch-icon.png'])
  })

  it('leaves Lim\'s server tags alone', () => {
    boot('/', serverTags('Lim', 'Meet Lim', 'Lim'))
    expect(contents('meta[property="og:title"]')).toEqual(['Lim'])
    expect(contents('meta[name="apple-mobile-web-app-title"]')).toEqual(['Lim'])
  })

  it('leaves the manifest link the build wrote', () => {
    for (const path of ['/trips', '/trips/tokyo/day/1', '/breathwork', '/']) {
      boot(path, '')
      expect(document.head.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe('/trips.webmanifest')
    }
  })

  // The router's matching: case and a trailing slash ignored, an app's root and its children only.
  it.each([
    ['/', DEFAULT_ROUTE_METADATA],
    ['/lab', LANDING_ROUTE_METADATA],
    ['/Lab', LANDING_ROUTE_METADATA],
    ['/lab/', LANDING_ROUTE_METADATA],
    ['/lab/specimen', DEFAULT_ROUTE_METADATA],
    ['/littlebite', LITTLEBITE_ROUTE_METADATA],
    ['/LittleBite/', LITTLEBITE_ROUTE_METADATA],
    ['/littlebite/extra', DEFAULT_ROUTE_METADATA],
    ['/littlebites', DEFAULT_ROUTE_METADATA],
    ['/preview/pr/12/littlebite', LITTLEBITE_ROUTE_METADATA],
    ['/breathwork', BREATHFLOW_ROUTE_METADATA],
    ['/Breathwork/Session/', BREATHFLOW_ROUTE_METADATA],
    ['/breathworks', DEFAULT_ROUTE_METADATA],
    ['/trips', TRIPS_ROUTE_METADATA],
    ['/Trips', TRIPS_ROUTE_METADATA],
    ['/TRIPS/seoul-2026/day/2', TRIPS_ROUTE_METADATA],
    ['/trips/', TRIPS_ROUTE_METADATA],
    ['/tripsfoo', DEFAULT_ROUTE_METADATA],
    ['/preview/pr/12/Trips', TRIPS_ROUTE_METADATA],
    ['/preview/pr/12/tripsfoo', DEFAULT_ROUTE_METADATA],
    ['/some-404', DEFAULT_ROUTE_METADATA],
  ])('at %s, the inline scripts and getRouteMetadata pick the same app', (path, expected) => {
    expect(getRouteMetadata(path)).toBe(expected)
    boot(path, '')
    const apps = new Map<object, string>([
      [DEFAULT_ROUTE_METADATA, 'chatbot'],
      [LANDING_ROUTE_METADATA, 'lab'],
      [LITTLEBITE_ROUTE_METADATA, 'littlebite'],
      [BREATHFLOW_ROUTE_METADATA, 'breathwork'],
      [TRIPS_ROUTE_METADATA, 'trips'],
    ])
    expect((window as { __routeApp?: string }).__routeApp).toBe(apps.get(expected))
    const scripted =
      expected === TRIPS_ROUTE_METADATA || expected === BREATHFLOW_ROUTE_METADATA || expected === LITTLEBITE_ROUTE_METADATA
    expect(document.title).toBe(scripted ? expected.title : '')
    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe(
      scripted ? `${path.match(/^\/preview\/pr\/\d+/)?.[0] ?? ''}${expected.favicon}` : '/favicon-chat.svg',
    )
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe(
      expected === TRIPS_ROUTE_METADATA || expected === LITTLEBITE_ROUTE_METADATA
        ? `${path.match(/^\/preview\/pr\/\d+/)?.[0] ?? ''}${expected.touchIcon}`
        : '/apple-touch-icon.png',
    )
  })

  it('creates the tags in dev, where nothing is injected', () => {
    boot('/trips/tokyo-2026', '')
    expect(contents('meta[property="og:title"]')).toEqual(['Trips — Plan trips on a map'])
    expect(contents('meta[name="apple-mobile-web-app-title"]')).toEqual(['Trips'])
  })
})
