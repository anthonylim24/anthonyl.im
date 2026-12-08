import { afterEach, describe, expect, it, vi } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"

const mockLookupPhoto = vi.fn()
const mockLookupGoogle = vi.fn()

vi.mock("../placePhoto", () => ({
  lookupPhoto: (...args: unknown[]) => mockLookupPhoto(...args),
  lookupGooglePlacePhoto: (...args: unknown[]) => mockLookupGoogle(...args),
}))

import { useStopPhoto } from "../stopPhoto"

// The session cache keeps definite answers only: a passing network failure
// must not leave a stop photo-less until the page reloads.

let n = 0
const stop = () => ({ id: `s${++n}`, title: `Castelo ${n}`, lat: 38.7139, lng: -9.1335, category: "castle" })

describe("useStopPhoto", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("asks again next time when a lookup got no answer", async () => {
    const place = stop()
    mockLookupGoogle.mockRejectedValue(new Error("offline"))
    mockLookupPhoto.mockRejectedValue(new Error("offline"))
    const first = renderHook(() => useStopPhoto(place, "Lisbon"))
    await waitFor(() => expect(first.result.current).toEqual({ status: "none" }))
    first.unmount()

    mockLookupGoogle.mockResolvedValue(null)
    mockLookupPhoto.mockResolvedValue("https://example.com/castelo.jpg")
    const second = renderHook(() => useStopPhoto(place, "Lisbon"))
    await waitFor(() => expect(second.result.current).toEqual({ status: "ready", url: "https://example.com/castelo.jpg" }))
    expect(mockLookupPhoto).toHaveBeenCalledTimes(2)
  })

  it("asks again when Google got no answer and Wikipedia has none", async () => {
    const place = stop()
    mockLookupGoogle.mockRejectedValue(new Error("offline"))
    mockLookupPhoto.mockResolvedValue(null)
    const first = renderHook(() => useStopPhoto(place, "Lisbon"))
    await waitFor(() => expect(first.result.current).toEqual({ status: "none" }))
    first.unmount()

    mockLookupGoogle.mockResolvedValue("https://example.com/google.jpg")
    const second = renderHook(() => useStopPhoto(place, "Lisbon"))
    await waitFor(() => expect(second.result.current).toEqual({ status: "ready", url: "https://example.com/google.jpg" }))
  })

  it("remembers a definite no-photo for the session", async () => {
    const place = stop()
    mockLookupGoogle.mockResolvedValue(null)
    mockLookupPhoto.mockResolvedValue(null)
    const first = renderHook(() => useStopPhoto(place, "Lisbon"))
    await waitFor(() => expect(first.result.current).toEqual({ status: "none" }))
    first.unmount()

    const second = renderHook(() => useStopPhoto(place, "Lisbon"))
    expect(second.result.current).toEqual({ status: "none" })
    expect(mockLookupPhoto).toHaveBeenCalledTimes(1)
  })
})
