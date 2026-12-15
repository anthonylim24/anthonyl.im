import { describe, expect, it } from "vitest"
import { sunsetPlan } from "../timing"
import { makeItem } from "./tripFixtures"

const lx = makeItem({ id: "lx", time: "14:00", location: { name: "LX Factory", lat: 38.7036, lng: -9.1786, source: "user" } })
const view = makeItem({ id: "view", time: "17:30", intent: "sunset", location: { name: "Graça", lat: 38.7163, lng: -9.1307, source: "user" } })
const music = makeItem({ id: "music", title: "Tasca do Chico", time: "22:30", intent: "fixed" })
const day = { id: "day", date: "2026-12-15", items: [lx, view, music] }
const zone = "Europe/Lisbon"
const now = 16 * 60 + 5

describe("Lisbon sunset", () => {
  it("works back from daylight, then spends only the selected delay", () => {
    const plan = sunsetPlan(day, view, zone, "17:16", now)!
    expect(plan).toMatchObject({ leave: 985, arrive: 1015, margin: 21, miss: true, cushion: 10, travel: { minutes: 20 } })
    expect(plan.ripple).toBe("Tasca do Chico stays at 10:30 PM")
    expect(plan.preview(15).margin).toBe(6)
    expect(sunsetPlan(day, view, zone, "17:16", now + 45)?.canMove).toBe(false)
    const [changed] = plan.apply([day])
    expect(changed!.items.map(i => i.time)).toEqual(["14:00", "16:55", "22:30"])
    expect(sunsetPlan(changed!, changed!.items[1]!, zone, "17:16", now)?.canMove).toBe(false)
  })

  it("respects explicit durations, fixed stops, and a zero cushion", () => {
    const visit = { ...view, endTime: "18:30", cushionMinutes: 0 }
    const timed = { ...day, items: [lx, visit, music] }
    const plan = sunsetPlan(timed, visit, zone, "17:16", now)!
    expect(plan.leave).toBe(995)
    expect(plan.apply([timed])[0]!.items[1]!.endTime).toBe("17:55")
    const overlap = { ...timed, items: [lx, visit, { ...music, time: "17:45" }] }
    expect(sunsetPlan(overlap, visit, zone, "17:16", now)?.canMove).toBe(false)
    expect(sunsetPlan(day, { ...view, status: "booked" }, zone, "17:16", now)?.canMove).toBe(false)
  })

  it("estimates winter sunset locally when offline and ignores missing pins and legacy stops", () => {
    const offline = sunsetPlan(day, view, zone, undefined, null)!
    expect(offline.estimated).toBe(true)
    expect(Math.abs(offline.sunset - 1036)).toBeLessThan(10)
    expect(sunsetPlan(day, { ...view, location: undefined }, zone, undefined, now)).toBeNull()
    expect(sunsetPlan(day, { ...view, intent: undefined }, zone, "17:16", now)).toBeNull()
  })
})
