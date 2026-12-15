import { describe, expect, it } from "vitest"
import { makeItem, makeTrip } from "../../__tests__/tripFixtures"
import { TO_SCHEDULE } from "../../map/geo"
import { dayLight, moment, schedule } from "../rehearsal"

const day = makeTrip().days[0]!
const here = { name: "Garden", source: "user" as const, lat: 38.71, lng: -9.14 }
const next = { ...here, name: "Cafe", lat: 38.715 }
const cafe = makeItem({ id:"b", time:"10:30", location:next })
const garden = makeItem({ id:"a", time:"09:00", endTime:"10:00", location:here })

describe("Orbit rehearsal", () => {
  it("accounts for late nights, skipped stops and the unscheduled group", () => {
    const plan = schedule({ ...day, items: [
      makeItem({ time:"23:15", endTime:"00:20" }),
      makeItem({ time:"00:25", status:"skipped" }),
      makeItem({ time:"01:15" }),
      makeItem({ title:TO_SCHEDULE, kind:"section" }),
      makeItem({ time:"01:30" }),
    ] })
    expect(plan.map(s => [s.t,s.end])).toEqual([[1395,1460],[1515,null]])
    expect(moment(plan,1459).active).toHaveLength(1)
    expect(moment(plan,1460).active).toHaveLength(0)
    expect(moment(plan,1516).active).toHaveLength(0)
  })
  it("only estimates a walking position if departure is possible and the end is known", () => {
    const walking = schedule({ ...day, items:[garden,cafe] })
    const { dot } = moment(walking,629)
    expect(dot!.lat).toBeGreaterThan(here.lat)
    expect(dot!.lat).toBeLessThan(next.lat)
    expect(moment(walking,630).dot).toBeUndefined()
    for (const endTime of [undefined,"10:45"]) {
      const plan = schedule({ ...day, items:[{...garden,endTime},cafe] })
      expect(moment(plan,629).dot).toBeUndefined()
    }
  })
  it("shows overlapping events and renders the full solar curve at a fixed location", () => {
    const overlap = schedule({ ...day, items:[{...garden,endTime:"10:45"},cafe] })
    expect(moment(overlap,630).active).toHaveLength(2)
    const curve = dayLight("2027-03-21","UTC",{lat:0,lng:0},1500)
    expect(curve.find(p => p.minute === 720)?.angle).toBeGreaterThan(80)
    expect(curve[0]?.angle).toBeLessThan(-80)
    expect(curve[curve.length-1]?.minute).toBe(1500)
  })
})
