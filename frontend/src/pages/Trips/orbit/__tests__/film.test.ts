import { describe, expect, it } from "vitest"
import { makeItem, makeTrip } from "../../__tests__/tripFixtures"
import { storyboard, trace, filmTitles } from "../film"
import { TO_SCHEDULE } from "../../map/geo"

describe("Orbit travel films", () => {
  it("selects a favorite for the cover and omits private bookings, notes, parked and skipped stops", () => {
    const trip = makeTrip()
    const location = { lat: 10, lng: 20, source: "user" as const, name: "River" }
    trip.days[0]!.items = [
      makeItem({ title: "Hill", location }),
      makeItem({ title: "Private info", kind: "note" }),
      makeItem({ title: "Hotel", kind: "reservation", location }),
      makeItem({ title: "View", highlight: true, location }),
      makeItem({ title: "Missed", status: "skipped", location }),
      makeItem({ title: TO_SCHEDULE, kind: "section" }),
      makeItem({ title: "Later", location }),
    ]
    const scenes = storyboard(trip)
    expect(scenes[0]?.stops.map(stop => stop.title)).toEqual(["Hill", "View"])
    expect(scenes[0]?.hero?.title).toBe("View")
    expect(scenes[0]?.route).toEqual([{ x: 80, y: 80 }, { x: 80, y: 80 }])
    expect(scenes[1]?.route).toEqual([])
  })

  it("exports every day, but only the trip and city titles", () => {
    const trip = makeTrip()
    trip.days = Array.from({ length: 60 }, (_, i) => ({
      ...trip.days[0]!, city: "City " + i, journal: "private", title: "private",
    }))
    const titles = filmTitles(trip)
    expect(titles).toHaveLength(61)
    expect(titles[60]).toBe("City 59")
    expect(titles).not.toContain("private")
  })

  it("traces the short route across the date line and preserves north up", () => {
    const [a,b,c] = trace([{ lat:0, lng:179 },{ lat:0, lng:-179 },{ lat:1, lng:-179 }])
    expect(a?.x).toBe(20)
    expect(b?.x).toBe(140)
    expect(c?.y).toBeLessThan(b!.y)
  })
})
