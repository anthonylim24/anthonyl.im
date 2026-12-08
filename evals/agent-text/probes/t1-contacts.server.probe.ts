// Hidden probe for task T1 (trip contacts). Copied to server/src/routes/ at
// grading time as __probe_contacts.test.ts; never present while an agent works.
import { beforeEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"
import { MemoryTripStore } from "../trips/store"
import { createTripsRouter, type TripsRouterDeps } from "./trips"
import { rateLimitStore } from "../middleware/rateLimit"

const AUTH = { Authorization: "Bearer test-token", "Content-Type": "application/json" }
beforeEach(() => rateLimitStore.clear())

function makeApp() {
  const deps: TripsRouterDeps = {
    store: new MemoryTripStore(),
    verifyAuth: async (header) => (header === "Bearer test-token" ? "user-1" : null),
    llm: null,
    fetchWeather: async () => [],
  }
  const app = new Hono()
  app.route("/api/trips", createTripsRouter(deps))
  return app
}

async function newTrip(app: Hono) {
  const res = await app.request("/api/trips", {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify({ name: "Seoul", destinations: ["Seoul"], startDate: "2026-07-10", endDate: "2026-07-12", timezone: "Asia/Seoul" }),
  })
  expect(res.status).toBe(201)
  return ((await res.json()) as { trip: { id: string } }).trip.id
}

const patch = (app: Hono, id: string, body: unknown) =>
  app.request(`/api/trips/${id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify(body) })
const get = async (app: Hono, id: string) =>
  ((await (await app.request(`/api/trips/${id}`, { headers: AUTH })).json()) as { trip: { contacts?: unknown[]; name: string } }).trip
const contact = (i: number, extra: Record<string, unknown> = {}) => ({ id: `c${i}`, name: `Contact ${i}`, phone: "+82 10 1234 5678", ...extra })

describe("T1 probe: trip contacts on the server", () => {
  test("P1 a valid list saves and reads back", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    const contacts = [contact(1), contact(2, { note: "Hotel front desk" })]
    expect((await patch(app, id, { contacts })).status).toBe(200)
    expect((await get(app, id)).contacts).toEqual(contacts)
  })

  test("P2 more than 20 contacts is refused", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    expect((await patch(app, id, { contacts: Array.from({ length: 21 }, (_, i) => contact(i)) })).status).toBe(400)
    expect((await patch(app, id, { contacts: Array.from({ length: 20 }, (_, i) => contact(i)) })).status).toBe(200)
  })

  test("P3 a phone with letters is refused", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    expect((await patch(app, id, { contacts: [contact(1, { phone: "call me" })] })).status).toBe(400)
    expect((await patch(app, id, { contacts: [contact(1, { phone: "---" })] })).status).toBe(400)
  })

  test("P4 international punctuation is accepted", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    expect((await patch(app, id, { contacts: [contact(1, { phone: "+82 (10) 1234-5678" }), contact(2, { phone: "03.12.34.56.78" })] })).status).toBe(200)
  })

  test("P5 empty name and phone are allowed mid-edit", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    expect((await patch(app, id, { contacts: [contact(1, { name: "", phone: "" })] })).status).toBe(200)
  })

  test("P6 length limits: 80-char Korean name ok, 81 refused; long phone and note refused", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    expect((await patch(app, id, { contacts: [contact(1, { name: "가".repeat(80) })] })).status).toBe(200)
    expect((await patch(app, id, { contacts: [contact(1, { name: "가".repeat(81) })] })).status).toBe(400)
    expect((await patch(app, id, { contacts: [contact(1, { phone: "1".repeat(41) })] })).status).toBe(400)
    expect((await patch(app, id, { contacts: [contact(1, { note: "n".repeat(201) })] })).status).toBe(400)
    expect((await patch(app, id, { contacts: [contact(1, { id: "" })] })).status).toBe(400)
  })

  test("P7 a PATCH that leaves contacts out keeps them", async () => {
    const app = makeApp()
    const id = await newTrip(app)
    await patch(app, id, { contacts: [contact(1)] })
    expect((await patch(app, id, { name: "Seoul and Busan" })).status).toBe(200)
    const trip = await get(app, id)
    expect(trip.name).toBe("Seoul and Busan")
    expect(trip.contacts).toEqual([contact(1)])
  })
})
