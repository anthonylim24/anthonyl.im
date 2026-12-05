import { afterEach, describe, expect, it, vi } from "vitest"

// The sender is a lazy chunk; these load the queue fresh with that chunk unreachable.
async function telemetryWithSender(load: () => Promise<Record<string, unknown>>) {
  vi.resetModules()
  vi.doMock("../telemetrySend", load)
  return import("../telemetry")
}

const unsent = () => JSON.parse(localStorage.getItem("telemetry-unsent") ?? "[]") as { event: { kind: string } }[]

afterEach(() => {
  vi.doUnmock("../telemetrySend")
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

describe("reportClientEvent when its sender chunk cannot load", () => {
  it("keeps the report for a later load", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetchMock)
    const { reportClientEvent } = await telemetryWithSender(async () => {
      throw new TypeError("Failed to fetch dynamically imported module: /assets/telemetrySend-abc.js")
    })
    reportClientEvent("chunk_load_failed", "Failed to fetch dynamically imported module: /assets/App-abc.js")
    await vi.waitFor(() => expect(unsent().map((entry) => entry.event.kind)).toEqual(["chunk_load_failed"]))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("keeps the report when the chunk stalls past the import deadline", async () => {
    vi.useFakeTimers()
    const { reportClientEvent } = await telemetryWithSender(() => new Promise(() => {}))
    const { IMPORT_DEADLINE_MS } = await import("../lazyRetry")
    reportClientEvent("auth_stalled", "Clerk did not load")
    await vi.advanceTimersByTimeAsync(IMPORT_DEADLINE_MS - 1)
    expect(unsent()).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(unsent().map((entry) => entry.event.kind)).toEqual(["auth_stalled"])
  })
})
