import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { installErrorReporting, reportClientEvent, resetClientEvents, sendUnsentEvents, stackOf } from "../telemetry"

function stubFetch() {
  const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status: 204 }),
  )
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

const bodies = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as { kind: string; message: string })

// The sender is a lazy chunk that brings the Effect runtime with it. On a
// cold worker that first import can take longer than `vi.waitFor`'s second:
// the first test then saw no request, and its late one landed in the next
// test's count. Load it before any test starts the clock.
beforeAll(async () => {
  await import("../telemetrySend")
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetClientEvents()
  localStorage.clear()
})

describe("reportClientEvent", () => {
  it("posts the event to our own origin", async () => {
    const fetchMock = stubFetch()
    reportClientEvent("auth_stalled", "Clerk did not load", { cause: "auth" })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/telemetry")
    expect(bodies(fetchMock)[0]).toMatchObject({ kind: "auth_stalled", detail: { cause: "auth" } })
  })

  it("cuts detail keys and strings to what the intake accepts, rather than have the whole report refused", async () => {
    const fetchMock = stubFetch()
    reportClientEvent("cloud_sync", "pull failed", { message: "x".repeat(400), ["k".repeat(50)]: 1, ok: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const { detail } = bodies(fetchMock)[0] as unknown as { detail: Record<string, unknown> }
    expect(detail).toEqual({ message: "x".repeat(300), ["k".repeat(40)]: 1, ok: true })
  })

  it("drops repeats and stops at ten events a page", async () => {
    const fetchMock = stubFetch()
    reportClientEvent("js_error", "same")
    reportClientEvent("js_error", "same")
    for (let i = 0; i < 20; i++) reportClientEvent("js_error", `error ${i}`)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(10))
  })

  it("swallows a failed send", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch") }))
    expect(() => reportClientEvent("js_error", "boom")).not.toThrow()
    await vi.waitFor(() => expect(localStorage.getItem("telemetry-unsent")).toContain("boom"))
  })

  it("keeps a report the network would not carry, and sends it late on the next load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch") }))
    reportClientEvent("auth_stalled", "Clerk did not load", { cause: "network" })
    await vi.waitFor(() => expect(localStorage.getItem("telemetry-unsent")).toContain("auth_stalled"))

    const fetchMock = stubFetch()
    const stored = JSON.parse(localStorage.getItem("telemetry-unsent")!) as { at: number }[]
    sendUnsentEvents(stored[0].at + 90_000)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(bodies(fetchMock)[0]).toMatchObject({
      kind: "auth_stalled",
      detail: { cause: "network", late: true, ageS: 90 },
    })
    await vi.waitFor(() => expect(localStorage.getItem("telemetry-unsent")).toBeNull())
  })

  it("keeps a stored report while its late send is pending, and after it fails", async () => {
    const at = Date.UTC(2026, 10, 25)
    localStorage.setItem("telemetry-unsent", JSON.stringify([{ at, event: { kind: "auth_stalled", message: "m", route: "/trips" } }]))
    let fail = (): void => undefined
    const fetchMock = vi.fn(() => new Promise<Response>((_, reject) => (fail = () => reject(new TypeError("Failed to fetch")))))
    vi.stubGlobal("fetch", fetchMock)
    sendUnsentEvents(at + 1000)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem("telemetry-unsent")).toContain("auth_stalled")
    fail()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(JSON.parse(localStorage.getItem("telemetry-unsent")!)).toHaveLength(1)
  })

  it("does not keep a report the server answered, even with an error", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 400 }))
    vi.stubGlobal("fetch", fetchMock)
    reportClientEvent("js_error", "rejected by the server")
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(localStorage.getItem("telemetry-unsent")).toBeNull()
  })

  it("drops stale and malformed leftovers", async () => {
    const fetchMock = stubFetch()
    const now = Date.UTC(2026, 10, 25)
    localStorage.setItem(
      "telemetry-unsent",
      JSON.stringify([
        { at: now - 8 * 24 * 3600_000, event: { kind: "old", message: "m", route: "/" } },
        { at: now, event: { kind: "bad", message: 3, route: "/" } },
        { at: now, event: { kind: "bad_detail", message: "m", route: "/", detail: { nested: {} } } },
        { at: now - 1000, event: { kind: "kept", message: "m", route: "/trips" } },
      ]),
    )
    sendUnsentEvents(now)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(bodies(fetchMock)[0]).toMatchObject({ kind: "kept", route: "/trips", detail: { late: true, ageS: 1 } })
  })
})

describe("installErrorReporting", () => {
  it("reports our own errors and ignores extensions and noise", async () => {
    const fetchMock = stubFetch()
    installErrorReporting()
    window.dispatchEvent(new ErrorEvent("error", { message: "x", error: new TypeError("ours"), filename: `${window.location.origin}/assets/a.js` }))
    window.dispatchEvent(new ErrorEvent("error", { message: "theirs", filename: "chrome-extension://abc/x.js" }))
    window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop limit exceeded" }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(bodies(fetchMock)[0]).toMatchObject({ kind: "js_error", message: "TypeError: ours" })
  })

  it("says where an unhandled rejection came from: its first three frames, within the intake's limit", async () => {
    const fetchMock = stubFetch()
    const target = Object.assign(new EventTarget(), { location: { origin: "https://anthonyl.im" } }) as unknown as Window
    installErrorReporting(target)
    const reason = new TypeError("Failed to fetch")
    reason.stack = [
      "TypeError: Failed to fetch",
      "    at track (https://www.useinflect.ai/inflect-tracking.js:1:240)",
      "    at send (https://anthonyl.im/assets/index-abc.js:2:10)",
      "    at flush (https://anthonyl.im/assets/index-abc.js:3:20)",
      "    at loop (https://anthonyl.im/assets/index-abc.js:4:30)",
    ].join("\n")
    target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(bodies(fetchMock)[0]).toMatchObject({
      kind: "unhandled_rejection",
      message: "TypeError: Failed to fetch",
      detail: {
        stack: "at track (https://www.useinflect.ai/inflect-tracking.js:1:240) | at send (/assets/index-abc.js:2:10) | at flush (/assets/index-abc.js:3:20)",
      },
    })
  })
})

describe("stackOf", () => {
  it("reads Firefox and Safari stacks, bounds the length, and gives nothing without frames", () => {
    expect(stackOf({ stack: "track@https://x.test/a.js:1:2\n@https://x.test/b.js:3:4\n" }, "https://x.test")).toBe("track@/a.js:1:2 | @/b.js:3:4")
    expect(stackOf({ stack: `at ${"f".repeat(400)} (a.js:1:1)` }, "")).toHaveLength(300)
    expect(stackOf(new TypeError("Failed to fetch"), "")).toEqual(expect.any(String))
    expect(stackOf({ stack: "TypeError: Failed to fetch" }, "")).toBeNull()
    expect(stackOf("plain string", "")).toBeNull()
    expect(stackOf(null, "")).toBeNull()
  })
})
