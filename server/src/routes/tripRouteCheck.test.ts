import { expect, test } from "bun:test"
import { MemoryTripStore } from "../trips/store"
import { createTripsRouter } from "./trips"
import type { RoutesLookup } from "../trips/conciergeTools"

async function build(routes: RoutesLookup | null) {
  const app = createTripsRouter({ store: new MemoryTripStore(), routes, verifyAuth: async token => token || null })
  const make = await app.request("/", { method: "POST", headers: { Authorization: "planner" }, body: JSON.stringify({
    name: "Rainy weekend", destinations: ["Lisbon"], timezone: "Europe/Lisbon", startDate: "2027-03-17", endDate: "2027-03-18",
  }) })
  const { trip } = await make.json() as { trip: { id: string; days: {id: string}[] } }
  return (patch = {}, user = "planner") => app.request("/"+trip.id+"/route-check", {
    method: "POST", headers: { Authorization: user },
    body: JSON.stringify({ from:{lat:38,lng:-9}, to:{lat:38.01,lng:-9}, mode:"walk", dayId:trip.days[0]!.id, ...patch }),
  })
}

test("only members with a valid day and pins can check both walking legs", async () => {
  const calls: Parameters<RoutesLookup>[0][] = []
  const post = await build(async (args) => {
    calls.push(args)
    return { mode:args.mode, minutes:8, km:.5 }
  })
  expect((await post({}, "visitor")).status).toBe(404)
  expect((await post({dayId:"unknown"})).status).toBe(400)
  expect((await post({to:{lat:100,lng:-9}})).status).toBe(400)
  expect(calls).toHaveLength(0)
  const res = await post({onward:{lat:38.02,lng:-9}})
  expect(res.headers.get("Cache-Control")).toBe("no-store")
  expect(await res.json()).toEqual({route:{minutes:16,km:1}})
  expect(calls[1]?.from).toEqual(calls[0]?.to)
  expect(calls[1]?.timeZone).toBe("Europe/Lisbon")
})

test("never supplies a partial detour, present-day substitute or provider diagnostics", async () => {
  const post = await build(async ({ from, mode }) => from.lat === 38 ? { mode, km:1, minutes:12 } : null)
  expect(await (await post({onward:{lat:38.02,lng:-9}})).json()).toEqual({route:null})
  expect(await (await post({mode:"transit", departAt:1})).json()).toEqual({route:null})
  for (const routes of [null, async () => { throw new Error("private") }]) {
    const unavailable = await build(routes)
    expect((await unavailable()).status).toBe(503)
    expect(await (await unavailable()).text()).not.toContain("private")
  }
})
