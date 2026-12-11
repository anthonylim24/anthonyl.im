import { describe, expect, test } from "bun:test"
import { Hono } from "hono"
import { createSupabaseClient } from "../igPlaces/supabase"
import { createTripsRouter } from "../routes/trips"
import { MemoryTripStore, SupabaseTripStore } from "./store"
import type { Trip } from "./types"

function trip(id: string, extra: Partial<Trip> = {}): Trip {
  return {
    id,
    ownerId: "u",
    name: id,
    destinations: ["Tokyo"],
    startDate: "2026-07-10",
    endDate: "2026-07-10",
    timezone: "Asia/Tokyo",
    status: "draft",
    tags: [],
    collaborators: [],
    days: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  }
}

describe("SupabaseTripStore lookups", () => {
  function storeRecording() {
    const urls: string[] = []
    const fetch = (async (url: string) => {
      urls.push(decodeURIComponent(String(url)))
      return Response.json([{ doc: trip("t1", { slug: "tokyo-2026" }) }])
    }) as unknown as typeof globalThis.fetch
    const store = new SupabaseTripStore(createSupabaseClient({ url: "https://h.supabase.co", serviceKey: "k", fetch }))
    return { store, urls }
  }

  test("getBySlug filters on the document's slug instead of listing every trip", async () => {
    const { store, urls } = storeRecording()
    expect((await store.getBySlug("tokyo-2026"))?.id).toBe("t1")
    expect(urls).toEqual(["https://h.supabase.co/rest/v1/trips?doc->>slug=eq.tokyo-2026&select=doc&limit=1"])
  })

  test("slugsNumberedFrom asks for the slugs alone, by prefix, and keeps only base and base-<n>", async () => {
    const urls: string[] = []
    const fetch = (async (url: string) => {
      urls.push(decodeURIComponent(String(url)))
      return Response.json([{ slug: "tokyo-2026" }, { slug: "tokyo-2026-2" }, { slug: "tokyo-2026-food" }, { slug: "tokyo-2026-2b" }])
    }) as unknown as typeof globalThis.fetch
    const store = new SupabaseTripStore(createSupabaseClient({ url: "https://h.supabase.co", serviceKey: "k", fetch }))
    expect(await store.slugsNumberedFrom("tokyo-2026")).toEqual(["tokyo-2026", "tokyo-2026-2"])
    expect(urls).toEqual(["https://h.supabase.co/rest/v1/trips?doc->>slug=like.tokyo-2026*&select=slug:doc->>slug"])
    // Nothing that is not a slug reaches the filter.
    expect(await store.slugsNumberedFrom("a*b,c")).toEqual([])
    expect(urls).toHaveLength(1)
  })

  test("findByInviteToken asks for the trip whose invites contain the token", async () => {
    const { store, urls } = storeRecording()
    await store.findByInviteToken("tok_123-abc")
    expect(urls).toEqual([
      'https://h.supabase.co/rest/v1/trips?doc->invites=cs.[{"token":"tok_123-abc"}]&select=doc&limit=1',
    ])
  })
})

type Row = { id: string; owner_id: string; updated_at: string; doc: Trip }

/**
 * A PostgREST stand-in for the `trips` table that refuses what it does not
 * understand (an unknown filter, operator or column answers 400, as
 * PostgREST does for a bad column), so a test cannot pass because the fake
 * ignored a filter. Honours `select` and `Prefer: return=representation`,
 * and counts the bytes each answer carries.
 */
function fakePostgrest(rows: Row[]) {
  const answers: Array<{ method: string; query: string; bytes: number }> = []
  const COLUMNS = new Set(["id", "owner_id", "updated_at", "doc"])
  const reject = (message: string) => new Response(JSON.stringify({ message }), { status: 400 })
  const matches = (row: Row, key: string, value: string): boolean | string => {
    if (key === "or") {
      const quoted = '"(?:[^"\\\\]|\\\\.)*"'
      const pair = new RegExp(`^\\(([^.,]+)\\.(eq|cs)\\.(${quoted}),([^.,]+)\\.(eq|cs)\\.(${quoted})\\)$`).exec(value)
      if (!pair) return `unsupported or=${value}`
      const [, first, firstOp, firstValue, second, secondOp, secondValue] = pair
      const a = matches(row, first!, `${firstOp}.${JSON.parse(firstValue!)}`)
      const b = matches(row, second!, `${secondOp}.${JSON.parse(secondValue!)}`)
      return typeof a === "string" ? a : typeof b === "string" ? b : a || b
    }
    const [op, ...rest] = value.split(".")
    const arg = rest.join(".")
    if (COLUMNS.has(key) && op === "eq") return String(row[key as keyof Row]) === arg
    if (key === "doc->>slug" && op === "eq") return row.doc.slug === arg
    if ((key === "doc->invites" || key === "doc->collaborators") && op === "cs") {
      const wanted = JSON.parse(arg) as Array<Record<string, unknown>>
      const held = (key === "doc->invites" ? row.doc.invites : row.doc.collaborators) ?? []
      return wanted.every((w) => held.some((h) => Object.entries(w).every(([k, v]) => (h as unknown as Record<string, unknown>)[k] === v)))
    }
    return `unsupported filter ${key}=${value}`
  }
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? "GET"
    if (url.pathname !== "/rest/v1/trips") return reject(`unknown table ${url.pathname}`)
    let select: string[] | null = null
    let limit = Infinity
    let picked = [...rows]
    for (const [key, value] of url.searchParams) {
      if (key === "select") {
        select = value.split(",")
        if (select.some((col) => !COLUMNS.has(col))) return reject(`unknown column in select=${value}`)
      } else if (key === "limit") limit = Number(value)
      else {
        const results = picked.map((row) => matches(row, key, value))
        const refusal = results.find((r) => typeof r === "string")
        if (typeof refusal === "string") return reject(refusal)
        picked = picked.filter((_, i) => results[i] === true)
      }
    }
    picked = picked.slice(0, limit)
    const project = (row: Row) => (select ? Object.fromEntries(select.map((col) => [col, row[col as keyof Row]])) : row)
    let body = ""
    if (method === "GET") body = JSON.stringify(picked.map(project))
    else if (method === "PATCH") {
      const patch = JSON.parse(String(init.body)) as Partial<Row>
      for (const row of picked) Object.assign(row, patch)
      const prefer = new Headers(init.headers).get("Prefer") ?? ""
      if (prefer.includes("return=representation")) body = JSON.stringify(picked.map(project))
    } else return reject(`unsupported method ${method}`)
    answers.push({ method, query: decodeURIComponent(url.search), bytes: body.length })
    return new Response(body, { status: 200 })
  }) as unknown as typeof globalThis.fetch
  return { store: new SupabaseTripStore(createSupabaseClient({ url: "https://h.supabase.co", serviceKey: "k", fetch })), answers }
}

const rowOf = (t: Trip): Row => ({ id: t.id, owner_id: t.ownerId, updated_at: t.updatedAt, doc: t })

describe("Trips permalink reads", () => {
  const bySlug = trip("shared", { slug: "tokyo-2026", collaborators: [{ userId: "user_a", role: "viewer" }] })
  const byId = trip("tokyo-2026", { ownerId: "user_b" })

  function mount(trips: Trip[], userId: string) {
    const { store, answers } = fakePostgrest(trips.map(rowOf))
    const app = new Hono()
    app.route("/api/trips", createTripsRouter({ store, verifyAuth: async () => userId }))
    return { app, answers }
  }

  test("a permalink resolves in one database request and returns the caller's access", async () => {
    const { app, answers } = mount([bySlug], "user_a")
    const res = await app.request("/api/trips/tokyo-2026")
    expect(res.status).toBe(200)
    expect(answers).toHaveLength(1)
    expect(await res.json()).toEqual({ trip: bySlug, access: "view" })
  })

  test("an exact ID wins even if the matching slug comes first or is the only visible trip", async () => {
    const owner = mount([bySlug, byId], "user_b")
    const res = await owner.app.request("/api/trips/tokyo-2026")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ trip: byId, access: "owner" })
    expect(owner.answers).toHaveLength(1)

    const viewer = mount([bySlug, byId], "user_a")
    const denied = await viewer.app.request("/api/trips/tokyo-2026")
    expect(denied.status).toBe(404)
    expect(await denied.json()).toEqual({ error: "trip not found" })
    expect(viewer.answers).toHaveLength(1)
  })
})

describe("SupabaseTripStore compare-and-set", () => {
  const big = trip("t1", { description: "가".repeat(200_000) })

  test("a save downloads the row's id, not the document it just sent", async () => {
    const rows = [rowOf(big)]
    const { store, answers } = fakePostgrest(rows)
    const next = { ...big, name: "Renamed", updatedAt: "2026-01-02T00:00:00.000Z" }
    expect(await store.updateIfUnchanged(next, big.updatedAt)).toBe(true)
    expect(rows[0]!.doc.name).toBe("Renamed")
    expect(answers).toHaveLength(1)
    expect(answers[0]!.bytes).toBeLessThan(100)
  })

  test("a save based on another version writes nothing and says so", async () => {
    const rows = [rowOf(big)]
    const { store } = fakePostgrest(rows)
    const next = { ...big, name: "Stale", updatedAt: "2026-01-02T00:00:00.000Z" }
    expect(await store.updateIfUnchanged(next, "2025-12-31T00:00:00.000Z")).toBe(false)
    expect(rows[0]!.doc.name).toBe("t1")
  })
})

describe("listVisible", () => {
  const trips = [
    trip("mine", { ownerId: "user_a" }),
    trip("shared", { ownerId: "user_b", collaborators: [{ userId: "user_a", role: "viewer" }] }),
    trip("theirs", { ownerId: "user_b", collaborators: [{ userId: "user_c", role: "editor" }], description: "x".repeat(100_000) }),
    trip("odd", { ownerId: "user_a", collaborators: [{ userId: "user_a", role: "editor" }] }),
  ]
  const ids = (list: Trip[]) => list.map((t) => t.id).sort()

  test("Supabase asks for the trips the user owns or is on, and never downloads the rest", async () => {
    const { store, answers } = fakePostgrest(trips.map(rowOf))
    expect((await store.listVisible("user_a")).map((t) => t.id)).toEqual(["mine", "odd", "shared"])
    expect(answers).toHaveLength(1)
    expect(answers.reduce((sum, a) => sum + a.bytes, 0)).toBeLessThan(10_000)
  })

  test("the memory store answers the same", async () => {
    const store = new MemoryTripStore()
    for (const t of trips) await store.create(t)
    expect(ids(await store.listVisible("user_a"))).toEqual(["mine", "odd", "shared"])
    expect(ids(await store.listVisible("user_c"))).toEqual(["theirs"])
    expect(await store.listVisible("user_z")).toEqual([])
  })

  test("an id that is not a user id's shape reads nothing", async () => {
    const { store, answers } = fakePostgrest(trips.map(rowOf))
    const memory = new MemoryTripStore()
    for (const t of trips) await memory.create(t)
    for (const id of ["", "user_a,owner_id.neq.x", 'user_a"}]', "x".repeat(129)]) {
      expect(await store.listVisible(id)).toEqual([])
      expect(await memory.listVisible(id)).toEqual([])
    }
    expect(answers).toEqual([])
  })
})

describe("MemoryTripStore lookups", () => {
  test("finds by slug and by invite token, or null", async () => {
    const store = new MemoryTripStore()
    await store.create(trip("t1", { slug: "tokyo-2026", invites: [{ token: "tok", role: "viewer", createdAt: "x" }] }))
    expect((await store.getBySlug("tokyo-2026"))?.id).toBe("t1")
    expect(await store.getBySlug("nope")).toBeNull()
    expect((await store.findByInviteToken("tok"))?.id).toBe("t1")
    expect(await store.findByInviteToken("other")).toBeNull()
  })

  test("lists the numbered slugs from a base", async () => {
    const store = new MemoryTripStore()
    for (const [id, slug] of [["t1", "tokyo-2026"], ["t2", "tokyo-2026-3"], ["t3", "tokyo-2026-food"], ["t4", "kyoto-2026"]]) {
      await store.create(trip(id, { slug }))
    }
    expect((await store.slugsNumberedFrom("tokyo-2026")).sort()).toEqual(["tokyo-2026", "tokyo-2026-3"])
  })
})
