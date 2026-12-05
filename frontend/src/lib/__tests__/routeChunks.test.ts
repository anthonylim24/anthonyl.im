import { describe, expect, it } from "vitest"
import { App, BreathworkLayout, firstRouteAt, Home, Landing, TripsIndex, TripsLayout } from "../routeChunks"

describe("firstRouteAt", () => {
  it("names what each app's root draws first, matched as the router matches", () => {
    expect(firstRouteAt("/")).toEqual({ first: [App], next: [] })
    expect(firstRouteAt("/LAB/")).toEqual({ first: [Landing], next: [] })
    expect(firstRouteAt("/Breathwork")).toEqual({ first: [BreathworkLayout, Home], next: [] })
    expect(firstRouteAt("/trips/")).toEqual({ first: [TripsLayout], next: [TripsIndex] })
  })

  it("leaves every other address to the router", () => {
    for (const path of ["/trips/abc123", "/trips/abc123/day/2", "/trips/new", "/trips/join/token", "/breathwork/session", "/sign-in", "/labs", "/privacy"]) {
      expect(firstRouteAt(path)).toBeNull()
    }
  })
})
