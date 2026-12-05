import { describe, expect, it } from "vitest"
import { distanceParts, formatDistance, formatWalkMinutes, walkingStat } from "../reservationView"

describe("walk legs", () => {
  it("formats distance and walk copy without em dashes", () => {
    expect(formatDistance(80)).toBe("80 m")
    expect(formatDistance(1_240)).toBe("1.2 km")
    expect(formatDistance(12_400)).toBe("12 km")
    expect(formatWalkMinutes(80)).toBe("1 min walk")
    expect(formatWalkMinutes(4_860)).toBe("1h walk")
    expect(formatWalkMinutes(5_670)).toBe("1h 10m walk")
    expect(formatDistance(80)).not.toMatch(/—|--/)
    expect(formatWalkMinutes(5_670)).not.toMatch(/—|--/)
  })

  it("splits a distance into figure and unit, metres under 1 km", () => {
    expect(distanceParts(700)).toEqual({ value: "700", unit: "m" })
    expect(distanceParts(1_240)).toEqual({ value: "1.2", unit: "km" })
    expect(distanceParts(12_400)).toEqual({ value: "12", unit: "km" })
  })

  it("gives the overview's Walking stat one unit, never \"700 m km\"", () => {
    expect(walkingStat(700)).toEqual({ value: "700", unit: "m" })
    expect(walkingStat(1_240)).toEqual({ value: "1.2", unit: "km" })
    expect(walkingStat(12_000)).toEqual({ value: "12", unit: "km" })
    expect(walkingStat(500)).toEqual({ value: "–", unit: "" })
    expect(walkingStat(0)).toEqual({ value: "–", unit: "" })
  })
})
