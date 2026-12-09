// @vitest-environment node
// Runs public/sw.js against an in-memory Cache Storage and a fake fetch.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://anthonyl.im'
const source = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8')
const version = source.match(/CACHE_VERSION = '([^']+)'/)![1]
const runtimeLimit = Number(source.match(/RUNTIME_MAX_ENTRIES = (\d+)/)![1])

type Req = { url: string; method: string; mode: string; destination: string; cache?: string }
type Listener = (event: unknown) => void

const keyOf = (req: string | Req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href

function basic(body: string, contentType = 'text/html; charset=utf-8', status = 200): Response {
  const res = new Response(body, { status, headers: { 'Content-Type': contentType } })
  Object.defineProperty(res, 'type', { value: 'basic' })
  return res
}

function loadWorker(fetchImpl: (req: string | Req) => Promise<Response>) {
  const store = new Map<string, Map<string, Response>>()
  let writes: Promise<void> = Promise.resolve()
  /** Cache writes wait until the returned function is called. */
  const holdWrites = () => {
    let release = (): void => undefined
    writes = new Promise((resolve) => (release = resolve))
    return release
  }
  const open = async (name: string) => {
    if (!store.has(name)) store.set(name, new Map())
    const entries = store.get(name)!
    return {
      put: async (req: string | Req, res: Response) => {
        await writes
        entries.set(keyOf(req), res)
      },
      match: async (req: string | Req) => entries.get(keyOf(req))?.clone(),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      delete: async (req: string | Req) => entries.delete(keyOf(req)),
    }
  }
  const caches = {
    open,
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
    match: async (req: string | Req) => {
      for (const entries of store.values()) {
        const hit = entries.get(keyOf(req))
        if (hit) return hit.clone()
      }
      return undefined
    },
  }
  const listeners: Record<string, Listener> = {}
  const enablePreload = vi.fn(async () => undefined)
  const self = {
    location: new URL(ORIGIN),
    registration: { navigationPreload: { enable: enablePreload } },
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn
    },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
  }
  const fetch = vi.fn(fetchImpl)
  // Looked up at call time, so vi.useFakeTimers() reaches the worker too.
  const timers = {
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  }
  runInNewContext(source, { self, caches, fetch, URL, Response, Promise, Set, ...timers })

  const extend = async (type: string, data: object = {}) => {
    let pending: Promise<unknown> = Promise.resolve()
    listeners[type]!({ ...data, waitUntil: (p: Promise<unknown>) => (pending = p) })
    await pending
  }
  /** Dispatch a fetch event; `settled` waits for the work the worker kept going with waitUntil. */
  const dispatch = (path: string, init: Partial<Req> = {}, extra: object = {}) => {
    let response: Promise<Response> | undefined
    const background: Promise<unknown>[] = []
    listeners.fetch!({
      request: { url: new URL(path, ORIGIN).href, method: 'GET', mode: 'no-cors', destination: '', ...init },
      respondWith: (p: Promise<Response>) => (response = p),
      waitUntil: (p: Promise<unknown>) => background.push(p),
      ...extra,
    })
    // waitUntil can be called again while earlier work is pending: wait until a pass adds nothing.
    const settled = async () => {
      let seen = -1
      while (seen !== background.length) {
        seen = background.length
        await Promise.all(background)
      }
    }
    return { response, settled }
  }
  const request = async (path: string, init: Partial<Req> = {}) => {
    const { response, settled } = dispatch(path, init)
    const res = response ? await response : undefined
    await settled()
    return res
  }
  const NAVIGATE = { mode: 'navigate', destination: 'document' }
  const navigate = (path: string) => request(path, NAVIGATE)
  const startNavigation = (path: string, extra: object = {}) => dispatch(path, NAVIGATE, extra)
  const cached = (name: string) => [...(store.get(name)?.keys() ?? [])].map((url) => url.replace(ORIGIN, ''))
  const cachedText = (name: string, path: string) => store.get(name)?.get(`${ORIGIN}${path}`)?.clone().text()
  return { self, fetch, store, extend, request, dispatch, navigate, startNavigation, cached, cachedText, enablePreload, holdWrites }
}

describe('sw.js', () => {
  it('installs without skipping the wait, and skips only when the page asks', async () => {
    const sw = loadWorker(async () => basic('<html>'))
    await sw.extend('install')
    expect(sw.self.skipWaiting).not.toHaveBeenCalled()
    expect(sw.cached(version)).toEqual(expect.arrayContaining(['/', '/lab', '/littlebite', '/breathwork', '/trips']))
    expect(sw.cached(version)).not.toContain('/trips/korea-2026')

    await sw.extend('message', { data: { type: 'SKIP_WAITING' } })
    expect(sw.self.skipWaiting).toHaveBeenCalledTimes(1)
  })

  it('keeps one shell per app, without the query', async () => {
    const sw = loadWorker(async () => basic('<html>'))
    await sw.navigate('/trips/abc123/day/3?instagram=https%3A%2F%2Fwww.instagram.com%2Fp%2Fabc')
    await sw.navigate('/trips/korea-2026')
    await sw.navigate('/korea/day/day-2')
    await sw.navigate('/breathwork/session?technique=cyclic_sighing&rounds=30')
    await sw.navigate('/lab')
    await sw.navigate('/littlebite')
    await sw.navigate('/some/unknown/page')
    expect(sw.cached(version).sort()).toEqual(['/', '/breathwork', '/lab', '/littlebite', '/trips'])
  })

  it('files each page under the app the router sends it to, case and trailing slash ignored', async () => {
    const sw = loadWorker(async () => basic('<html>'))
    const storedUnder = async (path: string) => {
      sw.store.clear()
      await sw.navigate(path)
      return sw.cached(version)
    }
    expect(await storedUnder('/Breathwork')).toEqual(['/breathwork'])
    expect(await storedUnder('/BREATHWORK/session')).toEqual(['/breathwork'])
    expect(await storedUnder('/breathwork/')).toEqual(['/breathwork'])
    expect(await storedUnder('/LAB')).toEqual(['/lab'])
    expect(await storedUnder('/lab/')).toEqual(['/lab'])
    expect(await storedUnder('/LittleBite/')).toEqual(['/littlebite'])
    expect(await storedUnder('/littlebite/extra')).toEqual(['/'])
    expect(await storedUnder('/Trips/abc')).toEqual(['/trips'])
    expect(await storedUnder('/korea/day/2')).toEqual(['/trips'])
    expect(await storedUnder('/breathworkshop')).toEqual(['/'])
    expect(await storedUnder('/tripsy')).toEqual(['/'])
    expect(await storedUnder('/koreatown')).toEqual(['/'])
    expect(await storedUnder('/TRIPS/join/tok123')).toEqual([])
    expect(await storedUnder('/Trips/Join/tok123')).toEqual([])
    expect(await storedUnder('/Sign-In')).toEqual([])
  })

  it('never stores invite links, sign-in pages or files opened directly', async () => {
    const sw = loadWorker(async (req) =>
      keyOf(req).endsWith('.txt') ? basic('User-agent: *', 'text/plain') : basic('<html>'),
    )
    await sw.navigate('/trips/join/secret-token')
    await sw.navigate('/sign-in#/factor-one')
    await sw.navigate('/sign-up')
    await sw.navigate('/robots.txt')
    expect(sw.cached(version)).toEqual([])
  })

  it('keeps the static pages apart from the SPA shell', async () => {
    const sw = loadWorker(async () => basic('<html>static'))
    await sw.navigate('/privacy')
    expect(sw.cached(version)).toEqual(['/privacy'])
  })

  it('keeps waiting on a slow static page rather than answer with an app shell', async () => {
    vi.useFakeTimers()
    try {
      let release = (): void => undefined
      let stalled = false
      const sw = loadWorker(async () =>
        stalled ? new Promise<Response>((resolve) => (release = () => resolve(basic('<html>privacy')))) : basic('<html>lim'),
      )
      await sw.navigate('/')
      stalled = true
      for (const path of ['/privacy', '/terms', '/home', '/sms-consent']) {
        const { response } = sw.startNavigation(path)
        let answered = false
        void response!.then(() => (answered = true))
        await vi.advanceTimersByTimeAsync(10_000)
        expect(answered).toBe(false)
        release()
        expect(await (await response!).text()).toBe('<html>privacy')
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers an offline static page from its own copy only', async () => {
    let online = true
    const sw = loadWorker(async (req) => {
      if (!online) throw new TypeError('Failed to fetch')
      return basic(`<html>${keyOf(req)}`)
    })
    await sw.navigate('/')
    await sw.navigate('/terms')
    online = false
    expect(await (await sw.navigate('/terms'))!.text()).toBe(`<html>${ORIGIN}/terms`)
    expect((await sw.navigate('/privacy'))!.type).toBe('error')
  })

  it('answers an offline navigation from its app shell', async () => {
    let online = true
    const sw = loadWorker(async (req) => {
      if (!online) throw new TypeError('Failed to fetch')
      return basic(`<html>${keyOf(req)}`)
    })
    await sw.navigate('/breathwork')
    await sw.navigate('/')
    online = false
    expect(await (await sw.navigate('/breathwork/progress'))!.text()).toBe(`<html>${ORIGIN}/breathwork`)
    expect(await (await sw.navigate('/trips/join/abc'))!.text()).toBe(`<html>${ORIGIN}/`)
  })

  it('answers a stalled navigation from its cached shell, then stores the late answer', async () => {
    vi.useFakeTimers()
    try {
      let release = (): void => undefined
      let stalled = false
      const sw = loadWorker(async () =>
        stalled ? new Promise<Response>((resolve) => (release = () => resolve(basic('<html>v2')))) : basic('<html>v1'),
      )
      await sw.navigate('/trips')
      stalled = true

      const { response, settled } = sw.startNavigation('/trips/abc/day/2')
      await vi.advanceTimersByTimeAsync(3999)
      let answered = false
      void response!.then(() => (answered = true))
      await vi.advanceTimersByTimeAsync(0)
      expect(answered).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await (await response!).text()).toBe('<html>v1')

      release()
      await settled()
      expect(await sw.cachedText(version, '/trips')).toBe('<html>v2')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps waiting on a slow page that has no shell of its own', async () => {
    vi.useFakeTimers()
    try {
      let release = (): void => undefined
      let stalled = false
      const sw = loadWorker(async () =>
        stalled ? new Promise<Response>((resolve) => (release = () => resolve(basic('<html>invite')))) : basic('<html>root'),
      )
      await sw.navigate('/')
      stalled = true
      const { response } = sw.startNavigation('/trips/join/secret')
      await vi.advanceTimersByTimeAsync(10_000)
      release()
      expect(await (await response!).text()).toBe('<html>invite')
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers with the navigation preload when the browser made one', async () => {
    const sw = loadWorker(async () => basic('<html>fetched'))
    await sw.extend('activate')
    expect(sw.enablePreload).toHaveBeenCalled()
    const { response, settled } = sw.startNavigation('/lab', { preloadResponse: Promise.resolve(basic('<html>preloaded')) })
    expect(await (await response!).text()).toBe('<html>preloaded')
    await settled()
    expect(sw.fetch).not.toHaveBeenCalled()
    expect(await sw.cachedText(version, '/lab')).toBe('<html>preloaded')
  })

  it('refreshes unhashed public files behind a cached answer', async () => {
    let body = 'old'
    const sw = loadWorker(async () => basic(body, 'image/jpeg'))
    expect(await (await sw.request('/og-chatbot.jpg?v=3', { destination: 'image' }))!.text()).toBe('old')
    body = 'new'
    expect(await (await sw.request('/og-chatbot.jpg?v=3', { destination: 'image' }))!.text()).toBe('old')
    expect(await (await sw.request('/og-chatbot.jpg?v=3', { destination: 'image' }))!.text()).toBe('new')
  })

  it('serves hashed bundles from cache without asking the network again', async () => {
    const sw = loadWorker(async () => basic('code', 'text/javascript'))
    await sw.request('/assets/index-abc.js', { destination: 'script' })
    await sw.request('/assets/index-abc.js', { destination: 'script' })
    expect(sw.fetch).toHaveBeenCalledTimes(1)
  })

  it('answers a bundle without waiting for its cache write', async () => {
    const sw = loadWorker(async () => basic('code', 'text/javascript'))
    const release = sw.holdWrites()
    const { response, settled } = sw.dispatch('/assets/index-abc.js', { destination: 'script' })
    expect(await (await response!).text()).toBe('code')
    expect(sw.cached(`${version}-runtime`)).toEqual([])
    release()
    await settled()
    expect(sw.cached(`${version}-runtime`)).toEqual(['/assets/index-abc.js'])
  })

  it('keeps a whole build of bundles, and trims the oldest as new ones arrive', async () => {
    const sw = loadWorker(async () => basic('code', 'text/javascript'))
    const fetchBundles = async (from: number, to: number) => {
      for (let i = from; i < to; i++) await sw.request(`/assets/chunk-${i}.js`, { destination: 'script' })
    }
    await fetchBundles(0, 300)
    expect(sw.cached(`${version}-runtime`)).toHaveLength(300)

    await fetchBundles(300, runtimeLimit + 100)
    const kept = sw.cached(`${version}-runtime`)
    expect(kept).toHaveLength(runtimeLimit)
    expect(kept).toContain(`/assets/chunk-${runtimeLimit + 99}.js`)
    expect(kept).not.toContain('/assets/chunk-0.js')
  })

  it('leaves the API, Clerk, previews and the worker itself to the network', async () => {
    const sw = loadWorker(async () => basic('{}', 'application/json'))
    for (const path of ['/api/korea/places', '/api/trips', '/__clerk/v1/client', '/preview/pr/3/', '/sw.js']) {
      expect(await sw.request(path, { destination: 'script' })).toBeUndefined()
    }
  })

  it('hands a preloaded API or Clerk navigation to the page, so its request is sent once', async () => {
    const sw = loadWorker(async () => basic('fetched'))
    for (const path of ['/__clerk/v1/oauth_callback?code=once', '/api/trips']) {
      const preloaded = basic('preloaded')
      const { response } = sw.startNavigation(path, { preloadResponse: Promise.resolve(preloaded) })
      expect(await response).toBe(preloaded)
    }
    expect(sw.fetch).not.toHaveBeenCalled()
    expect(sw.cached(version)).toEqual([])

    // A browser without navigation preload resolves it to undefined.
    const { response } = sw.startNavigation('/__clerk/v1/oauth_callback?code=once', { preloadResponse: Promise.resolve(undefined) })
    expect(await (await response!).text()).toBe('fetched')
    expect(sw.fetch).toHaveBeenCalledTimes(1)
  })

  it('drops old caches, trims the runtime cache, and never navigates clients on activate', async () => {
    const sw = loadWorker(async () => basic('x', 'text/javascript'))
    sw.store.set('korea-offline-v1', new Map())
    sw.store.set('korea-offline-v1-korea-api', new Map())
    const runtime = new Map<string, Response>()
    const seeded = runtimeLimit + 50
    for (let i = 0; i < seeded; i++) runtime.set(`${ORIGIN}/assets/chunk-${i}.js`, basic('x'))
    sw.store.set(`${version}-runtime`, runtime)

    await sw.extend('activate')

    expect([...sw.store.keys()]).toEqual([`${version}-runtime`])
    expect(runtime.size).toBe(runtimeLimit)
    expect(runtime.has(`${ORIGIN}/assets/chunk-0.js`)).toBe(false)
    expect(runtime.has(`${ORIGIN}/assets/chunk-${seeded - 1}.js`)).toBe(true)
    expect(sw.self.clients.claim).toHaveBeenCalled()
    expect(sw.self.clients.matchAll).not.toHaveBeenCalled()
  })
})
