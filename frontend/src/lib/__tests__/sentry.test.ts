import { describe, expect, it, vi } from "vitest"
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
