import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useNow } from "../useNow"

describe("useNow", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-07-10T08:00:20Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("ticks on the minute boundary", () => {
    const { result } = renderHook(() => useNow())
    expect(result.current.toISOString()).toBe("2026-07-10T08:00:20.000Z")
    act(() => {
      vi.advanceTimersByTime(40_100)
    })
    expect(result.current.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-07-10T08:01:00Z"))
  })

  it("reads the time again at once when it is switched back on", () => {
    const { result, rerender } = renderHook(({ on }) => useNow(60_000, on), { initialProps: { on: false } })
    // Hours pass with the clock stopped (a day panel for a day that is not today).
    act(() => {
      vi.setSystemTime(new Date("2026-07-10T23:59:30Z"))
    })
    rerender({ on: true })
    act(() => {
      vi.advanceTimersByTime(0)
    })
    // Not the time it mounted with, and not half a minute later at the next boundary.
    expect(result.current.toISOString()).toBe("2026-07-10T23:59:30.000Z")
  })
})
