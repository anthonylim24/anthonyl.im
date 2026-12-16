import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"
import { MemoryTripStore } from "../trips/store"
import { createTripReviewWorker, type ReviewWorker } from "../trips/reviewWorker"
import { REVIEW_MAX_ATTEMPTS } from "../trips/types"
import { createTripsRouter, type TripsRouterDeps } from "./trips"
import { createRateLimit, rateLimitStore, userOrClientKey } from "../middleware/rateLimit"

const AUTH = { Authorization: "Bearer test-token", "Content-Type": "application/json" }

// The /generate and /chat limits are module-wide buckets keyed by user.
beforeEach(() => rateLimitStore.clear())

function makeApp(overrides: Partial<TripsRouterDeps> = {}) {
  const store = overrides.store ?? new MemoryTripStore()
  const deps: TripsRouterDeps = {
    store,
    verifyAuth: async (header) => {
      if (header === "Bearer test-token") return "user-1"
      if (header === "Bearer other-token") return "user-2"
      return null
    },
    llm: null,
    fetchWeather: async () => [],
    ...overrides,
  }
  const app = new Hono()
  app.route("/api/trips", createTripsRouter(deps))
  return { app, store }
}

const newTripBody = JSON.stringify({
  name: "Tokyo Long Weekend",
  destinations: ["Tokyo"],
  startDate: "2026-07-10",
  endDate: "2026-07-12",
  timezone: "Asia/Tokyo",
})

async function createTrip(app: Hono, headers: Record<string, string> = AUTH) {
  const res = await app.request("/api/trips", { method: "POST", headers, body: newTripBody })
  expect(res.status).toBe(201)
  const { trip } = (await res.json()) as { trip: { id: string; days: unknown[] } }
  return trip
}

/** A trip with people already on it, as joining by invite link leaves them. */
async function createSharedTrip(app: Hono, store: MemoryTripStore, collaborators: { userId: string; role: "viewer" | "editor" }[]) {
  const { id } = await createTrip(app)
  const stored = (await store.get(id))!
  const shared = { ...stored, collaborators, updatedAt: new Date(Date.parse(stored.updatedAt) + 1).toISOString() }
  expect(await store.updateIfUnchanged(shared, stored.updatedAt)).toBe(true)
  return { id, updatedAt: shared.updatedAt }
}

async function startEnhance(app: Hono, tripId: string, body: unknown = { scope: "trip" }) {
  const res = await app.request(`/api/trips/${tripId}/enhance`, {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify(body),
  })
  expect(res.status).toBe(202)
  const started = (await res.json()) as { run: { id: string; status: string } }
  expect(started.run.status).toBe("running")
  return started.run
}

async function waitForEnhance(app: Hono, tripId: string, runId: string) {
  for (let i = 0; i < 50; i++) {
    await Bun.sleep(5)
    const res = await app.request(`/api/trips/${tripId}/enhancements/${runId}`, { headers: AUTH })
    if (res.status !== 200) continue
    const body = (await res.json()) as {
      run: {
        id: string
        status: string
        outcome?: string
        outcomeReason?: string
        appliedSuggestionIds: string[]
        suggestions: Array<{ id: string; kind: string }>
        error?: string
      }
      trip: { days: Array<{ items: Array<{ id: string; title: string; time?: string }> }> }
      applied: string[]
      error?: string
      message?: string
    }
    if (body.run.status !== "running") return body
  }
  throw new Error("enhancement did not finish")
}

describe("trips auth", () => {
  test("rejects unauthenticated requests", async () => {
    const { app } = makeApp()
    const res = await app.request("/api/trips")
    expect(res.status).toBe(401)
  })

  test("the rate limit is per signed-in user, not per address", async () => {
    const { app } = makeApp({
      rateLimit: {
        read: createRateLimit({ windowMs: 60_000, max: 1, keyPrefix: "trips-per-user-test", key: userOrClientKey }),
        write: createRateLimit({ windowMs: 60_000, max: 1, keyPrefix: "trips-per-user-test-w", key: userOrClientKey }),
      },
    })
    const sameIp = { "cf-connecting-ip": "203.0.113.5" }
    expect((await app.request("/api/trips", { headers: { ...AUTH, ...sameIp } })).status).toBe(200)
    expect((await app.request("/api/trips", { headers: { ...AUTH, ...sameIp } })).status).toBe(429)
    const other = { ...sameIp, Authorization: "Bearer other-token" }
    expect((await app.request("/api/trips", { headers: other })).status).toBe(200)
  })

  test("reads and writes have their own budgets, so polling never blocks a save", async () => {
    const { app } = makeApp({
      rateLimit: {
        read: createRateLimit({ windowMs: 60_000, max: 3, keyPrefix: "trips-split-test-r", key: userOrClientKey }),
        write: createRateLimit({ windowMs: 60_000, max: 2, keyPrefix: "trips-split-test-w", key: userOrClientKey }),
      },
    })
    const trip = await createTrip(app)
    const read = () => app.request(`/api/trips/${trip.id}`, { headers: AUTH })
    const save = () => app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ name: "Renamed" }) })
    expect([(await read()).status, (await read()).status, (await read()).status, (await read()).status]).toEqual([200, 200, 200, 429])
    expect([(await save()).status, (await save()).status]).toEqual([200, 429])
  })
})

describe("trips CRUD", () => {
  let app: Hono
  let store: MemoryTripStore
  beforeEach(() => {
    ;({ app, store } = makeApp())
  })

  test("creates a blank trip with one empty day per date", async () => {
    const trip = await createTrip(app)
    expect(trip.days.length).toBe(3)
  })

  test("rejects invalid payloads", async () => {
    const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body: JSON.stringify({ name: "x" }) })
    expect(res.status).toBe(400)
  })

  describe("dates", () => {
    const create = (startDate: string, endDate: string) =>
      app.request("/api/trips", { method: "POST", headers: AUTH, body: JSON.stringify({ name: "T", destinations: ["Tokyo"], startDate, endDate }) })
    const issuesOf = async (res: Response) => ((await res.json()) as { issues: Array<{ path: string[]; message: string }> }).issues

    test("a date that is not on the calendar is refused, not rolled over", async () => {
      for (const [start, end, field] of [["2026-02-30", "2026-03-02", "startDate"], ["2026-03-01", "2026-13-01", "endDate"], ["0000-00-00", "2026-01-01", "startDate"]]) {
        const res = await create(start!, end!)
        expect(`${start}..${end} ${res.status}`).toBe(`${start}..${end} 400`)
        expect((await issuesOf(res)).map((issue) => issue.path)).toContainEqual([field])
      }
    })

    test("a trip runs at most 60 days", async () => {
      const sixty = await create("2026-01-01", "2026-03-01")
      expect(sixty.status).toBe(201)
      expect(((await sixty.json()) as { trip: { days: unknown[] } }).trip.days).toHaveLength(60)
      const year = await create("2026-01-01", "2026-12-31")
      expect(year.status).toBe(400)
      expect(await issuesOf(year)).toContainEqual(expect.objectContaining({ path: ["endDate"], message: "a trip can run up to 60 days" }))
    })

    test("a save that stretches a trip past 60 days is refused", async () => {
      const trip = await createTrip(app)
      const res = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ endDate: "2026-09-30" }) })
      expect(res.status).toBe(400)
      expect(await issuesOf(res)).toContainEqual(expect.objectContaining({ path: ["endDate"], message: "a trip can run up to 60 days" }))
    })

    test("a stored trip whose dates are already out of range still saves edits that keep them", async () => {
      const { app: own, store } = makeApp()
      const trip = await createTrip(own)
      const stored = (await store.get(trip.id))!
      const old = { ...stored, endDate: "2026-12-31" }
      expect(await store.updateIfUnchanged(old, stored.updatedAt)).toBe(true)
      const res = await own.request(`/api/trips/${trip.id}`, {
        method: "PATCH",
        headers: AUTH,
        body: JSON.stringify({ name: "Renamed", startDate: old.startDate, endDate: old.endDate, baseUpdatedAt: old.updatedAt }),
      })
      expect(res.status).toBe(200)
    })
  })

  test("lists the caller's own trips and nobody else's", async () => {
    const mine = await createTrip(app)
    await createTrip(app, { ...AUTH, Authorization: "Bearer other-token" })
    const res = await app.request("/api/trips", { headers: AUTH })
    expect(res.status).toBe(200)
    const { trips } = (await res.json()) as { trips: Array<{ id: string; access: string }> }
    expect(trips.map((t) => [t.id, t.access])).toEqual([[mine.id, "owner"]])
  })

  test("the list reads only the caller's trips, latest start first", async () => {
    const { app, store } = makeApp()
    const at = (startDate: string, headers = AUTH) =>
      app
        .request("/api/trips", { method: "POST", headers, body: JSON.stringify({ ...JSON.parse(newTripBody), startDate, endDate: startDate }) })
        .then(async (res) => ((await res.json()) as { trip: { id: string } }).trip.id)
    const early = await at("2026-03-01")
    const lateA = await at("2026-09-01")
    const lateB = await at("2026-09-01")
    const theirs = await at("2026-12-01", { ...AUTH, Authorization: "Bearer other-token" })
    const asked: string[] = []
    const listVisible = store.listVisible.bind(store)
    store.listVisible = (userId) => {
      asked.push(userId)
      return listVisible(userId)
    }
    const res = await app.request("/api/trips", { headers: AUTH })
    const { trips } = (await res.json()) as { trips: Array<{ id: string }> }
    expect(trips.map((t) => t.id)).toEqual([lateA, lateB, early])
    expect(trips.map((t) => t.id)).not.toContain(theirs)
    expect(asked).toEqual(["user-1"])
  })

  test("updates metadata and days", async () => {
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        name: "Tokyo + Kyoto",
        status: "active",
        days: [
          {
            id: "day-1",
            date: "2026-07-10",
            items: [
              {
                id: "it-1",
                kind: "place",
                title: "Senso-ji",
                status: "none",
                createdBy: "user",
                location: { name: "Senso-ji", lat: 35.7148, lng: 139.7967, source: "user" },
              },
            ],
          },
        ],
      }),
    })
    expect(res.status).toBe(200)
    const { trip: updated } = (await res.json()) as { trip: { name: string; status: string; days: Array<{ items: unknown[] }> } }
    expect(updated.name).toBe("Tokyo + Kyoto")
    expect(updated.status).toBe("active")
    expect(updated.days.length).toBe(1)
    expect(updated.days[0]!.items.length).toBe(1)
  })

  test("a save that lists a scheduled stop on the wishlist too keeps it on its day only", async () => {
    const trip = await createTrip(app)
    const stop = { id: "it-1", kind: "place", title: "Senso-ji", status: "none", createdBy: "user" }
    const res = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [{ id: "day-1", date: "2026-07-10", items: [{ ...stop, time: "09:00" }] }],
        ideas: [{ ...stop, notes: "edited on the wishlist" }, { ...stop, id: "idea-2", title: "Meiji Jingu" }],
      }),
    })
    expect(res.status).toBe(200)
    const { trip: saved } = (await res.json()) as { trip: { ideas: Array<{ id: string }>; days: Array<{ items: Array<{ id: string }> }> } }
    expect(saved.ideas.map((i) => i.id)).toEqual(["idea-2"])
    expect(saved.days[0]!.items.map((i) => i.id)).toEqual(["it-1"])
  })

  test("a private trip reads as missing to other users, by id and by slug", async () => {
    const trip = (await createTrip(app)) as { id: string; slug: string }
    const other = { Authorization: "Bearer other-token", "Content-Type": "application/json" }
    for (const ref of [trip.id, trip.slug, "no-such-trip"]) {
      const res = await app.request(`/api/trips/${ref}`, { headers: other })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: "trip not found" })
    }
    expect(
      (await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: other, body: JSON.stringify({ name: "hijack" }) }))
        .status,
    ).toBe(404)
    expect((await app.request(`/api/trips/${trip.id}`, { method: "DELETE", headers: other })).status).toBe(404)
  })

  test("viewer collaborators can view but not edit", async () => {
    const trip = await createSharedTrip(app, store, [{ userId: "user-2", role: "viewer" }])
    const other = { Authorization: "Bearer other-token", "Content-Type": "application/json" }
    expect((await app.request(`/api/trips/${trip.id}`, { headers: other })).status).toBe(200)
    expect(
      (await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: other, body: JSON.stringify({ name: "nope" }) }))
        .status,
    ).toBe(403)
  })

  test("editor collaborators can edit but not change collaborators or delete", async () => {
    const trip = await createSharedTrip(app, store, [{ userId: "user-2", role: "editor" }, { userId: "user-3", role: "viewer" }])
    const other = { Authorization: "Bearer other-token", "Content-Type": "application/json" }
    expect(
      (await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: other, body: JSON.stringify({ name: "Shared" }) }))
        .status,
    ).toBe(200)
    const people = `/api/trips/${trip.id}/collaborators`
    expect((await app.request(`${people}/user-3`, { method: "DELETE", headers: other })).status).toBe(403)
    expect(
      (await app.request(`${people}/user-3`, { method: "PATCH", headers: other, body: JSON.stringify({ role: "editor" }) })).status,
    ).toBe(403)
    expect((await app.request(`/api/trips/${trip.id}`, { method: "DELETE", headers: other })).status).toBe(403)
  })

  test("a new trip cannot put anyone else on it: people join by invite link", async () => {
    const body = JSON.stringify({ ...JSON.parse(newTripBody), collaborators: [{ userId: "user-2", role: "editor" }] })
    const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body })
    expect(res.status).toBe(201)
    const { trip } = (await res.json()) as { trip: { id: string; collaborators: unknown[] } }
    expect(trip.collaborators).toEqual([])
    expect((await store.get(trip.id))!.collaborators).toEqual([])
    const other = { Authorization: "Bearer other-token" }
    expect((await app.request(`/api/trips/${trip.id}`, { headers: other })).status).toBe(404)
    const listed = (await (await app.request("/api/trips", { headers: other })).json()) as { trips: Array<{ id: string }> }
    expect(listed.trips.map((t) => t.id)).not.toContain(trip.id)
  })

  test("owner can delete", async () => {
    const trip = await createTrip(app)
    expect((await app.request(`/api/trips/${trip.id}`, { method: "DELETE", headers: AUTH })).status).toBe(200)
    expect((await app.request(`/api/trips/${trip.id}`, { headers: AUTH })).status).toBe(404)
  })

  test("a stored trip still marked sharedWithAllUsers stays private to its owner", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const stored = (await store.get(trip.id))!
    const legacy = { ...stored, sharedWithAllUsers: true }
    expect(await store.updateIfUnchanged(legacy, stored.updatedAt)).toBe(true)

    const other = { Authorization: "Bearer other-token", "Content-Type": "application/json" }
    expect((await app.request(`/api/trips/${trip.id}`, { headers: other })).status).toBe(404)
    const patch = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: other, body: JSON.stringify({ name: "Mine now" }) })
    expect(patch.status).toBe(404)
    const listed = (await (await app.request("/api/trips", { headers: other })).json()) as { trips: Array<{ id: string }> }
    expect(listed.trips.map((t) => t.id)).not.toContain(trip.id)
    expect((await app.request(`/api/trips/${trip.id}`, { headers: AUTH })).status).toBe(200)
  })
})

describe("AI generation endpoint", () => {
  const llmOk = async () =>
    JSON.stringify({
      summary: "Plan ready.",
      days: [
        {
          title: "Day in Asakusa",
          items: [
            { kind: "place", title: "Senso-ji", location: { name: "Senso-ji", address: "Asakusa", lat: 35.7, lng: 139.8, category: "shrine" } },
          ],
        },
      ],
    })

  test("returns 503 when no LLM is configured", async () => {
    const { app } = makeApp({ llm: null })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(503)
  })

  test("generates a structured itinerary into the trip", async () => {
    const { app } = makeApp({ llm: llmOk })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(200)
    const { trip: updated, summary } = (await res.json()) as {
      trip: { days: Array<{ items: Array<{ createdBy: string; location?: { source: string } }> }> }
      summary: string
    }
    expect(summary).toBe("Plan ready.")
    expect(updated.days.length).toBe(3)
    expect(updated.days[0]!.items[0]!.createdBy).toBe("ai")
    expect(updated.days[0]!.items[0]!.location!.source).toBe("ai")
  })

  test("refuses to overwrite a non-empty itinerary without replaceExisting", async () => {
    const { app } = makeApp({ llm: llmOk })
    const trip = await createTrip(app)
    await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(409)
    const res2 = await app.request(`/api/trips/${trip.id}/generate`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ replaceExisting: true }),
    })
    expect(res2.status).toBe(200)
  })

  test("a redraft keeps what was written about each day and its zone", async () => {
    const { app } = makeApp({ llm: llmOk })
    const trip = (await createTrip(app)) as { id: string; updatedAt: string; days: Array<{ id: string; date: string }> }
    const days = trip.days.map((day, i) => (i === 0 ? { ...day, journal: "Rain all morning.", timezone: "Asia/Seoul", items: [] } : { ...day, items: [] }))
    const patched = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ days }) })
    expect(patched.status).toBe(200)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: JSON.stringify({ replaceExisting: true }) })
    expect(res.status).toBe(200)
    const { trip: updated } = (await res.json()) as { trip: { days: Array<{ journal?: string; timezone?: string; items: unknown[] }> } }
    expect(updated.days[0]!.journal).toBe("Rain all morning.")
    expect(updated.days[0]!.timezone).toBe("Asia/Seoul")
    expect(updated.days[0]!.items.length).toBeGreaterThan(0)
    expect(updated.days[1]!.journal).toBeUndefined()
  })

  test("a slow draft keeps the connection alive and still delivers the trip", async () => {
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 60))
      return llmOk()
    }
    const { app } = makeApp({ llm: slow, generateGraceMs: 5 })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text.startsWith(" ")).toBe(true)
    const body = JSON.parse(text) as { trip: { days: unknown[] }; summary: string }
    expect(body.summary).toBe("Plan ready.")
    expect(body.trip.days.length).toBe(3)
  })

  const PROVIDER_ERROR = "gemini 403 https://generativelanguage.googleapis.com/v1beta/models/x?key=AIzaSECRET quota exceeded"
  const DRAFT_FAILED = { error: "generation_failed", message: "The AI couldn’t write a draft just now. Nothing in your itinerary changed, so you can try again." }

  test("a slow draft that fails reports it in the body, in the traveler's words", async () => {
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 40))
      throw new Error(PROVIDER_ERROR)
    }
    const { app } = makeApp({ llm: slow, generateGraceMs: 5 })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(DRAFT_FAILED)
  })

  test("maps model failure to 502 without passing on what the provider said", async () => {
    const { app } = makeApp({
      llm: async () => {
        throw new Error(PROVIDER_ERROR)
      },
    })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual(DRAFT_FAILED)
  })

  test("one draft at a time per trip: a second answers 409 until the first is saved", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    let calls = 0
    const { app } = makeApp({
      llm: async () => {
        calls++
        started()
        await hold
        return llmOk()
      },
    })
    const trip = await createTrip(app)
    const generate = () => app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: JSON.stringify({ replaceExisting: true }) })
    const first = generate()
    await asked
    const second = await generate()
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: "generation_running", message: "A draft is already being written for this trip." })
    expect(calls).toBe(1)
    release()
    expect((await first).status).toBe(200)
    expect((await generate()).status).toBe(200)
  })

  test("a failed draft frees the trip for the next one", async () => {
    const { app } = makeApp({ llm: async () => "garbage" })
    const trip = await createTrip(app)
    const generate = () => app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    expect((await generate()).status).toBe(502)
    expect((await generate()).status).toBe(502)
  })

  test("six drafts per ten minutes per user, then 429 with Retry-After", async () => {
    const { app } = makeApp({ llm: llmOk })
    const trip = await createTrip(app)
    const generate = (headers = AUTH) =>
      app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers, body: JSON.stringify({ replaceExisting: true }) })
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await generate()).status)
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200])
    const refused = await generate()
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({ error: "rate_limited" })
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(500)
  })
})

describe("enhancement endpoints", () => {
  const llmSuggest = async () =>
    JSON.stringify({
      summary: "One tweak.",
      suggestions: [
        {
          kind: "add",
          dayId: "day-1",
          title: "Add lunch",
          detail: "No meals on day 1",
          confidence: "medium",
          proposedItem: { kind: "place", title: "Ichiran", location: { name: "Ichiran", address: "Shibuya", lat: 35.66, lng: 139.7, category: "restaurant" } },
        },
      ],
    })

  test("creates a run, auto-applies add suggestions, and lists the run", async () => {
    const { app } = makeApp({ llm: llmSuggest })
    const trip = await createTrip(app)

    const started = await startEnhance(app, trip.id)
    const { run, trip: enhanced, applied } = await waitForEnhance(app, trip.id, started.id)
    expect(run.suggestions.length).toBe(1)
    expect(applied).toEqual([run.suggestions[0]!.id])
    expect(run.appliedSuggestionIds).toEqual(applied)
    expect(run.outcome).toBe("added_places")
    expect(run.outcomeReason).toBeTruthy()
    expect(enhanced.days[0]!.items.map((i) => i.title)).toContain("Ichiran")

    const listRes = await app.request(`/api/trips/${trip.id}/enhancements`, { headers: AUTH })
    const { runs } = (await listRes.json()) as { runs: Array<{ id: string }> }
    expect(runs.map((r) => r.id)).toContain(run.id)

    const applyRes = await app.request(`/api/trips/${trip.id}/enhancements/${run.id}/apply`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ suggestionIds: [run.suggestions[0]!.id] }),
    })
    expect(applyRes.status).toBe(200)
    // Already applied by the review: neither applied again nor reported as a failure.
    const reapply = (await applyRes.json()) as { applied: string[]; skipped: string[]; skipReasons: Record<string, string> }
    expect(reapply).toMatchObject({ applied: [], skipped: [], skipReasons: {} })
  })

  test("leaves edit suggestions reviewable and surfaces a no-add reason", async () => {
    const { app } = makeApp({
      llm: async () =>
        JSON.stringify({
          summary: "One timing tweak; meals are covered.",
          outcome: "no_adds_needed",
          outcomeReason: "Day 1 already has a full cluster of stops; adding more would overpack the morning.",
          suggestions: [
            {
              kind: "edit",
              dayId: "day-1",
              itemId: "it-a",
              title: "Start earlier",
              detail: "Beat crowds.",
              confidence: "high",
              proposedChanges: { time: "08:00" },
            },
          ],
        }),
    })
    const trip = await createTrip(app)
    await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          {
            id: "day-1",
            date: trip.days[0]!.date,
            items: [
              {
                id: "it-a",
                kind: "place",
                title: "Osaka Castle",
                status: "none",
                createdBy: "user",
                location: { name: "Osaka Castle", lat: 34.69, lng: 135.53, source: "user" },
              },
            ],
          },
        ],
      }),
    })
    const started = await startEnhance(app, trip.id)
    const { run, applied, trip: enhanced } = await waitForEnhance(app, trip.id, started.id)
    expect(applied).toEqual([])
    expect(run.suggestions.map((s) => s.kind)).toEqual(["edit"])
    expect(enhanced.days[0]!.items.find((i) => i.id === "it-a")!.time).toBeUndefined()
    expect(run.outcome).toBe("no_adds_needed")
    expect(run.outcomeReason).toMatch(/overpack|meals|cluster/i)

    // The traveler removes the stop, then accepts the edit: it is skipped, and says why.
    await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ days: [{ id: "day-1", date: trip.days[0]!.date, items: [] }] }),
    })
    const editId = run.suggestions[0]!.id
    const applyRes = await app.request(`/api/trips/${trip.id}/enhancements/${run.id}/apply`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ suggestionIds: [editId] }),
    })
    expect(applyRes.status).toBe(200)
    expect(await applyRes.json()).toMatchObject({ applied: [], skipped: [editId], skipReasons: { [editId]: "That stop is no longer on the trip." } })
  })

  test("returns a parseable error body when the model fails", async () => {
    // Retried at once: unusable model output may be a thrown, retryable
    // error, and the run reads as failed only after its last attempt.
    const store = new MemoryTripStore()
    const llm = async () => "not json at all"
    const reviewWorker = createTripReviewWorker({ store, llm, fetchWeather: async () => [], backoffMs: [0], log: () => {} })
    const { app } = makeApp({ store, llm, reviewWorker })
    const trip = await createTrip(app)
    const started = await startEnhance(app, trip.id)
    const body = await waitForEnhance(app, trip.id, started.id)
    expect(body.error).toBe("enhancement_failed")
    expect(body.message).toBeTruthy()
    expect(body.run.status).toBe("error")
    expect(body.run.outcomeReason).toMatch(/failed before/i)
  })

  test("a review that throws is retried, and after its last attempt reads as failed with the reason", async () => {
    // A model outage throws out of `enhanceTrip`: the queue's retry path, end to end.
    const store = new MemoryTripStore()
    let llmCalls = 0
    const llm = async () => {
      llmCalls++
      throw new Error("gemini 503: overloaded")
    }
    const fetchWeather = async () => []
    const reviewWorker = createTripReviewWorker({ store, llm, fetchWeather, backoffMs: [0], log: () => {} })
    const { app } = makeApp({ store, llm, fetchWeather, reviewWorker })
    const trip = await createTrip(app)
    await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          {
            id: "day-1",
            date: "2026-07-10",
            items: [{ id: "it-a", kind: "place", title: "Senso-ji", status: "none", createdBy: "user", location: { name: "Senso-ji", lat: 35.71, lng: 139.79, source: "user" } }],
          },
        ],
      }),
    })
    const started = await startEnhance(app, trip.id)
    const body = await waitForEnhance(app, trip.id, started.id)
    expect(llmCalls).toBe(REVIEW_MAX_ATTEMPTS)
    expect(body.error).toBe("enhancement_failed")
    expect(body.message).toBe("The review did not finish. Try again in a moment.")
    expect((body.run as { queue?: unknown }).queue).toMatchObject({ state: "done", attempt: REVIEW_MAX_ATTEMPTS })
  })

  test("remeshes a concurrent PATCH instead of overwriting it", async () => {
    const store = new MemoryTripStore()
    const origGet = store.get.bind(store)
    const origCas = store.updateIfUnchanged.bind(store)
    let sneakOnNextGet = false
    let sneaked = false
    store.get = async (id) => {
      const trip = await origGet(id)
      if (sneakOnNextGet && !sneaked && trip) {
        sneaked = true
        await origCas({ ...trip, name: "Sneak edit", updatedAt: "2099-01-01T00:00:00.000Z" }, trip.updatedAt)
        return trip
      }
      return trip
    }

    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const { app } = makeApp({
      store,
      llm: async () => {
        await hold
        return JSON.stringify({
          summary: "One tweak.",
          suggestions: [
            {
              kind: "add",
              dayId: "day-1",
              title: "Add lunch",
              detail: "No meals on day 1",
              confidence: "medium",
              proposedItem: {
                kind: "place",
                title: "Ichiran",
                location: { name: "Ichiran", address: "Shibuya", lat: 35.66, lng: 139.7, category: "restaurant" },
              },
            },
          ],
        })
      },
    })
    const trip = await createTrip(app)
    const started = await startEnhance(app, trip.id)
    sneakOnNextGet = true
    release()
    const { trip: enhanced } = await waitForEnhance(app, trip.id, started.id)
    expect(enhanced.name).toBe("Sneak edit")
    expect(enhanced.days[0]!.items.map((i) => i.title)).toContain("Ichiran")
  })

  test("does not recreate a trip deleted while enhance is running", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const llm = async () => {
      await hold
      return JSON.stringify({
        summary: "One tweak.",
        suggestions: [
          {
            kind: "add",
            dayId: "day-1",
            title: "Add lunch",
            detail: "No meals on day 1",
            confidence: "medium",
            proposedItem: {
              kind: "place",
              title: "Ichiran",
              location: { name: "Ichiran", lat: 35.66, lng: 139.7, category: "restaurant" },
            },
          },
        ],
      })
    }
    const store = new MemoryTripStore()
    const reviewWorker = createTripReviewWorker({ store, llm, fetchWeather: async () => [], log: () => {} })
    const { app } = makeApp({ store, llm, reviewWorker })
    const trip = await createTrip(app)
    const started = await startEnhance(app, trip.id)
    await store.delete(trip.id)
    release()
    for (let i = 0; i < 50 && reviewWorker.inflight() > 0; i++) await Bun.sleep(5)
    expect(reviewWorker.inflight()).toBe(0)
    // Deleting a trip deletes its runs; the review's late save finds its
    // claim gone and writes nothing, trip or run.
    expect(await store.get(trip.id)).toBeNull()
    expect(await store.getRun(trip.id, started.id)).toBeNull()
  })

  test("returns the trip that matches a just-finished run", async () => {
    const { app, store } = makeApp({ llm: llmSuggest })
    const trip = await createTrip(app)
    const started = await startEnhance(app, trip.id)
    await waitForEnhance(app, trip.id, started.id)

    const fresh = await store.get(trip.id)
    expect(fresh).toBeTruthy()
    const origGet = store.get.bind(store)
    let reads = 0
    store.get = async (id) => {
      reads += 1
      if (reads === 1) {
        return { ...fresh!, name: "Stale snapshot", updatedAt: "2000-01-01T00:00:00.000Z" }
      }
      return origGet(id)
    }

    const res = await app.request(`/api/trips/${trip.id}/enhancements/${started.id}`, { headers: AUTH })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { trip: { name: string }; run: { status: string } }
    expect(body.run.status).toBe("complete")
    expect(body.trip.name).toBe(fresh!.name)
    expect(body.trip.name).not.toBe("Stale snapshot")
  })

  test("requires dayId for day scope", async () => {
    const { app } = makeApp({ llm: llmSuggest })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/enhance`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ scope: "day" }),
    })
    expect(res.status).toBe(400)
  })

  test("a day that is not on the trip is a 404, and no review is queued for it", async () => {
    let calls = 0
    const { app, store } = makeApp({
      llm: async () => {
        calls++
        return llmSuggest()
      },
    })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/enhance`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ scope: "day", dayId: "day-99" }),
    })
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: string }).error).toBe("day not found")
    expect(await store.listRuns(trip.id)).toEqual([])
    // The trip is free for a review of a real day straight away.
    const run = await startEnhance(app, trip.id, { scope: "day", dayId: "day-1" })
    expect((await waitForEnhance(app, trip.id, run.id)).run.status).toBe("complete")
    expect(calls).toBe(1)
  })
})

describe("live-document saves (empty drafts)", () => {
  test("accepts a just-added item with empty title and empty place name", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          {
            id: "day-1",
            date: "2026-07-10",
            items: [
              { id: "it-new", kind: "place", title: "", status: "none", createdBy: "user", location: { name: "", source: "user" } },
              { id: "it-note", kind: "note", title: "", status: "none", createdBy: "user" },
            ],
            callouts: [{ icon: "⚠️", tone: "warn", body: "" }],
          },
        ],
      }),
    })
    expect(res.status).toBe(200)
  })
})

describe("permalinks", () => {
  test("trips created at the same moment with one name each get their own slug", async () => {
    const { app } = makeApp()
    const made = await Promise.all(Array.from({ length: 5 }, () => app.request("/api/trips", { method: "POST", headers: AUTH, body: newTripBody })))
    const slugs = await Promise.all(made.map(async (res) => ((await res.json()) as { trip: { slug: string } }).trip.slug))
    expect(new Set(slugs).size).toBe(5)
  })

  test("two trips asking for one slug at the same moment: one gets it, the other is told it is taken", async () => {
    const { app } = makeApp()
    const a = await createTrip(app)
    const b = await createTrip(app)
    const rename = (id: string) => app.request(`/api/trips/${id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ slug: "same-slug" }) })
    const statuses = (await Promise.all([rename(a.id), rename(b.id)])).map((res) => res.status).sort()
    expect(statuses).toEqual([200, 409])
  })

  test("creates an intelligent slug from name + year and resolves by it", async () => {
    const { app } = makeApp()
    const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body: newTripBody })
    const { trip } = (await res.json()) as { trip: { id: string; slug: string } }
    expect(trip.slug).toBe("tokyo-long-weekend-2026")
    const bySlug = await app.request(`/api/trips/tokyo-long-weekend-2026`, { headers: AUTH })
    expect(bySlug.status).toBe(200)
    expect(((await bySlug.json()) as { trip: { id: string } }).trip.id).toBe(trip.id)
  })

  test("a name without Latin letters still gives a readable slug, never a bare year", async () => {
    const { app } = makeApp()
    const create = async (name: string, destinations: string[]) => {
      const body = JSON.stringify({ ...JSON.parse(newTripBody), name, destinations })
      const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body })
      return ((await res.json()) as { trip: { id: string; slug: string } }).trip
    }
    expect((await create("제주도 가족 여행", ["Jeju City, South Korea"])).slug).toBe("jejudo-gajok-yeohaeng-2026")
    expect((await create("京都の秋", ["Kyoto, Japan"])).slug).toBe("kyoto-2026")
    const nameless = await create("東京", ["東京"])
    expect(nameless.slug).not.toMatch(/^\d+$/)
    expect(nameless.slug).toContain("2026")
  })

  test("a new trip never takes korea-2026, which redirects to /trips", async () => {
    const { app } = makeApp()
    const body = JSON.stringify({ ...JSON.parse(newTripBody), name: "Korea", destinations: ["Seoul"], startDate: "2026-09-01", endDate: "2026-09-03" })
    const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body })
    expect(res.status).toBe(201)
    expect(((await res.json()) as { trip: { slug: string } }).trip.slug).toBe("korea-2026-2")
  })

  test("auto-dedupes default slugs", async () => {
    const { app } = makeApp()
    const t1 = await createTrip(app)
    const r2 = await app.request("/api/trips", { method: "POST", headers: AUTH, body: newTripBody })
    const { trip: t2 } = (await r2.json()) as { trip: { slug: string } }
    expect((t1 as { slug?: string }).slug).toBe("tokyo-long-weekend-2026")
    expect(t2.slug).toBe("tokyo-long-weekend-2026-2")
  })

  test("the next free number comes from one read, fills a gap, and skips a trip id shaped like a slug", async () => {
    let reads = 0
    class CountingStore extends MemoryTripStore {
      override async get(id: string) { reads++; return super.get(id) }
      override async getBySlug(slug: string) { reads++; return super.getBySlug(slug) }
      override async slugsNumberedFrom(base: string) { reads++; return super.slugsNumberedFrom(base) }
    }
    const store = new CountingStore()
    const { app } = makeApp({ store })
    const slugs: string[] = []
    for (let i = 0; i < 12; i++) slugs.push(((await createTrip(app)) as { slug?: string }).slug!)
    expect(slugs.at(-1)).toBe("tokyo-long-weekend-2026-12")
    // Twelve of one name: the twelfth slug took one list and one check, not twelve.
    reads = 0
    await createTrip(app)
    expect(reads).toBeLessThanOrEqual(3)
    // A gap left by a renamed trip is taken again; a trip whose id is the next number is not.
    const third = (await store.getBySlug("tokyo-long-weekend-2026-3"))!
    expect((await app.request(`/api/trips/${third.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ slug: "renamed" }) })).status).toBe(200)
    expect(((await createTrip(app)) as { slug?: string }).slug).toBe("tokyo-long-weekend-2026-3")
    const seeded = (await store.get(third.id))!
    await store.create({ ...seeded, id: "tokyo-long-weekend-2026-14", slug: "elsewhere" })
    expect(((await createTrip(app)) as { slug?: string }).slug).toBe("tokyo-long-weekend-2026-15")
  })

  test("custom slug can be set; duplicates are rejected with 409", async () => {
    const { app } = makeApp()
    const t1 = await createTrip(app)
    const r2 = await app.request("/api/trips", { method: "POST", headers: AUTH, body: newTripBody })
    const { trip: t2 } = (await r2.json()) as { trip: { id: string } }

    const ok = await app.request(`/api/trips/${t2.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ slug: "honeymoon" }),
    })
    expect(ok.status).toBe(200)

    const clash = await app.request(`/api/trips/${t1.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ slug: "honeymoon" }),
    })
    expect(clash.status).toBe(409)

    const invalid = await app.request(`/api/trips/${t1.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ slug: "Bad Slug!" }),
    })
    expect(invalid.status).toBe(400)
  })
})

describe("enhance with custom prompt", () => {
  test("forwards the traveler's focus into the model context", async () => {
    let seenUser = ""
    const { app } = makeApp({
      llm: async ({ user }: { user: string }) => {
        seenUser = user
        return JSON.stringify({ summary: "ok", suggestions: [] })
      },
    })
    const trip = await createTrip(app)
    const started = await startEnhance(app, trip.id, { scope: "trip", prompt: "find more vegetarian dinners" })
    await waitForEnhance(app, trip.id, started.id)
    expect(seenUser).toContain("find more vegetarian dinners")
  })
})

function geminiSseResponse(deltas: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const d of deltas) {
        const chunk = { candidates: [{ content: { parts: [{ text: d }] } }] }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      }
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

function geminiRawSse(chunks: unknown[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const ch of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(ch)}\n\n`))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

describe("concierge chat", () => {
  const realFetch = globalThis.fetch
  const realKey = process.env.GEMINI_API_KEY

  afterEach(() => {
    globalThis.fetch = realFetch
    if (realKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = realKey
  })

  test("thirty messages per ten minutes per user, then 429 with Retry-After", async () => {
    delete process.env.GEMINI_API_KEY
    const { app } = makeApp()
    const trip = await createTrip(app)
    const chat = () => app.request(`/api/trips/${trip.id}/chat`, { method: "POST", headers: AUTH, body: JSON.stringify({ prompt: "hi" }) })
    for (let i = 0; i < 30; i++) expect((await chat()).status).not.toBe(429)
    const refused = await chat()
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({ error: "rate_limited" })
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(500)
  })

  test("rejects unauthenticated chat", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hi" }),
    })
    expect(res.status).toBe(401)
  })

  test("404 when the focused day is missing", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "hi", dayId: "not-a-day" }),
    })
    expect(res.status).toBe(404)
  })

  test("503 when GEMINI_API_KEY is not configured", async () => {
    delete process.env.GEMINI_API_KEY
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "hi" }),
    })
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe("gemini_not_configured")
  })

  test("relays Gemini SSE and includes the trip in the system prompt", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    let capturedBody: {
      systemInstruction?: { parts: Array<{ text: string }> }
      generationConfig?: { thinkingConfig?: { thinkingLevel?: string } }
      tools?: Array<Record<string, unknown>>
      toolConfig?: unknown
    } | null = null
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      capturedBody = JSON.parse(String(init?.body)) as typeof capturedBody
      return geminiSseResponse(["Hello", " there"])
    }) as unknown as typeof fetch

    const { app } = makeApp()
    const trip = await createTrip(app)
    const dayId = (trip.days[0] as { id: string }).id
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "What's the plan?", dayId }),
    })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain(`data: ${JSON.stringify("Hello")}`)
    expect(text).toContain(`data: ${JSON.stringify(" there")}`)
    expect(text).toContain("data: [DONE]")
    const sys = capturedBody?.systemInstruction?.parts[0]?.text ?? ""
    expect(sys).toContain("Tokyo Long Weekend")
    expect(sys).toContain("FOCUSED DAY")
    expect(sys).toContain("propose_changes")
    expect(capturedBody?.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "minimal" })
    // Built-in Search plus our own functions, which the model only accepts
    // with server-side tool invocations switched on.
    expect(capturedBody?.tools?.[0]).toEqual({ googleSearch: {} })
    const declared = (capturedBody?.tools?.[1] as { functionDeclarations: Array<{ name: string }> }).functionDeclarations
    expect(declared.map((d) => d.name)).toContain("propose_changes")
    expect(capturedBody?.toolConfig).toEqual({ includeServerSideToolInvocations: true })
  })

  test("reports the model that answered in a meta event", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    globalThis.fetch = (async (url: string) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      return geminiRawSse([{ modelVersion: "gemini-4-neon", candidates: [{ content: { parts: [{ text: "Hi." }] } }] }])
    }) as unknown as typeof fetch

    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "hello" }),
    })
    const text = await res.text()
    expect(text).toContain('"meta":{"model":"gemini-4-neon"')
    expect(text.indexOf('"meta"')).toBeLessThan(text.indexOf('"Hi."'))
  })

  test("steps down to functions only when the model rejects Search with functions", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    const toolSets: unknown[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      const body = JSON.parse(String(init?.body)) as { tools?: unknown[] }
      toolSets.push(body.tools?.length ?? 0)
      if (body.tools?.length === 2) return new Response('{"error":{"message":"cannot be combined"}}', { status: 400 })
      return geminiSseResponse(["Fine."])
    }) as unknown as typeof fetch

    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "hello" }),
    })
    expect(await res.text()).toContain(`data: ${JSON.stringify("Fine.")}`)
    expect(toolSets).toEqual([2, 1])
  })

  test("runs propose_changes, validates it against the trip and emits a proposal", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    const { app } = makeApp()
    const trip = await createTrip(app)
    const dayId = (trip.days[0] as { id: string }).id
    await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          { ...trip.days[0], items: [{ id: "dinner", kind: "place", title: "Sushi Dai", time: "20:30", status: "none", createdBy: "user" }] },
          ...trip.days.slice(1),
        ],
      }),
    })

    const requests: Array<{ contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> }> = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      requests.push(JSON.parse(String(init?.body)))
      if (requests.length === 1) {
        return geminiRawSse([
          {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      thoughtSignature: "sig-1",
                      functionCall: {
                        id: "call-1",
                        name: "propose_changes",
                        args: {
                          summary: "Move dinner to 20:00",
                          changes: [
                            { op: "set_time", itemId: "dinner", time: "20:00" },
                            { op: "remove", itemId: "ghost" },
                          ],
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ])
      }
      return geminiSseResponse(["Apply moves **Sushi Dai** to 20:00."])
    }) as unknown as typeof fetch

    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "Move dinner to 8", dayId }),
    })
    const text = await res.text()
    const proposalLine = text.split("\n").find((line) => line.startsWith('data: {"proposal"')) ?? ""
    const { proposal } = JSON.parse(proposalLine.slice(5)) as {
      proposal: { summary: string; changes: Array<Record<string, unknown>> }
    }
    expect(proposal.summary).toBe("Move dinner to 20:00")
    expect(proposal.changes).toEqual([
      { id: "c1", op: "set_time", dayId, itemId: "dinner", title: "Sushi Dai", from: "20:30", time: "20:00" },
    ])
    expect(text).toContain("Apply moves **Sushi Dai** to 20:00.")
    expect(text.indexOf('data: {"proposal"')).toBeLessThan(text.indexOf("[DONE]"))

    // The second request replays the model's parts untouched (signature
    // included) and answers the call, with the bad change explained.
    const second = requests[1]!.contents
    expect(second[second.length - 2]!.parts[0]!.thoughtSignature).toBe("sig-1")
    const reply = second[second.length - 1]!.parts[0]!.functionResponse as {
      id: string
      response: { shown: number; rejected: string[] }
    }
    expect(reply.id).toBe("call-1")
    expect(reply.response.shown).toBe(1)
    expect(reply.response.rejected[0]).toContain("no stop with that itemId")
  })

  test("runs at most four paid lookups per round and answers the rest as skipped", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    const realMapsKey = process.env.GOOGLE_MAPS_API_KEY
    process.env.GOOGLE_MAPS_API_KEY = "maps-key"
    try {
      const { app } = makeApp()
      const trip = await createTrip(app)
      let placesCalls = 0
      const requests: Array<{ contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> }> = []
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (String(url).includes("places.googleapis.com")) {
          placesCalls++
          return Response.json({ places: [] })
        }
        if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
        requests.push(JSON.parse(String(init?.body)))
        if (requests.length === 1) {
          const calls = Array.from({ length: 6 }, (_, i) => ({
            functionCall: { id: `call-${i}`, name: "find_places", args: { query: `ramen ${i}` } },
          }))
          return geminiRawSse([{ candidates: [{ content: { parts: calls } }] }])
        }
        return geminiSseResponse(["Here is what I found."])
      }) as unknown as typeof fetch

      const res = await app.request(`/api/trips/${trip.id}/chat`, {
        method: "POST",
        headers: AUTH,
        body: JSON.stringify({ prompt: "Ramen everywhere" }),
      })
      await res.text()
      expect(placesCalls).toBe(4)
      const second = requests[1]!.contents
      const replies = second[second.length - 1]!.parts.map(
        (p) => (p.functionResponse as { id: string; response: { error?: string } }),
      )
      expect(replies.map((r) => r.id)).toEqual(["call-0", "call-1", "call-2", "call-3", "call-4", "call-5"])
      expect(replies.slice(4).every((r) => /Skipped/.test(r.response.error ?? ""))).toBe(true)
      expect(replies.slice(0, 4).some((r) => /Skipped/.test(r.response.error ?? ""))).toBe(false)
    } finally {
      if (realMapsKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY
      else process.env.GOOGLE_MAPS_API_KEY = realMapsKey
    }
  })

  test("passes earlier cards back so follow-ups can point at them", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    let contents: Array<{ role: string; parts: Array<{ text?: string }> }> = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      contents = (JSON.parse(String(init?.body)) as { contents: typeof contents }).contents
      return geminiSseResponse(["Ok."])
    }) as unknown as typeof fetch

    const { app } = makeApp()
    const trip = await createTrip(app)
    await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({
        prompt: "The second one. Add it to Saturday.",
        messages: [
          { role: "user", content: "Wine bars?" },
          {
            role: "assistant",
            content: "**Bloco** or **Black Sheep**.",
            places: [
              { ref: "ChIJbloco000", name: "Bloco" },
              { ref: "ChIJsheep000", name: "Black Sheep", address: "Praça das Flores 62" },
            ],
          },
        ],
      }),
    })
    expect(contents.map((c) => c.role)).toEqual(["user", "model", "user"])
    expect(contents[1]!.parts[0]!.text).toContain("2. Black Sheep (ref ChIJsheep000), Praça das Flores 62")
    expect(contents[2]!.parts[0]!.text).toBe("The second one. Add it to Saturday.")
  })

  test("emits web sources from grounding metadata", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    globalThis.fetch = (async (url: string) => {
      if (!String(url).includes(":streamGenerateContent")) return new Response("{}", { status: 500 })
      return geminiRawSse([
        {
          candidates: [
            {
              content: { parts: [{ text: "Senso-ji is open daily." }] },
              groundingMetadata: {
                groundingChunks: [{ web: { title: "senso-ji.jp", uri: "https://www.senso-ji.jp/about/" } }],
              },
            },
          ],
        },
      ])
    }) as unknown as typeof fetch

    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "temple?" }),
    })
    const text = await res.text()
    expect(text).toContain("Senso-ji")
    expect(text).toContain('"sources"')
    expect(text).toContain("senso-ji.jp")
  })

  test("says so when the model cannot be reached", async () => {
    process.env.GEMINI_API_KEY = "test-key"
    globalThis.fetch = (async () => new Response("nope", { status: 429 })) as unknown as typeof fetch
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/chat`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ prompt: "hello" }),
    })
    const text = await res.text()
    expect(text).toContain('"error":"The concierge isn’t available right now. Try again in a moment."')
    expect(text).toContain("data: [DONE]")
  })
})

const OTHER = { Authorization: "Bearer other-token", "Content-Type": "application/json" }

function placeItem(id: string, lat: number, lng: number) {
  return {
    id,
    kind: "place",
    title: id,
    status: "none",
    createdBy: "user",
    location: { name: id, lat, lng, source: "user" },
  }
}

type SummaryRow = {
  id: string
  center?: { lat: number; lng: number }
  points: Array<[number, number]>
  placeCount: number
}

async function summaryOf(app: Hono, tripId: string, headers: Record<string, string> = AUTH) {
  const res = await app.request("/api/trips", { headers })
  const { trips } = (await res.json()) as { trips: SummaryRow[] }
  return trips.find((t) => t.id === tripId)
}

describe("trip summary geography", () => {
  test("an empty trip has no center, no points and a zero place count", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const summary = (await summaryOf(app, trip.id))!
    expect(summary.center).toBeUndefined()
    expect(summary.points).toEqual([])
    expect(summary.placeCount).toBe(0)
  })

  test("derives center and [lng, lat] points from located items, and counts every place, pinned or not", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const patch = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          {
            id: "day-1",
            date: "2026-07-10",
            items: [
              placeItem("a", 35.123456, 139.654321),
              { id: "note", kind: "note", title: "No place", status: "none", createdBy: "user" },
              { id: "nameonly", kind: "place", title: "x", status: "none", createdBy: "user", location: { name: "x", source: "user" } },
            ],
          },
          { id: "day-2", date: "2026-07-11", items: [placeItem("b", 36, 140)] },
        ],
      }),
    })
    expect(patch.status).toBe(200)
    const summary = (await summaryOf(app, trip.id))!
    expect(summary.placeCount).toBe(3)
    expect(summary.points).toEqual([
      [139.6543, 35.1235],
      [140, 36],
    ])
    expect(summary.center!.lat).toBeCloseTo((35.123456 + 36) / 2, 6)
    expect(summary.center!.lng).toBeCloseTo((139.654321 + 140) / 2, 6)
  })

  test("an explicit center wins and points are down-sampled to 48", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const items = Array.from({ length: 100 }, (_, i) => placeItem(`p${i}`, 10 + i * 0.01, 20 + i * 0.01))
    const patch = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ center: { lat: 1.5, lng: 2.5 }, days: [{ id: "day-1", date: "2026-07-10", items }] }),
    })
    expect(patch.status).toBe(200)
    const summary = (await summaryOf(app, trip.id))!
    expect(summary.center).toEqual({ lat: 1.5, lng: 2.5 })
    expect(summary.placeCount).toBe(100)
    expect(summary.points.length).toBe(48)
    expect(summary.points[0]).toEqual([20, 10])
    expect(summary.points[47]).toEqual([20.99, 10.99])
  })

  test("create accepts a center and rejects an out-of-range one", async () => {
    const { app } = makeApp()
    const base = JSON.parse(newTripBody) as Record<string, unknown>
    const ok = await app.request("/api/trips", {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ ...base, center: { lat: 35.68, lng: 139.76 } }),
    })
    expect(ok.status).toBe(201)
    const { trip } = (await ok.json()) as { trip: { center?: { lat: number; lng: number } } }
    expect(trip.center).toEqual({ lat: 35.68, lng: 139.76 })
    const bad = await app.request("/api/trips", {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ ...base, center: { lat: 135, lng: 139.76 } }),
    })
    expect(bad.status).toBe(400)
  })
})

describe("invites and joining", () => {
  type Invite = { token: string; role: "viewer" | "editor"; createdAt: string }

  async function createInvite(app: Hono, tripId: string, role: "viewer" | "editor", headers = AUTH) {
    return app.request(`/api/trips/${tripId}/invites`, { method: "POST", headers, body: JSON.stringify({ role }) })
  }
  async function inviteFor(app: Hono, tripId: string, role: "viewer" | "editor") {
    const res = await createInvite(app, tripId, role)
    expect(res.status).toBe(200)
    return ((await res.json()) as { invite: Invite }).invite
  }
  async function join(app: Hono, token: string, body?: unknown, headers = OTHER) {
    return app.request(`/api/trips/join/${token}`, {
      method: "POST",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }
  async function patch(app: Hono, tripId: string, body: unknown, headers = AUTH) {
    return app.request(`/api/trips/${tripId}`, { method: "PATCH", headers, body: JSON.stringify(body) })
  }
  async function setRole(app: Hono, tripId: string, userId: string, role: "viewer" | "editor") {
    return app.request(`/api/trips/${tripId}/collaborators/${userId}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ role }) })
  }
  async function remove(app: Hono, tripId: string, userId: string) {
    return app.request(`/api/trips/${tripId}/collaborators/${userId}`, { method: "DELETE", headers: AUTH })
  }

  test("a sharing list read before someone was removed cannot put them back", async () => {
    const { app, store } = makeApp({ verifyAuth: async (header) => (header === "Bearer test-token" ? "user-1" : (header?.slice(7) ?? null)) })
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "viewer")
    for (const userId of ["user-2", "user-3"]) await join(app, invite.token, {}, { ...AUTH, Authorization: `Bearer ${userId}` })
    const staleList = (await store.get(trip.id))!.collaborators

    expect((await remove(app, trip.id, "user-2")).status).toBe(200)
    const listed = await patch(app, trip.id, { collaborators: staleList.map((c) => ({ ...c, role: "editor" })) })
    expect(listed.status).toBe(400)
    const stale = await setRole(app, trip.id, "user-2", "editor")
    expect(stale.status).toBe(404)
    expect(await stale.json()).toEqual({ error: "collaborator_not_found" })
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-3", role: "viewer" }])

    const changed = await setRole(app, trip.id, "user-3", "editor")
    expect(changed.status).toBe(200)
    expect(((await changed.json()) as { trip: { collaborators: unknown[] } }).trip.collaborators).toEqual([{ userId: "user-3", role: "editor" }])
  })

  test("every change to who is on a trip or to its links is a new version", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const versions = [(await store.get(trip.id))!.updatedAt]
    const changes: Array<[string, () => Promise<Response>]> = [
      ["create a link", () => createInvite(app, trip.id, "editor")],
      ["join", async () => join(app, (await store.get(trip.id))!.invites![0].token)],
      ["rename on joining", async () => join(app, (await store.get(trip.id))!.invites![0].token, { name: "Ana" })],
      ["change a role", () => setRole(app, trip.id, "user-2", "viewer")],
      ["remove someone", () => remove(app, trip.id, "user-2")],
      ["join again", async () => join(app, (await store.get(trip.id))!.invites![0].token)],
      ["leave", () => app.request(`/api/trips/${trip.id}/leave`, { method: "POST", headers: OTHER })],
      ["delete a link", async () => app.request(`/api/trips/${trip.id}/invites/${(await store.get(trip.id))!.invites![0].token}`, { method: "DELETE", headers: AUTH })],
    ]
    for (const [change, run] of changes) {
      expect([change, (await run()).status]).toEqual([change, 200])
      const updatedAt = (await store.get(trip.id))!.updatedAt
      expect([change, versions.includes(updatedAt)]).toEqual([change, false])
      versions.push(updatedAt)
    }
  })

  test("removing someone leaves everyone else, and removing them again changes nothing", async () => {
    const { app, store } = makeApp()
    const trip = await createSharedTrip(app, store, [{ userId: "user-2", role: "viewer" }, { userId: "user-3", role: "editor" }])
    await inviteFor(app, trip.id, "viewer")
    expect((await remove(app, trip.id, "user-2")).status).toBe(200)
    const after = (await store.get(trip.id))!
    expect(after.collaborators).toEqual([{ userId: "user-3", role: "editor" }])
    const again = await remove(app, trip.id, "user-2")
    expect(again.status).toBe(200)
    const unchanged = (await store.get(trip.id))!
    expect(unchanged.updatedAt).toBe(after.updatedAt)
    expect(unchanged.invites).toEqual(after.invites)
  })

  test("a trip with 50 people turns a newcomer away but lets those on it back in", async () => {
    const { app, store } = makeApp({ verifyAuth: async (header) => (header === "Bearer test-token" ? "user-1" : (header?.slice(7) ?? null)) })
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "viewer")
    const as = (userId: string) => ({ ...AUTH, Authorization: `Bearer ${userId}` })
    for (let i = 0; i < 50; i++) expect((await join(app, invite.token, {}, as(`guest-${i}`))).status).toBe(200)
    const full = await join(app, invite.token, {}, as("guest-50"))
    expect(full.status).toBe(409)
    expect(await full.json()).toEqual({ error: "trip_full", message: "This trip already has 50 people." })
    expect((await store.get(trip.id))!.collaborators).toHaveLength(50)
    expect((await join(app, invite.token, { name: "Back again" }, as("guest-7"))).status).toBe(200)
    expect((await join(app, invite.token, {}, AUTH)).status).toBe(200)
  })

  test("removing someone replaces the trip's links, so the one they joined with stops working", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const viewer = await inviteFor(app, trip.id, "viewer")
    const editor = await inviteFor(app, trip.id, "editor")
    expect((await join(app, editor.token)).status).toBe(200)
    const res = await remove(app, trip.id, "user-2")
    expect(res.status).toBe(200)
    const { trip: saved } = (await res.json()) as { trip: { invites: Invite[] } }
    expect(saved.invites.map((i) => i.role)).toEqual(["viewer", "editor"])
    expect(saved.invites.map((i) => i.token)).not.toContain(viewer.token)
    expect(saved.invites.map((i) => i.token)).not.toContain(editor.token)
    const back = await join(app, editor.token)
    expect(back.status).toBe(404)
    expect(await back.json()).toEqual({ error: "invite_not_found" })
    expect((await app.request(`/api/trips/${trip.id}`, { headers: OTHER })).status).toBe(404)
    expect((await join(app, saved.invites[1]!.token)).status).toBe(200)
  })

  test("raising someone to editor keeps the links as they are", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const viewer = await inviteFor(app, trip.id, "viewer")
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, viewer.token)
    const res = await setRole(app, trip.id, "user-2", "editor")
    expect(((await res.json()) as { trip: { invites: Invite[] } }).trip.invites.map((i) => i.token)).toEqual([viewer.token, editor.token])
  })

  test("a tab still holding the old links cannot bring them back", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, editor.token)
    const before = ((await (await app.request(`/api/trips/${trip.id}`, { headers: AUTH })).json()) as { trip: { updatedAt: string; invites: Invite[] } }).trip
    await remove(app, trip.id, "user-2")
    const replaced = (await store.get(trip.id))!.invites!.map((i) => i.token)
    const stale = { name: "Old tab", invites: before.invites }
    expect((await patch(app, trip.id, { ...stale, baseUpdatedAt: before.updatedAt })).status).toBe(409)
    expect((await patch(app, trip.id, stale)).status).toBe(200)
    expect((await store.get(trip.id))!.invites!.map((i) => i.token)).toEqual(replaced)
    expect((await join(app, editor.token)).status).toBe(404)
  })

  test("owner creates an invite, and the same role reuses it", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const first = await inviteFor(app, trip.id, "viewer")
    expect(first.role).toBe("viewer")
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{24,}$/)
    expect(Number.isNaN(Date.parse(first.createdAt))).toBe(false)
    const again = await inviteFor(app, trip.id, "viewer")
    expect(again.token).toBe(first.token)
    const editor = await inviteFor(app, trip.id, "editor")
    expect(editor.token).not.toBe(first.token)
  })

  test("invite creation validates the role", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/invites`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ role: "owner" }),
    })
    expect(res.status).toBe(400)
  })

  test("only the owner can create or delete invites", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "editor")
    // Stranger
    expect((await createInvite(app, trip.id, "viewer", OTHER)).status).toBe(404)
    // Editor collaborator
    expect((await join(app, invite.token)).status).toBe(200)
    expect((await createInvite(app, trip.id, "viewer", OTHER)).status).toBe(403)
    expect(
      (await app.request(`/api/trips/${trip.id}/invites/${invite.token}`, { method: "DELETE", headers: OTHER })).status,
    ).toBe(403)
  })

  test("deleting an invite revokes the link", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "viewer")
    const del = await app.request(`/api/trips/${trip.id}/invites/${invite.token}`, { method: "DELETE", headers: AUTH })
    expect(del.status).toBe(200)
    expect(await del.json()).toEqual({ ok: true })
    expect((await store.get(trip.id))!.invites).toEqual([])
    expect((await join(app, invite.token)).status).toBe(404)
  })

  test("turning off a link that was already replaced turns off nothing and answers the current links", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, editor.token)
    await setRole(app, trip.id, "user-2", "viewer")
    const current = (await store.get(trip.id))!.invites!
    const before = (await store.get(trip.id))!.updatedAt

    const del = await app.request(`/api/trips/${trip.id}/invites/${editor.token}`, { method: "DELETE", headers: AUTH })
    expect(del.status).toBe(409)
    const body = (await del.json()) as { error: string; trip: { invites: unknown[] } }
    expect(body.error).toBe("invite_changed")
    expect(body.trip.invites).toEqual(current)
    const after = (await store.get(trip.id))!
    expect(after.invites).toEqual(current)
    expect(after.updatedAt).toBe(before)
  })

  test("joining adds a collaborator with the invite role and trimmed name", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "viewer")
    const res = await join(app, invite.token, { name: "  Sam  " })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { trip: { id: string; slug: string; name: string }; access: string }
    expect(body.access).toBe("view")
    expect(body.trip).toEqual({ id: trip.id, slug: "tokyo-long-weekend-2026", name: "Tokyo Long Weekend" })
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-2", role: "viewer", name: "Sam" }])
    expect((await app.request(`/api/trips/${trip.id}`, { headers: OTHER })).status).toBe(200)
  })

  test("joining works without a body", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "editor")
    const res = await join(app, invite.token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { access: string }).access).toBe("edit")
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-2", role: "editor" }])
  })

  test("rejoining keeps a collaborator's role whichever link they use, and refreshes the name", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const viewer = await inviteFor(app, trip.id, "viewer")
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, viewer.token, { name: "Sam" })

    const viaEditor = await join(app, editor.token)
    expect(((await viaEditor.json()) as { access: string }).access).toBe("view")
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-2", role: "viewer", name: "Sam" }])

    await setRole(app, trip.id, "user-2", "editor")
    const viaViewer = await join(app, viewer.token, { name: "Samantha" })
    expect(((await viaViewer.json()) as { access: string }).access).toBe("edit")
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-2", role: "editor", name: "Samantha" }])
  })

  test("an old editor link does not undo the owner's downgrade to viewer", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, editor.token)
    const downgrade = await setRole(app, trip.id, "user-2", "viewer")
    expect(downgrade.status).toBe(200)

    const rejoin = await join(app, editor.token)
    expect(rejoin.status).toBe(404)
    expect((await store.get(trip.id))!.collaborators).toEqual([{ userId: "user-2", role: "viewer" }])
    expect((await patch(app, trip.id, { name: "Mine now" }, OTHER)).status).toBe(403)
  })

  test("leaving and rejoining through the old editor link does not undo a downgrade", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const viewer = await inviteFor(app, trip.id, "viewer")
    const editor = await inviteFor(app, trip.id, "editor")
    await join(app, editor.token)
    const downgrade = await setRole(app, trip.id, "user-2", "viewer")
    expect(downgrade.status).toBe(200)
    const { trip: owned } = (await downgrade.json()) as { trip: { invites: { token: string; role: string }[] } }
    const freshEditor = owned.invites.find((i) => i.role === "editor")!
    expect(freshEditor.token).not.toBe(editor.token)
    expect(owned.invites.find((i) => i.role === "viewer")!.token).toBe(viewer.token)

    expect((await app.request(`/api/trips/${trip.id}/leave`, { method: "POST", headers: OTHER })).status).toBe(200)
    const rejoin = await join(app, editor.token)
    expect(rejoin.status).toBe(404)
    expect(await rejoin.json()).toEqual({ error: "invite_not_found" })
    expect((await store.get(trip.id))!.collaborators).toEqual([])
    expect((await patch(app, trip.id, { name: "Mine now" }, OTHER)).status).toBe(404)
  })

  test("the owner joining their own link changes nothing", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "editor")
    const before = (await store.get(trip.id))!.updatedAt
    const res = await join(app, invite.token, { name: "Me" }, AUTH)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { access: string }).access).toBe("owner")
    const after = (await store.get(trip.id))!
    expect(after.collaborators).toEqual([])
    expect(after.updatedAt).toBe(before)
  })

  test("an unknown token is a 404 and joining requires auth", async () => {
    const { app } = makeApp()
    await createTrip(app)
    const res = await join(app, "nope-nope-nope-nope-nope-nope")
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "invite_not_found" })
    expect((await app.request("/api/trips/join/whatever", { method: "POST" })).status).toBe(401)
  })

  test("a collaborator can leave; the owner cannot", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "editor")
    await join(app, invite.token)

    const ownerLeave = await app.request(`/api/trips/${trip.id}/leave`, { method: "POST", headers: AUTH })
    expect(ownerLeave.status).toBe(400)
    expect(await ownerLeave.json()).toEqual({ error: "owner_cannot_leave" })

    const leave = await app.request(`/api/trips/${trip.id}/leave`, { method: "POST", headers: OTHER })
    expect(leave.status).toBe(200)
    expect(await leave.json()).toEqual({ ok: true })
    expect((await store.get(trip.id))!.collaborators).toEqual([])
    expect((await app.request(`/api/trips/${trip.id}`, { headers: OTHER })).status).toBe(404)
  })

  test("invites are only returned to the owner and survive collaborator edits", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const invite = await inviteFor(app, trip.id, "editor")
    await join(app, invite.token)

    const asOwner = (await (await app.request(`/api/trips/${trip.id}`, { headers: AUTH })).json()) as {
      trip: { invites?: Invite[] }
    }
    expect(asOwner.trip.invites).toEqual([invite])

    const asEditor = (await (await app.request(`/api/trips/${trip.id}`, { headers: OTHER })).json()) as {
      trip: Record<string, unknown>
    }
    expect("invites" in asEditor.trip).toBe(false)

    // An editor's save neither leaks nor drops the stored invites, and
    // cannot inject its own.
    const patch = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: OTHER,
      body: JSON.stringify({ name: "Renamed", invites: [{ token: "evil", role: "editor", createdAt: "x" }] }),
    })
    expect(patch.status).toBe(200)
    const patched = (await patch.json()) as { trip: Record<string, unknown> }
    expect(patched.trip.name).toBe("Renamed")
    expect("invites" in patched.trip).toBe(false)
    expect((await store.get(trip.id))!.invites).toEqual([invite])

    const ownerPatch = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ invites: [] }),
    })
    expect(((await ownerPatch.json()) as { trip: { invites?: Invite[] } }).trip.invites).toEqual([invite])

    // Summaries never carry invites.
    const summary = (await summaryOf(app, trip.id, AUTH)) as unknown as Record<string, unknown>
    expect("invites" in summary).toBe(false)
  })
})

describe("slow /generate body", () => {
  const draft = () =>
    JSON.stringify({
      summary: "Plan ready.",
      days: [{ title: "Asakusa", items: [{ kind: "place", title: "Senso-ji", location: { name: "Senso-ji", lat: 35.7, lng: 139.8 } }] }],
    })

  test("a client that hangs up mid-heartbeat does not crash the process, and the draft still lands", async () => {
    const uncaught: unknown[] = []
    const onUncaught = (err: unknown) => uncaught.push(err)
    process.on("uncaughtException", onUncaught)
    try {
      let release!: () => void
      const hold = new Promise<void>((resolve) => (release = resolve))
      const { app, store } = makeApp({
        llm: async () => {
          await hold
          return draft()
        },
        generateGraceMs: 1,
        generateHeartbeatMs: 2,
      })
      const trip = await createTrip(app)
      const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
      const reader = res.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(" \n")
      await reader.cancel()
      await Bun.sleep(20) // several heartbeats past the hang-up
      release()
      await Bun.sleep(20)
      expect(uncaught).toEqual([])
      expect((await store.get(trip.id))!.days[0]!.items.map((i) => i.title)).toEqual(["Senso-ji"])
    } finally {
      process.off("uncaughtException", onUncaught)
    }
  })

  test("merges the draft onto the trip as it is now, not as it was when the draft began", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const { app, store } = makeApp({
      llm: async () => {
        await hold
        return draft()
      },
    })
    const trip = await createTrip(app)
    const pending = app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    await Bun.sleep(5)
    // While the model works: a rename and a new invite link.
    await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ name: "Renamed" }) })
    await app.request(`/api/trips/${trip.id}/invites`, { method: "POST", headers: AUTH, body: JSON.stringify({ role: "viewer" }) })
    release()
    const res = await pending
    expect(res.status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.name).toBe("Renamed")
    expect(stored.invites?.length).toBe(1)
    expect(stored.days[0]!.items[0]!.title).toBe("Senso-ji")
  })

  test("a stop added while the draft ran stays on its day, in time order", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    const timedDraft = () =>
      JSON.stringify({
        days: [
          { items: [{ kind: "place", title: "Senso-ji", time: "09:00", location: { name: "Senso-ji", lat: 35.7, lng: 139.8 } }] },
          { items: [{ kind: "place", title: "Meiji Shrine", time: "10:00" }, { kind: "place", title: "Omoide Yokocho", time: "21:00" }] },
        ],
      })
    const { app, store } = makeApp({
      llm: async () => {
        started()
        await hold
        return timedDraft()
      },
    })
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string; days: Array<{ id: string; items: unknown[] }> }
    const pending = app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    await asked
    const mine = { id: "mine-1", kind: "place", title: "Dinner I booked myself", time: "19:00", status: "booked", createdBy: "user" }
    const days = trip.days.map((day, i) => (i === 1 ? { ...day, items: [mine] } : day))
    const saved = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ days, baseUpdatedAt: trip.updatedAt }) })
    expect(saved.status).toBe(200)
    release()
    expect((await pending).status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.days[1]!.items.map((i) => i.title)).toEqual(["Meiji Shrine", "Dinner I booked myself", "Omoide Yokocho"])
  })

  test("a day added to the trip while the draft ran keeps its stops, and the days still match the dates", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    const { app, store } = makeApp({
      llm: async () => {
        started()
        await hold
        return draft()
      },
    })
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string; days: Array<{ id: string; date: string; items: unknown[] }> }
    const pending = app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    await asked
    // Someone else on the trip makes it a day longer and plans that day.
    const extra = { id: "day-4", date: "2026-07-13", items: [{ id: "late-1", kind: "place", title: "Tsukiji breakfast", status: "none", createdBy: "user" }] }
    const longer = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ endDate: "2026-07-13", days: [...trip.days, extra], baseUpdatedAt: trip.updatedAt }),
    })
    expect(longer.status).toBe(200)
    release()
    expect((await pending).status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.endDate).toBe("2026-07-13")
    expect(stored.days.map((d) => d.date)).toEqual(["2026-07-10", "2026-07-11", "2026-07-12", "2026-07-13"])
    expect(new Set(stored.days.map((d) => d.id)).size).toBe(4)
    expect(stored.days[0]!.items[0]!.title).toBe("Senso-ji")
    expect(stored.days[3]!.items.map((i) => i.title)).toEqual(["Tsukiji breakfast"])
  })

  test("a day taken off the trip while the draft ran does not come back with the draft", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    const { app, store } = makeApp({
      llm: async () => {
        started()
        await hold
        return draft()
      },
    })
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string; days: unknown[] }
    const pending = app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    await asked
    const shorter = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ endDate: "2026-07-11", days: trip.days.slice(0, 2), baseUpdatedAt: trip.updatedAt }),
    })
    expect(shorter.status).toBe(200)
    release()
    expect((await pending).status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.days.map((d) => d.date)).toEqual(["2026-07-10", "2026-07-11"])
    expect(stored.days[0]!.items[0]!.title).toBe("Senso-ji")
  })

  test("the days named as thin are counted on the trip as it is now, not on the draft's dates", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    const { app } = makeApp({
      llm: async () => {
        started()
        await hold
        return draft()
      },
    })
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string; days: Array<{ id: string; date: string; items: unknown[] }> }
    const pending = app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: "{}" })
    await asked
    // The trip starts a day earlier now: the draft's day 1 (07-10) is the trip's day 2.
    const earlier = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ startDate: "2026-07-09", days: [{ id: "day-0", date: "2026-07-09", items: [] }, ...trip.days], baseUpdatedAt: trip.updatedAt }),
    })
    expect(earlier.status).toBe(200)
    release()
    const res = await pending
    expect(res.status).toBe(200)
    const body = (await res.json()) as { trip: { days: Array<{ date: string; items: Array<{ title: string }> }> }; incompleteDays: number[] }
    expect(body.trip.days.map((d) => d.date)).toEqual(["2026-07-09", "2026-07-10", "2026-07-11", "2026-07-12"])
    expect(body.trip.days[1]!.items[0]!.title).toBe("Senso-ji")
    // Every drafted day is thin (one stop or none). Day 1 is the traveler's
    // new day, which the draft never touched; by the draft's own count it
    // would be named, and Day 4 would not.
    expect(body.incompleteDays).toEqual([2, 3, 4])
  })

  test("a redraft still replaces the stops it was asked to replace", async () => {
    const { app, store } = makeApp({ llm: async () => draft() })
    const trip = (await createTrip(app)) as unknown as { id: string; days: Array<{ id: string; items: unknown[] }> }
    const old = { id: "old-1", kind: "place", title: "Old plan", status: "none", createdBy: "user" }
    await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify({ days: trip.days.map((d) => ({ ...d, items: [old] })) }) })
    const res = await app.request(`/api/trips/${trip.id}/generate`, { method: "POST", headers: AUTH, body: JSON.stringify({ replaceExisting: true }) })
    expect(res.status).toBe(200)
    const titles = (await store.get(trip.id))!.days.flatMap((d) => d.items.map((i) => i.title))
    expect(titles).not.toContain("Old plan")
  })
})

describe("PATCH with baseUpdatedAt", () => {
  async function patch(app: Hono, id: string, body: unknown, headers: Record<string, string> = AUTH) {
    return app.request(`/api/trips/${id}`, { method: "PATCH", headers, body: JSON.stringify(body) })
  }

  test("a save based on the current version lands and moves updatedAt on", async () => {
    const { app } = makeApp()
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string }
    const res = await patch(app, trip.id, { name: "First", baseUpdatedAt: trip.updatedAt })
    expect(res.status).toBe(200)
    const { trip: saved } = (await res.json()) as { trip: { name: string; updatedAt: string } }
    expect(saved.name).toBe("First")
    expect(saved.updatedAt).not.toBe(trip.updatedAt)
    // Chaining on the returned version keeps working, even within one millisecond.
    expect((await patch(app, trip.id, { name: "Second", baseUpdatedAt: saved.updatedAt })).status).toBe(200)
  })

  // The editor knows a landed save whose answer it lost by these fields coming back as sent (`isOwnSave`).
  test("a save is stored as sent, so a later 409 carrying it is recognizable", async () => {
    const { app } = makeApp()
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string; days: Array<{ id: string; date: string }> }
    const stop = {
      id: "it-1",
      kind: "place",
      title: "Senso-ji",
      time: "09:00",
      notes: "Go early",
      status: "none",
      createdBy: "user",
      location: { name: "Senso-ji", lat: 35.71, lng: 139.79, source: "user" },
    }
    const sent = {
      name: "Moved",
      tags: ["temples"],
      days: trip.days.map((d, i) => ({ ...d, title: `Day ${i + 1}`, items: i === 1 ? [stop] : [] })),
      party: [],
      expenses: [],
      checklist: [],
      ideas: [],
    }
    const res = await patch(app, trip.id, { ...sent, description: null, budget: null, baseUpdatedAt: trip.updatedAt })
    expect(res.status).toBe(200)
    const { trip: saved } = (await res.json()) as { trip: Record<string, unknown> }
    for (const [key, value] of Object.entries(sent)) expect(saved[key], key).toEqual(value)
  })

  test("a save based on an older version is refused with the current trip and writes nothing", async () => {
    const { app, store } = makeApp()
    const trip = (await createTrip(app)) as unknown as { id: string; updatedAt: string }
    const first = (await (await patch(app, trip.id, { name: "Theirs" })).json()) as { trip: { updatedAt: string } }
    const res = await patch(app, trip.id, { name: "Mine", baseUpdatedAt: trip.updatedAt })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: string; trip: { name: string; updatedAt: string } }
    expect(body.error).toBe("conflict")
    expect(body.trip.name).toBe("Theirs")
    expect(body.trip.updatedAt).toBe(first.trip.updatedAt)
    expect((await store.get(trip.id))!.name).toBe("Theirs")
  })

  test("the conflict body is the trip as that user may see it (no invites for an editor)", async () => {
    const { app, store } = makeApp()
    const trip = await createSharedTrip(app, store, [{ userId: "user-2", role: "editor" }])
    await app.request(`/api/trips/${trip.id}/invites`, { method: "POST", headers: AUTH, body: JSON.stringify({ role: "viewer" }) })
    const res = await patch(app, trip.id, { name: "Stale", baseUpdatedAt: trip.updatedAt }, OTHER)
    expect(res.status).toBe(409)
    const body = (await res.json()) as { trip: Record<string, unknown> }
    expect("invites" in body.trip).toBe(false)
  })

  test("without baseUpdatedAt the patch merges onto a write that lands mid-save", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const realCas = store.updateIfUnchanged.bind(store)
    let sneaked = false
    store.updateIfUnchanged = async (next, expected) => {
      if (!sneaked) {
        sneaked = true
        const current = (await store.get(next.id))!
        await realCas(
          { ...current, collaborators: [{ userId: "user-3", role: "viewer" }], updatedAt: "2099-01-01T00:00:00.000Z" },
          current.updatedAt,
        )
      }
      return realCas(next, expected)
    }
    const res = await patch(app, trip.id, { name: "Old client" })
    expect(res.status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.name).toBe("Old client")
    expect(stored.collaborators).toEqual([{ userId: "user-3", role: "viewer" }])
  })

  test("a save that loses the compare-and-set three times is a conflict with the trip as it is now", async () => {
    const { app, store } = makeApp()
    const trip = await createSharedTrip(app, store, [{ userId: "user-2", role: "editor" }])
    await app.request(`/api/trips/${trip.id}/invites`, { method: "POST", headers: AUTH, body: JSON.stringify({ role: "viewer" }) })
    let tries = 0
    store.updateIfUnchanged = async () => {
      tries++
      return false
    }
    for (const [headers, seesInvites] of [[AUTH, true], [OTHER, false]] as const) {
      tries = 0
      const res = await patch(app, trip.id, { name: "Never lands" }, headers)
      expect(res.status).toBe(409)
      const body = (await res.json()) as { error: string; trip: Record<string, unknown> & { name: string } }
      expect(body.error).toBe("conflict")
      expect(body.trip.name).toBe("Tokyo Long Weekend")
      expect("invites" in body.trip).toBe(seesInvites)
      expect(tries).toBe(3)
    }
  })

  test("reserved permalinks are refused", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    for (const slug of ["new", "join", "korea-2026"]) {
      expect((await patch(app, trip.id, { slug })).status).toBe(400)
    }
  })
})

describe("enhancement run lifecycle", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  function runningRun(tripId: string, createdAt: string) {
    return {
      id: "run-live",
      tripId,
      scope: "trip" as const,
      status: "running" as const,
      suggestions: [],
      appliedSuggestionIds: [],
      createdAt,
    }
  }

  test("refuses a second review while one is running, and hands back the one in flight", async () => {
    const { app, store } = makeApp({ llm: async () => "{}" })
    const trip = await createTrip(app)
    // Queued, not merely saved: the queue is what knows a review is live.
    await store.enqueueReview(runningRun(trip.id, ago(1_000)), { scope: "trip" }, REVIEW_MAX_ATTEMPTS)
    const res = await app.request(`/api/trips/${trip.id}/enhance`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ scope: "trip" }),
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: string; run: { id: string; status: string } }
    expect(body.error).toBe("enhancement_running")
    expect(body.run).toMatchObject({ id: "run-live", status: "running" })
  })

  test("twenty reviews per ten minutes per user, across all their trips, then 429 with Retry-After", async () => {
    const idle: ReviewWorker = {
      kick: () => {},
      sweep: async () => {},
      start: () => {},
      stop: () => {},
      drain: async () => {},
      inflight: () => 0,
      cancel: async () => null,
    }
    const { app } = makeApp({ llm: async () => "{}", reviewWorker: idle })
    // One live review per trip, so a review per trip: each a fresh queue of paid model calls.
    const trips = []
    for (let i = 0; i < 21; i++) trips.push(await createTrip(app))
    const enhance = (tripId: string, headers = AUTH) =>
      app.request(`/api/trips/${tripId}/enhance`, { method: "POST", headers, body: JSON.stringify({ scope: "trip" }) })
    const statuses: number[] = []
    for (const trip of trips.slice(0, 20)) statuses.push((await enhance(trip.id)).status)
    expect(statuses).toEqual(new Array(20).fill(202))
    const refused = await enhance(trips[20]!.id)
    expect(refused.status).toBe(429)
    expect(((await refused.json()) as { error: string }).error).toBe("rate_limited")
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(500)
  })

  test("queues the review with its request and kicks the worker with the new run", async () => {
    const kicked: Array<string | undefined> = []
    const reviewWorker: ReviewWorker = {
      kick: (runId) => void kicked.push(runId),
      sweep: async () => {},
      start: () => {},
      stop: () => {},
      drain: async () => {},
      inflight: () => 0,
      cancel: async () => null,
    }
    const { app, store } = makeApp({ llm: async () => "{}", reviewWorker })
    const trip = await createTrip(app)
    const run = await startEnhance(app, trip.id, { scope: "day", dayId: "day-2", prompt: "rainy-day ideas" })
    expect(kicked).toEqual([run.id])
    expect((run as { queue?: unknown }).queue).toEqual({ state: "queued", attempt: 0, maxAttempts: REVIEW_MAX_ATTEMPTS, nextAttemptAt: expect.any(String) })
    // The request rides with the queued run: a worker in another process
    // (or after a restart) reviews exactly what was asked for.
    const claim = await store.claimReview("test-worker", 60_000, run.id)
    expect(claim?.request).toEqual({ scope: "day", dayId: "day-2", prompt: "rainy-day ideas" })
  })

  test("a database that is not set up answers 503 naming both setup files, not a 500", async () => {
    const store = new MemoryTripStore()
    store.enqueueReview = async () => {
      throw new Error("PGRST205: Could not find the table 'public.trip_enhancement_runs' in the schema cache")
    }
    const { app } = makeApp({ store, llm: async () => "{}" })
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}/enhance`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ scope: "trip" }),
    })
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: string; message: string }
    expect(body.error).toBe("trips_not_provisioned")
    expect(body.message).toContain("A new database: apply supabase/schema.sql")
    expect(body.message).toContain("20261121_trip_review_queue.sql")
  })

  test("two reviews started together: one runs, the other is refused", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const { app } = makeApp({
      llm: async () => {
        await hold
        return JSON.stringify({ suggestions: [] })
      },
    })
    const trip = await createTrip(app)
    const start = () =>
      app.request(`/api/trips/${trip.id}/enhance`, { method: "POST", headers: AUTH, body: JSON.stringify({ scope: "trip" }) })
    const statuses = (await Promise.all([start(), start()])).map((r) => r.status).sort()
    expect(statuses).toEqual([202, 409])
    release()
  })

  test("a run stranded by a restart reads as failed and does not block a new review", async () => {
    const { app, store } = makeApp({ llm: async () => JSON.stringify({ suggestions: [] }) })
    const trip = await createTrip(app)
    await store.saveRun(runningRun(trip.id, ago(11 * 60_000)))
    const res = await app.request(`/api/trips/${trip.id}/enhancements/run-live`, { headers: AUTH })
    const body = (await res.json()) as { run: { status: string }; error?: string; message?: string }
    expect(body.run.status).toBe("error")
    expect(body.error).toBe("enhancement_failed")
    expect(body.message).toMatch(/interrupted/i)
    const list = (await (await app.request(`/api/trips/${trip.id}/enhancements`, { headers: AUTH })).json()) as {
      runs: Array<{ status: string }>
    }
    expect(list.runs.map((r) => r.status)).toEqual(["error"])
    await startEnhance(app, trip.id)
  })

  test("Stop ends a queued review for good and says so; another trip cannot stop it", async () => {
    const { app, store } = makeApp({ llm: async () => "{}" })
    const trip = await createTrip(app)
    const other = await createTrip(app)
    await store.enqueueReview(runningRun(trip.id, ago(1_000)), { scope: "trip" }, REVIEW_MAX_ATTEMPTS)
    const cancel = (tripId: string) => app.request(`/api/trips/${tripId}/enhancements/run-live/cancel`, { method: "POST", headers: AUTH })

    expect((await cancel(other.id)).status).toBe(404)
    const res = await cancel(trip.id)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { run: { status: string; outcomeReason: string } }
    expect(body.run).toMatchObject({ status: "error", outcomeReason: "This AI review was stopped before it finished." })
    // Ended, so a new review can start.
    await startEnhance(app, trip.id)
  })

  test("a poll of a running review reads the trip once and answers without it", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const run = runningRun(trip.id, ago(1_000))
    await store.saveRun(run)
    let reads = 0
    const get = store.get.bind(store)
    store.get = (id) => {
      reads++
      return get(id)
    }
    const res = await app.request(`/api/trips/${trip.id}/enhancements/run-live`, { headers: AUTH })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ run, applied: [] })
    expect(reads).toBe(1)
  })

  test("a poll that finds the review finished carries the trip as it is now", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    await store.saveRun({
      ...runningRun(trip.id, ago(1_000)),
      status: "complete",
      outcome: "no_adds_needed",
      outcomeReason: "The days already hold enough.",
    })
    const res = await app.request(`/api/trips/${trip.id}/enhancements/run-live`, { headers: AUTH })
    const body = (await res.json()) as { run: { status: string }; trip: { id: string }; applied: string[] }
    expect(body.run.status).toBe("complete")
    expect(body.trip.id).toBe(trip.id)
    expect(body.applied).toEqual([])
  })

  test("apply refuses a run that has not finished", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    await store.saveRun(runningRun(trip.id, ago(1_000)))
    const res = await app.request(`/api/trips/${trip.id}/enhancements/run-live/apply`, {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ suggestionIds: ["sug-x"] }),
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe("run_not_complete")
  })

  /** A trip whose days are titled A and B, and a finished review that swaps them. */
  async function swapReview(app: Hono, store: MemoryTripStore) {
    const trip = await createTrip(app)
    await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        days: [
          { id: "day-1", date: "2026-07-10", title: "A", items: [] },
          { id: "day-2", date: "2026-07-11", title: "B", items: [] },
        ],
      }),
    })
    await store.saveRun({
      id: "run-done",
      tripId: trip.id,
      scope: "trip",
      status: "complete",
      outcome: "no_adds_needed",
      outcomeReason: "Fine as is.",
      suggestions: [
        { id: "sug-swap", kind: "swap_days", dayId: "day-1", toDayId: "day-2", title: "Swap", detail: "", confidence: "high" },
      ],
      appliedSuggestionIds: [],
      createdAt: new Date().toISOString(),
    })
    const apply = () =>
      app.request(`/api/trips/${trip.id}/enhancements/run-done/apply`, {
        method: "POST",
        headers: AUTH,
        body: JSON.stringify({ suggestionIds: ["sug-swap"] }),
      })
    const titles = async () => (await store.get(trip.id))!.days.map((d) => d.title)
    return { trip, apply, titles }
  }

  test("an apply whose run write fails once still records it, so trying again changes nothing", async () => {
    const { app, store } = makeApp()
    const { trip, apply, titles } = await swapReview(app, store)
    const realSaveRun = store.saveRun.bind(store)
    let failures = 1
    store.saveRun = async (run) => {
      if (failures-- > 0) throw new Error("supabase POST /trip_enhancement_runs → 503")
      return realSaveRun(run)
    }
    const first = await apply()
    expect(first.status).toBe(200)
    expect(((await first.json()) as { applied: string[] }).applied).toEqual(["sug-swap"])
    expect(await titles()).toEqual(["B", "A"])
    expect((await store.getRun(trip.id, "run-done"))!.appliedSuggestionIds).toEqual(["sug-swap"])
    expect((await apply()).status).toBe(200)
    expect(await titles()).toEqual(["B", "A"])
  })

  test("an apply whose run write keeps failing answers what landed instead of a 500", async () => {
    const { app, store } = makeApp()
    const { apply, titles } = await swapReview(app, store)
    store.saveRun = async () => {
      throw new Error("supabase POST /trip_enhancement_runs → 503")
    }
    const res = await apply()
    expect(res.status).toBe(200)
    const body = (await res.json()) as { trip: { days: Array<{ title: string }> }; applied: string[]; skipped: string[]; skipReasons: Record<string, string> }
    expect(body).toMatchObject({ applied: ["sug-swap"], skipped: [], skipReasons: {} })
    expect(body.trip.days.map((d) => d.title)).toEqual(["B", "A"])
    expect(await titles()).toEqual(["B", "A"])
  })

  test("two applies of the same suggestion at once apply it once", async () => {
    const { app, store } = makeApp()
    const { trip, apply } = await swapReview(app, store)
    const responses = await Promise.all([apply(), apply()])
    const bodies = (await Promise.all(responses.map((r) => r.json()))) as Array<{ applied: string[] }>
    expect(bodies.flatMap((b) => b.applied)).toEqual(["sug-swap"])
    expect((await store.get(trip.id))!.days.map((d) => d.title)).toEqual(["B", "A"])
    expect((await store.getRun(trip.id, "run-done"))!.appliedSuggestionIds).toEqual(["sug-swap"])
  })
})

describe("planning extras (budget, party, expenses, checklist, item cost)", () => {
  async function patch(app: Hono, id: string, body: unknown) {
    return app.request(`/api/trips/${id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify(body) })
  }
  async function read(app: Hono, id: string) {
    const res = await app.request(`/api/trips/${id}`, { headers: AUTH })
    expect(res.status).toBe(200)
    return ((await res.json()) as { trip: Record<string, unknown> & { days: Array<{ id: string; date: string; items: unknown[] }> } }).trip
  }

  test("are stored and read back, not stripped by the schema", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    const fresh = await read(app, trip.id)
    const day = fresh.days[0]!
    const extras = {
      budget: { currency: "JPY", total: 300000 },
      party: [{ id: "p-1", name: "Anthony", userId: "user-1" }, { id: "p-2", name: "Sam" }],
      expenses: [
        {
          id: "e-1",
          title: "Sushi",
          amount: 12000,
          currency: "JPY",
          category: "food",
          date: day.date,
          paidBy: "p-1",
          splitWith: ["p-1", "p-2"],
          createdAt: "2026-07-10T12:00:00.000Z",
        },
      ],
      checklist: [{ id: "c-1", text: "Passport", done: false, group: "documents", assignee: "p-2", createdAt: "2026-07-01T00:00:00.000Z" }],
      days: fresh.days.map((d, i) =>
        i === 0
          ? { ...d, items: [{ id: "i-1", kind: "place", title: "Tsukiji", status: "none", createdBy: "user", cost: { amount: 3500, currency: "JPY" } }] }
          : d,
      ),
    }
    expect((await patch(app, trip.id, extras)).status).toBe(200)
    const saved = await read(app, trip.id)
    expect(saved.budget).toEqual(extras.budget)
    expect(saved.party).toEqual(extras.party)
    expect(saved.expenses).toEqual(extras.expenses)
    expect(saved.checklist).toEqual(extras.checklist)
    expect((saved.days[0]!.items[0] as { cost: unknown }).cost).toEqual({ amount: 3500, currency: "JPY" })
  })

  test("a patch that does not name them keeps them; budget null clears the budget", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    await patch(app, trip.id, { budget: { currency: "EUR", total: 900 }, checklist: [] })
    await patch(app, trip.id, { name: "Renamed" })
    expect((await read(app, trip.id)).budget).toEqual({ currency: "EUR", total: 900 })
    expect((await patch(app, trip.id, { budget: null })).status).toBe(200)
    expect("budget" in (await read(app, trip.id))).toBe(false)
  })

  test("refuses a bad currency code or a negative amount", async () => {
    const { app } = makeApp()
    const trip = await createTrip(app)
    expect((await patch(app, trip.id, { budget: { currency: "euro" } })).status).toBe(400)
    const bad = [{ id: "e", title: "x", amount: -1, currency: "EUR", category: "food", createdAt: "now" }]
    expect((await patch(app, trip.id, { expenses: bad })).status).toBe(400)
  })
})

describe("link schemes on save", () => {
  async function patch(app: Hono, id: string, body: unknown) {
    return app.request(`/api/trips/${id}`, { method: "PATCH", headers: AUTH, body: JSON.stringify(body) })
  }
  async function tripWithDay(app: Hono) {
    const trip = (await createTrip(app)) as unknown as { id: string; days: Array<{ id: string; date: string }> }
    return { id: trip.id, day: trip.days[0]! }
  }
  const unsafe = ["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "\njavascript:x", "DATA:text/html,<b>x</b>", "vbscript:msgbox", "file:///etc/passwd", "\u0000javascript:x", "mailto:a@b.co", "intent://scan#Intent;end", "blob:https://x.test/1"]
  const kept = ["https://example.com", "www.exa", "example.com/a", "https://x.test/?q=javascript:alert(1)", "datastore.example.com", "javascript", "HTTP://example.com", "/relative/path", ""]

  test("item links that are not web pages are dropped and the rest are kept, in order", async () => {
    const { app, store } = makeApp()
    const { id, day } = await tripWithDay(app)
    const links = [kept[0]!, ...unsafe, ...kept.slice(1)]
    const item = { id: "i1", kind: "place", title: "Senso-ji", links }
    const res = await patch(app, id, { days: [{ id: day.id, date: day.date, items: [item] }] })
    expect(res.status).toBe(200)
    expect((await store.get(id))!.days[0]!.items[0]!.links).toEqual(kept)
  })

  test("an unsafe reservation url is cleared and a safe one is kept", async () => {
    const { app, store } = makeApp()
    const { id, day } = await tripWithDay(app)
    const reservation = (url: string) => ({ type: "meal", status: "confirmed", url })
    const items = [
      { id: "bad", kind: "reservation", title: "Dinner", reservation: reservation(" JavaScript:alert(document.cookie)") },
      { id: "good", kind: "reservation", title: "Lunch", reservation: reservation("https://example.com/booking") },
    ]
    expect((await patch(app, id, { days: [{ id: day.id, date: day.date, items }] })).status).toBe(200)
    const [bad, good] = (await store.get(id))!.days[0]!.items
    expect(bad!.reservation?.url).toBeUndefined()
    expect(bad!.reservation?.type).toBe("meal")
    expect(good!.reservation?.url).toBe("https://example.com/booking")
  })

  test("wishlist ideas get the same cleaning", async () => {
    const { app, store } = makeApp()
    const { id } = await tripWithDay(app)
    const idea = { id: "idea-1", kind: "place", title: "Bar", links: ["data:text/html,x", "https://bar.example"], reservation: { type: "bar", status: "pending", url: "vbscript:x" } }
    expect((await patch(app, id, { ideas: [idea] })).status).toBe(200)
    const stored = (await store.get(id))!.ideas![0]!
    expect(stored.links).toEqual(["https://bar.example"])
    expect(stored.reservation?.url).toBeUndefined()
  })
})

describe("write body size", () => {
  const MB = 1024 * 1024
  const ko = (n: number) => "경복궁 야경 투어 예약 필수 ".repeat(Math.ceil(n / 16)).slice(0, n)

  test("a 200-idea, 1000-expense trip with long Korean notes still saves", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const ideas = Array.from({ length: 200 }, (_, i) => ({
      id: `idea-${i}`,
      kind: "place",
      title: ko(30),
      notes: ko(500),
      links: ["https://www.instagram.com/p/ABCDEFGHIJK/", "https://map.naver.com/p/entry/place/1234567890"],
      location: { name: ko(30), address: ko(60), lat: 37.5796, lng: 126.977, placeId: "ChIJod7tSseifDUR9hXHLFNGMIs", category: "landmark" },
    }))
    const expenses = Array.from({ length: 1000 }, (_, i) => ({
      id: `exp-${i}`,
      title: ko(30),
      amount: 12345.67,
      currency: "KRW",
      category: "food",
      date: "2026-10-03",
      paidBy: "person-1",
      splitWith: ["person-1", "person-2", "person-3", "person-4"],
      notes: ko(120),
      createdAt: "2026-10-03T12:34:56.789Z",
    }))
    const days = Array.from({ length: 12 }, (_, d) => ({
      id: `day-${d + 1}`,
      date: `2026-07-${String(10 + d).padStart(2, "0")}`,
      items: Array.from({ length: 10 }, (_, i) => ({
        id: `stop-${d}-${i}`,
        kind: "place",
        title: ko(30),
        notes: ko(150),
        status: "none",
        createdBy: "user",
        location: { name: ko(30), lat: 37.5 + i / 100, lng: 127 + d / 100, source: "user" },
      })),
    }))
    const body = JSON.stringify({ days, ideas, expenses })
    expect(new TextEncoder().encode(body).length).toBeGreaterThan(1_000_000)
    const res = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body })
    expect(res.status).toBe(200)
    const stored = (await store.get(trip.id))!
    expect(stored.ideas).toHaveLength(200)
    expect(stored.expenses).toHaveLength(1000)
  })

  const oversized = JSON.stringify({ name: "Renamed", padding: "y".repeat(2 * MB) })

  test("an oversized PATCH that states its length is refused with 413 and writes nothing", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const res = await app.request(`/api/trips/${trip.id}`, {
      method: "PATCH",
      headers: { ...AUTH, "Content-Length": String(oversized.length) },
      body: oversized,
    })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { error: string }).error).toBe("too_large")
    expect((await store.get(trip.id))!.name).toBe("Tokyo Long Weekend")
  })

  test("an oversized streamed PATCH with no length is refused with 413 too", async () => {
    const { app, store } = makeApp()
    const trip = await createTrip(app)
    const bytes = new TextEncoder().encode(oversized)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 64 * 1024) controller.enqueue(bytes.slice(at, at + 64 * 1024))
        controller.close()
      },
    })
    const res = await app.request(`/api/trips/${trip.id}`, { method: "PATCH", headers: AUTH, body: stream, duplex: "half" } as RequestInit)
    expect(res.status).toBe(413)
    expect((await store.get(trip.id))!.name).toBe("Tokyo Long Weekend")
  })

  test("the cap covers the other write routes", async () => {
    const { app } = makeApp()
    const body = JSON.stringify({ ...JSON.parse(newTripBody), padding: "y".repeat(2 * MB) })
    const res = await app.request("/api/trips", { method: "POST", headers: AUTH, body })
    expect(res.status).toBe(413)
  })
})

describe("Orbit planning rooms", () => {
  test("exposes aggregate matches, validates membership and leaves the itinerary untouched", async () => {
    const {app,store} = makeApp()
    const {id} = await createSharedTrip(app,store,[{userId:"user-2",role:"viewer"}])
    const stored = (await store.get(id))!
    const trip = {...stored,ideas:[{ id:"garden", title:"Garden", kind:"place" as const, status:"none" as const, createdBy:"user" as const }]}
    expect(await store.updateIfUnchanged(trip,stored.updatedAt)).toBe(true)
    const visit = (token:string,body:unknown) => app.request("/api/trips/"+id+"/room",{
      method:"POST",headers:{...AUTH,Authorization:"Bearer "+token},body:JSON.stringify(body),
    })
    expect((await visit("unknown",{})).status).toBe(401)
    expect((await visit("test-token",{picks:[1]})).status).toBe(400)
    expect(await (await visit("test-token",{picks:["garden","garden","missing"],focus:"garden"})).json())
      .toEqual({mine:["garden"],online:1,watching:["garden"],matches:[]})
    expect(await (await visit("other-token",{})).json()).toEqual({mine:[],online:2,watching:["garden"],matches:[]})
    expect(await (await visit("other-token",{picks:["garden"]})).json())
      .toEqual({mine:["garden"],online:2,watching:["garden"],matches:[{id:"garden",votes:2}]})
    expect(await store.get(id)).toEqual(trip)
    expect(await store.updateIfUnchanged({...trip,collaborators:[]},trip.updatedAt)).toBe(true)
    expect((await visit("other-token",{})).status).toBe(404)
    expect(await (await visit("test-token",{})).json()).toEqual({mine:["garden"],online:1,watching:[],matches:[]})
  })
})

test("travel style is private, bounded, and can be cleared across devices", async () => {
  const { app } = makeApp()
  const path = "/api/trips/me/travel-style"
  const mineHeaders = { ...AUTH, "X-Style-Owner": "user-1" }
  const set = (value: unknown) => app.request(path, { method:"PUT", headers:mineHeaders, body:JSON.stringify(value) })
  expect((await app.request(path)).status).toBe(401)
  expect((await app.request(path, {headers:{...mineHeaders,Authorization:"Bearer other-token"}})).status).toBe(403)
  for (const value of [["Art", "Art"], ["Late starts", "Early mornings"], ["instructions"], { userId:"user-2" }]) {
    expect((await set(value)).status).toBe(400)
  }
  expect((await set(["Art"])).status).toBe(200)
  const mine = await app.request(path, { headers: mineHeaders })
  expect(mine.headers.get("cache-control")).toContain("no-store")
  expect(await mine.json()).toEqual({choices:["Art"]})
  expect(await (await app.request(path, {headers:{Authorization:"Bearer other-token", "X-Style-Owner":"user-2"}})).json()).toEqual({choices:null})
  expect((await set([])).status).toBe(200)
  expect(await (await app.request(path, { headers: mineHeaders })).json()).toEqual({choices:[]})
})
