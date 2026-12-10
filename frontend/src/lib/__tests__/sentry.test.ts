import { beforeEach, describe, expect, it, vi } from "vitest"
import { captureClientError, installSentry, sentryDsn } from "../sentry"
import { scrubEvent, scrubText } from "../privacyScrub"

describe("sentryDsn", () => {
  it("is off without a DSN", () => {
    expect(sentryDsn({ PROD: true })).toBeNull()
    expect(sentryDsn({ PROD: true, VITE_SENTRY_DSN: "  " })).toBeNull()
  })

  it("is off outside a production build, whatever is set", () => {
    expect(sentryDsn({ PROD: false, VITE_SENTRY_DSN: "https://k@o1.ingest.sentry.io/1" })).toBeNull()
  })

  it("is off under Vitest", () => {
    expect(sentryDsn()).toBeNull()
  })

  it("is the DSN in a production build", () => {
    expect(sentryDsn({ PROD: true, VITE_SENTRY_DSN: " https://k@o1.ingest.sentry.io/1 " })).toBe(
      "https://k@o1.ingest.sentry.io/1",
    )
  })
})

describe("with Sentry off", () => {
  it("installs no listeners and captures nothing", () => {
    const add = vi.spyOn(window, "addEventListener")
    installSentry(window, null)
    expect(add).not.toHaveBeenCalled()
    expect(() => captureClientError(new Error("boom"), { app: "trips" }, null)).not.toThrow()
    add.mockRestore()
  })
})

describe("with a DSN", () => {
  const DSN = "https://k@o1.ingest.sentry.io/1"
  const initSentry = vi.fn()
  const captureError = vi.fn()

  /** A window that has not loaded yet, with `dispatch` to send it events. */
  function fakeWindow(readyState: DocumentReadyState = "loading") {
    const target = new EventTarget()
    Object.assign(target, { location: { origin: "https://anthonyl.im" }, document: { readyState } })
    return target as unknown as Window
  }
  const errorEvent = (error: unknown, filename = "https://anthonyl.im/assets/App.js") =>
    Object.assign(new Event("error"), { error, filename })
  const settled = () => vi.waitFor(() => expect(initSentry).toHaveBeenCalled())

  beforeEach(() => {
    vi.resetModules()
    initSentry.mockClear()
    captureError.mockClear()
    vi.doMock("../sentryClient", () => ({ initSentry, captureError }))
  })

  it("loads nothing before the page has loaded", async () => {
    const { installSentry: install } = await import("../sentry")
    install(fakeWindow(), DSN)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(initSentry).not.toHaveBeenCalled()
  })

  it("reports the errors from our own code that happened before it loaded, then stops holding them", async () => {
    const { installSentry: install } = await import("../sentry")
    const target = fakeWindow()
    install(target, DSN)
    const early = new Error("early")
    const rejected = new Error("rejected")
    target.dispatchEvent(errorEvent(early))
    target.dispatchEvent(errorEvent(new Error("extension"), "chrome-extension://abc/x.js"))
    target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: rejected }))
    target.dispatchEvent(new Event("load"))
    await settled()
    expect(initSentry).toHaveBeenCalledWith(DSN)
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledTimes(2))
    expect(captureError.mock.calls.map(([error]) => error)).toEqual([early, rejected])
    // The SDK's own handlers have them from here.
    target.dispatchEvent(errorEvent(new Error("late")))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(captureError).toHaveBeenCalledTimes(2)
  })

  it("starts at once on a page that has already loaded, and a boundary's error goes through", async () => {
    const { installSentry: install, captureClientError: capture } = await import("../sentry")
    install(fakeWindow("complete"), DSN)
    await settled()
    const crash = new Error("crash")
    capture(crash, { app: "trips" }, DSN)
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledWith(crash, { app: "trips" }))
    expect(initSentry).toHaveBeenCalledTimes(1)
  })

  it("holds a boundary's error until the page has loaded", async () => {
    const { installSentry: install, captureClientError: capture } = await import("../sentry")
    const target = fakeWindow()
    install(target, DSN)
    const crash = new Error("crash")
    capture(crash, { app: "lab" }, DSN)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(initSentry).not.toHaveBeenCalled()
    target.dispatchEvent(new Event("load"))
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledWith(crash, { app: "lab" }))
  })

  it("tries the chunk again after a load that failed, and loses nothing held", async () => {
    let fail = true
    vi.doMock("@/lib/lazyRetry", () => ({
      importWithRetry: (load: () => Promise<unknown>) => (fail ? Promise.reject(new Error("chunk")) : load()),
    }))
    const { installSentry: install, captureClientError: capture } = await import("../sentry")
    const target = fakeWindow()
    install(target, DSN)
    const early = new Error("early")
    target.dispatchEvent(errorEvent(early))
    target.dispatchEvent(new Event("load"))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(initSentry).not.toHaveBeenCalled()
    // Still holding: the SDK's handlers are not there yet.
    const second = new Error("second")
    target.dispatchEvent(errorEvent(second))
    fail = false
    const crash = new Error("crash")
    capture(crash, { app: "trips" }, DSN)
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledTimes(3))
    expect(captureError.mock.calls).toEqual([[early, undefined], [second, undefined], [crash, { app: "trips" }]])
    vi.doUnmock("@/lib/lazyRetry")
  })
})

describe("scrubbing", () => {
  it("cuts query strings and invite tokens", () => {
    expect(scrubText("https://anthonyl.im/trips/join/abc123?x=1")).toBe("https://anthonyl.im/trips/join/[token]?[query]")
    expect(scrubText("GET /api/trips?cursor=abc failed")).toBe("GET /api/trips?[query] failed")
    // The router decodes a path and ignores its case, so these open the invite page too.
    for (const link of ["/Trips/JOIN/abc123", "/trips/%6aoin/abc123", "/%54rips/%4Aoin/abc123", "/trips/t1/%69nvites/abc123", "/trips/t1/Invites/abc123"]) {
      expect(scrubText(`https://anthonyl.im${link}`)).not.toContain("abc123")
    }
    expect(scrubText("/trips/t1/day/abc123")).toBe("/trips/t1/day/abc123")
  })

  it("scrubs every string of an event, a rejected object's copy included", () => {
    const event = scrubEvent({
      message: "at /trips/t1/invites/tok9",
      exception: { values: [{ value: "GET https://x.test/a?key=1 failed" }] },
      request: { url: "https://anthonyl.im/trips/join/abc123", headers: { Referer: "https://anthonyl.im/trips/join/abc123", "User-Agent": "UA" } },
      extra: { __serialized__: { url: "/api/trips?token=abc", link: "/trips/join/abc123", status: 500 } },
    })
    expect(event.message).toBe("at /trips/t1/invites/[token]")
    expect(event.exception.values[0].value).toBe("GET https://x.test/a?[query] failed")
    expect(event.request.url).toBe("https://anthonyl.im/trips/join/[token]")
    expect(event.request.headers).toEqual({ Referer: "https://anthonyl.im/trips/join/[token]", "User-Agent": "UA" })
    expect(event.extra.__serialized__).toEqual({ url: "/api/trips?[query]", link: "/trips/join/[token]", status: 500 })
  })

  it("leaves stack frames as they are", () => {
    const frames = [{ filename: "https://anthonyl.im/assets/App-abc.js?v=1" }]
    const event = scrubEvent({ exception: { values: [{ value: "x", stacktrace: { frames } }] } })
    expect(event.exception.values[0].stacktrace.frames).toEqual([{ filename: "https://anthonyl.im/assets/App-abc.js?v=1" }])
  })
})
