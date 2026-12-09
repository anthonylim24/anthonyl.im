// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { BREATHFLOW_ROUTE_METADATA, DEFAULT_ROUTE_METADATA, LITTLEBITE_ROUTE_METADATA, TRIPS_ROUTE_METADATA } from '../routeMetadata'

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function expectPngAsset(relativePath: string) {
  const assetPath = resolve(process.cwd(), relativePath)
  const asset = readFileSync(assetPath)

  expect(asset.subarray(0, pngSignature.length)).toEqual(pngSignature)
  expect(statSync(assetPath).size).toBeGreaterThan(1024)
}

describe('metadata assets', () => {
  it('links the web app manifest from index.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).toContain('<link rel="manifest" href="/trips.webmanifest" />')
    expect(html.match(/rel="manifest"/g)).toHaveLength(1)
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />')
    expect(html).toContain('<link rel="icon" type="image/png" sizes="192x192" href="/icons/breathflow-192.png" />')
    expect(html).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />')
  })

  it('does not preconnect or prefetch optional analytics hosts from static HTML', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).not.toContain('posthog.com')
  })

  it('does not prefetch unused third-party media hosts from static HTML', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).not.toContain('i.imgur.com')
  })

  it('bootstraps BreathFlow metadata before React hydrates route hooks', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).toContain('data-route-metadata="breathflow"')
    expect(html).toContain("if (window.__routeApp !== 'breathwork') return;")
    expect(html).toContain(`const title = '${BREATHFLOW_ROUTE_METADATA.title}';`)
    expect(html).toContain(`const description = '${BREATHFLOW_ROUTE_METADATA.description}';`)
    expect(html).toContain(`favicon.setAttribute('href', assetBase + '${BREATHFLOW_ROUTE_METADATA.favicon}');`)
  })

  it('bootstraps Little Bite metadata the same way, with its own favicon on disk', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).toContain('data-route-metadata="littlebite"')
    expect(html).toContain("if (window.__routeApp !== 'littlebite') return;")
    expect(html).toContain(`const title = '${LITTLEBITE_ROUTE_METADATA.title}';`)
    expect(html).toContain(`const description = '${LITTLEBITE_ROUTE_METADATA.description}';`)
    expect(html).toContain(`favicon.setAttribute('href', assetBase + '${LITTLEBITE_ROUTE_METADATA.favicon}');`)
    expect(existsSync(resolve(process.cwd(), `public${LITTLEBITE_ROUTE_METADATA.favicon}`))).toBe(true)
  })

  it('defines an installable BreathFlow manifest', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public/site.webmanifest'), 'utf8')
    )

    expect(manifest.name).toBe('BreathFlow')
    expect(manifest.start_url).toBe('/breathwork')
    expect(manifest.display).toBe('standalone')
    expect(manifest.orientation).toBe('portrait-primary')
    expect(manifest.categories).toEqual(
      expect.arrayContaining(['health', 'fitness', 'lifestyle'])
    )
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: '/icons/breathflow-192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        }),
        expect.objectContaining({
          src: '/icons/breathflow-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any maskable',
        }),
        expect.objectContaining({
          src: '/favicon-breath.svg',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        }),
      ])
    )
    expect(manifest.shortcuts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Start Cyclic Sighing',
          url: '/breathwork/session?technique=cyclic_sighing&rounds=30',
        }),
        expect.objectContaining({
          name: 'Start 4-7-8',
          url: '/breathwork/session?technique=four_seven_eight&rounds=16',
        }),
        expect.objectContaining({
          name: 'Progress',
          url: '/breathwork/progress',
        }),
      ])
    )
  })

  it('defines an installable Trips app', () => {
    const trips = JSON.parse(readFileSync(resolve(process.cwd(), 'public/trips.webmanifest'), 'utf8'))

    expect(trips).toMatchObject({ name: 'Trips', short_name: 'Trips', start_url: '/trips', scope: '/trips', display: 'standalone' })
    // Shared links land on /trips, which forwards them to the right trip.
    expect(trips.share_target).toMatchObject({ action: '/trips', method: 'GET' })
    expect(trips.shortcuts).toEqual([{ name: 'New trip', short_name: 'New trip', url: '/trips/new' }])
    const icons = trips.icons as Array<{ src: string; purpose: string }>
    for (const icon of icons) {
      expect(icon.src).toMatch(/trips/)
      expect(existsSync(resolve(process.cwd(), `public${icon.src}`))).toBe(true)
    }
    expect(icons.filter((icon) => icon.purpose === 'maskable').map((icon) => icon.src)).toEqual([
      '/icons/trips-maskable-512.png',
    ])
  })

  it('bootstraps the Trips icons before React runs', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).toContain(`const title = '${TRIPS_ROUTE_METADATA.title}';`)
    expect(html).toContain(`const description = '${TRIPS_ROUTE_METADATA.description}';`)
    expect(html).toContain(`favicon.setAttribute('href', assetBase + '${TRIPS_ROUTE_METADATA.favicon}');`)
    expect(html).toContain(`pngIcon.setAttribute('href', assetBase + '${TRIPS_ROUTE_METADATA.pngIcon}');`)
    expect(html).toContain(`touchIcon.setAttribute('href', assetBase + '${TRIPS_ROUTE_METADATA.touchIcon}');`)
  })

  it('restores the icons index.html links when a route leaves Trips', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

    expect(html).toContain(`<link rel="icon" type="image/svg+xml" href="${DEFAULT_ROUTE_METADATA.favicon}" />`)
    expect(html).toContain(`<link rel="icon" type="image/png" sizes="192x192" href="${DEFAULT_ROUTE_METADATA.pngIcon}" />`)
    expect(html).toContain(`<link rel="apple-touch-icon" sizes="180x180" href="${DEFAULT_ROUTE_METADATA.touchIcon}" />`)
  })

  it('ships concrete PNG install icons for mobile and PWA surfaces', () => {
    expectPngAsset('public/apple-touch-icon.png')
    expectPngAsset('public/apple-touch-icon-trips.png')
    expectPngAsset('public/icons/breathflow-192.png')
    expectPngAsset('public/icons/breathflow-512.png')
    expectPngAsset('public/icons/trips-192.png')
    expectPngAsset('public/icons/trips-512.png')
    expectPngAsset('public/icons/trips-maskable-512.png')
  })

  it('publishes robots and sitemap metadata for crawlable public routes', () => {
    const robots = readFileSync(resolve(process.cwd(), 'public/robots.txt'), 'utf8')
    const sitemap = readFileSync(resolve(process.cwd(), 'public/sitemap.xml'), 'utf8')

    expect(robots).toContain('Sitemap: https://anthonyl.im/sitemap.xml')
    expect(robots).toContain('Disallow: /preview/')
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')

    for (const route of [
      '/',
      '/home',
      '/breathwork',
      '/breathwork/session',
      '/breathwork/progress',
      '/breathwork/settings',
    ]) {
      expect(sitemap).toContain(`<loc>https://anthonyl.im${route === '/' ? '/' : route}</loc>`)
    }
  })

  it('keeps PWA metadata precached for offline install contexts', () => {
    const worker = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8')

    for (const asset of [
      '/trips.webmanifest',
      '/favicon-trips.svg',
      '/apple-touch-icon.png',
      '/apple-touch-icon-trips.png',
      '/icons/breathflow-192.png',
      '/icons/breathflow-512.png',
      '/icons/trips-192.png',
      '/icons/trips-512.png',
      '/icons/trips-maskable-512.png',
      '/robots.txt',
      '/sitemap.xml',
    ]) {
      expect(worker).toContain(`'${asset}'`)
      expect(existsSync(resolve(process.cwd(), `public${asset}`))).toBe(true)
    }
  })
})
