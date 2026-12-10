import { beforeEach, describe, expect, it, vi } from "vitest"
import { captureClientError, installSentry, sentryDsn } from "../sentry"
import { scrubEvent, scrubText } from "../sentryScrub"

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
})

describe("scrubbing", () => {
  it("cuts query strings and invite tokens", () => {
    expect(scrubText("https://anthonyl.im/trips/join/abc123?x=1")).toBe("https://anthonyl.im/trips/join/[token]?[query]")
  })

  it("scrubs the page address, the referrer and the error's words", () => {
    const event = scrubEvent({
      message: "at /trips/t1/invites/tok9",
      exception: { values: [{ value: "GET https://x.test/a?key=1 failed" }] },
      request: { url: "https://anthonyl.im/trips/join/abc123", headers: { Referer: "https://anthonyl.im/trips/join/abc123", "User-Agent": "UA" } },
    })
    expect(event.message).toBe("at /trips/t1/invites/[token]")
    expect(event.exception.values[0].value).toBe("GET https://x.test/a?[query] failed")
    expect(event.request.url).toBe("https://anthonyl.im/trips/join/[token]")
    expect(event.request.headers).toEqual({ Referer: "https://anthonyl.im/trips/join/[token]", "User-Agent": "UA" })
  })
})
