// Trips is the only installable PWA, but this worker serves every app's shell
// offline. Bump CACHE_VERSION on every behaviour change (AGENTS.md, "Service
// Worker / Caching Contract").
const CACHE_VERSION = 'korea-offline-v24'
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`
// Hashed bundles pile up across deploys, so each new one trims the oldest
// beyond this. One build is about 300 files; a visitor who opens every app
// keeps all of the current build plus the last one's.
const RUNTIME_MAX_ENTRIES = 600
// A navigation still unanswered after this long is served from the cached
// shell, if there is one, while the network request carries on and refreshes
// that copy. A connection that stalls without failing (a lost QUIC stream, a
// filtering network) would otherwise leave a blank tab until a manual reload.
const NAVIGATION_DEADLINE_MS = 4000

// One cached shell per app (see shellKey). Precached so a first offline
// launch of any app works.
const APP_SHELL = [
  '/',
  '/lab',
  '/littlebite',
  '/breathwork',
  '/trips',
  '/trips.webmanifest',
  '/favicon-breath.svg',
  '/favicon-chat.svg',
  '/favicon-littlebite.svg',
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
]
const CACHEABLE_DESTINATIONS = new Set(['script', 'style', 'font', 'image', 'manifest'])

// Server-rendered HTML that is not the SPA shell (server/src/staticPages.ts;
// server/src/staticPages.test.ts fails when the two lists drift). Matched
// exactly, like the server's routes: `/Privacy` is the SPA's 404 page.
const STATIC_PAGES = new Set(['/home', '/privacy', '/terms', '/sms-consent', '/littlebite/privacy', '/littlebite/support'])

function cachePutSafe(cache, request, response) {
  return cache.put(request, response).catch(() => undefined)
}

async function cacheAppShell() {
  const cache = await caches.open(CACHE_VERSION)
  await Promise.allSettled(
    APP_SHELL.map(async (url) => {
      const response = await fetch(url, { cache: 'reload' })
      if (response.ok) {
        await cachePutSafe(cache, url, response)
      }
    })
  )
}

// No skipWaiting() here: an update waits until the page says it is safe to
// swap (lib/serviceWorker.ts posts SKIP_WAITING), so a deploy never reloads a
// tab mid-chat or mid-breath. The first install activates straight away
// because there is no older worker to wait for.
self.addEventListener('install', (event) => {
  event.waitUntil(cacheAppShell())
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

async function pruneRuntimeCache() {
  const cache = await caches.open(RUNTIME_CACHE)
  const keys = await cache.keys()
  // keys() lists in insertion order, so the oldest go first.
  const excess = keys.length - RUNTIME_MAX_ENTRIES
  if (excess > 0) {
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)))
  }
}

// The browser starts a navigation's request while the worker is still booting
// (a cold start can take hundreds of ms on a phone) and hands it over as
// event.preloadResponse.
function enableNavigationPreload() {
  const preload = self.registration && self.registration.navigationPreload
  return preload ? preload.enable().catch(() => undefined) : Promise.resolve()
}

// Pages reload themselves (controllerchange in lib/serviceWorker.ts) when it
// is safe to; the worker never navigates a client.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    enableNavigationPreload()
      .then(() => caches.keys())
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith('breathflow-offline-') ||
                  key.startsWith('korea-offline-')) &&
                key !== CACHE_VERSION &&
                key !== RUNTIME_CACHE,
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => pruneRuntimeCache())
      .then(() => self.clients.claim())
  )
})

/**
 * The cache key for a navigation. Every SPA route is the same index.html
 * (only the server-injected preview tags differ per app), so each app keeps
 * one copy under its root, without the query: invite tokens and shared links
 * (`?instagram=`, `?url=`) never reach Cache Storage. `null` means do not
 * store this response.
 */
function shellKey(pathname) {
  if (STATIC_PAGES.has(pathname)) return pathname
  // A file opened directly (robots.txt, an image) is not a shell.
  if (/\.[a-z0-9]+$/i.test(pathname)) return null
  // The router's matching, as the boot script in index.html does it: case
  // and a trailing slash ignored, a prefix only as whole path segments.
  const at = (pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname).toLowerCase()
  const under = (base) => at === base || at.startsWith(base + '/')
  if (under('/trips/join') || under('/sign-in') || under('/sign-up')) return null
  if (under('/breathwork')) return '/breathwork'
  if (under('/trips') || under('/korea')) return '/trips'
  if (at === '/lab') return '/lab'
  if (at === '/littlebite') return '/littlebite'
  return '/'
}

// Every SPA route is the same index.html, so any app's shell can stand in for
// another. A static page is not the SPA: only its own copy will do.
async function cachedShell(key) {
  const cache = await caches.open(CACHE_VERSION)
  const own = key && (await cache.match(key))
  if (own || STATIC_PAGES.has(key)) return own || null
  return (await cache.match('/')) || null
}

function networkFirstNavigation(event, request, pathname) {
  const key = shellKey(pathname)
  // Started before anything else awaits, so waitUntil below is called while
  // the event is still dispatching.
  const network = Promise.resolve(event.preloadResponse)
    .then((preloaded) => preloaded || fetch(request))
    .then((response) => {
      const isHtml = (response.headers.get('Content-Type') || '').includes('text/html')
      if (key && response.ok && isHtml) {
        // Stored behind the answer. cache.put reads the whole body, so
        // awaiting it would hold the page until the last byte arrived.
        const copy = response.clone()
        event.waitUntil(caches.open(CACHE_VERSION).then((cache) => cachePutSafe(cache, key, copy)))
      }
      return response
    })
  // Keeps the worker alive to finish (and store) the network answer even
  // when the cached shell went out first.
  event.waitUntil(network.catch(() => undefined))

  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, NAVIGATION_DEADLINE_MS, null)
  })
  // A slow page with no shell of its own (an invite link, a file) keeps
  // waiting; only a failed one falls back to the root shell.
  return Promise.race([network, deadline])
    .then(async (answered) => answered || (key && (await cachedShell(key))) || network)
    .catch(async () => (await cachedShell(key)) || Response.error())
    .finally(() => clearTimeout(timer))
}

// Content-hashed bundles never change under a name.
async function cacheFirst(event, request) {
  const cached = await caches.match(request)
  if (cached) {
    return cached
  }

  const response = await fetch(request)
  if (response.ok && response.type === 'basic') {
    const copy = response.clone()
    event.waitUntil(
      caches
        .open(RUNTIME_CACHE)
        .then((cache) => cachePutSafe(cache, request, copy))
        .then(() => pruneRuntimeCache())
        .catch(() => undefined),
    )
  }
  return response
}

// Unhashed public files (favicons, /og-*.jpg, /legal.css, the manifest) can
// change in place: answer from cache, refresh it behind the scenes.
async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(RUNTIME_CACHE)
  const cached = (await cache.match(request)) || (await caches.match(request))
  const networked = fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      return cachePutSafe(cache, request, response.clone()).then(() => response)
    }
    return response
  })
  if (cached) {
    event.waitUntil(networked.catch(() => undefined))
    return cached
  }
  return networked
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') {
    return
  }

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) {
    return
  }

  // Remote PR previews must never be intercepted — they live under
  // /preview/pr/:n/ with their own hashed assets. Caching them in the
  // production SW would pin reviewers to a stale preview (or worse,
  // serve production HTML for a preview URL).
  if (url.pathname === '/preview' || url.pathname.startsWith('/preview/')) {
    return
  }

  // Never intercept the SW script itself — the browser uses a special update
  // path that bypasses the existing SW, but we belt-and-suspender it.
  if (url.pathname === '/sw.js') {
    return
  }

  // PostHog through our proxy (server/src/posthogProxy.ts): its scripts are
  // versioned upstream and its posts are not ours to cache.
  if (url.pathname.startsWith('/_lens/')) {
    return
  }

  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__clerk/')) {
    // Navigation preload has already sent a navigation's request by the time
    // this runs. Left unanswered, the browser drops that response and sends
    // the request again, and Clerk's OAuth callback takes its one-time code
    // once only: the repeat ended sign-in on authorization_invalid.
    if (request.mode === 'navigate' && event.preloadResponse) {
      event.respondWith(
        Promise.resolve(event.preloadResponse).then((preloaded) => preloaded || fetch(request)),
      )
    }
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(event, request, url.pathname))
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(event, request))
    return
  }

  if (CACHEABLE_DESTINATIONS.has(request.destination)) {
    event.respondWith(staleWhileRevalidate(event, request))
  }
})
