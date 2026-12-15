import { expect, test } from "bun:test"
import { PGlite } from "@electric-sql/pglite"
import { createSupabaseClient } from "../igPlaces/supabase"
import { visitRoom, type BallotInput } from "./ballots"
import { SupabaseTripStore } from "./store"
import type { Trip } from "./types"

test("Together retains votes between server instances and removes stale presence and departed voters", async () => {
  const db = new PGlite()
  const migration = await Bun.file(new URL("../../../supabase/migrations/20261214_trip_ballots.sql", import.meta.url)).text()
  const schema = await Bun.file(new URL("../../../supabase/schema.sql", import.meta.url)).text()
  expect(schema).toContain(migration.trim())
  const trip = {
    id: "t", ownerId: "host", collaborators: [{ userId: "guest", role: "viewer" }],
    ideas: [{ id: "park", kind: "place" }],
    days: [{ items: [{ id: "cafe", kind: "place" }, { id: "note", kind: "note" }] }],
  } as Trip
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.trips(id text primary key, owner_id text, doc jsonb);
      grant select, update on public.trips to service_role;
      ${migration}
      ${migration}
    `)
    await db.query("insert into public.trips values ('t','host',$1)", [JSON.stringify(trip)])
    expect((await db.query(`
      select has_function_privilege('anon','public.trip_room(text,text,text,text[],text,boolean)','execute') as anon,
        has_table_privilege('authenticated','public.trip_ballots','select') as direct
    `)).rows).toEqual([{ anon: false, direct: false }])
    // Exercise the service-role RPC and the actual PostgREST payload on each
    // visit, with no application state shared between requests.
    await db.exec("set role service_role")
    function visit(user: string, input: BallotInput = {}) {
      const sb = createSupabaseClient({
        url: "https://example.invalid", serviceKey: "test",
        fetch: (async (url, init) => {
          expect(String(url)).toEndWith("/rpc/trip_room")
          const p = JSON.parse(String(init?.body))
          const rows = await db.query("select * from public.trip_room($1,$2,$3,$4,$5,$6)", [
            p.p_trip, p.p_user, p.p_focus, p.p_picks, p.p_place, p.p_heart,
          ])
          return Response.json(rows.rows)
        }) as typeof fetch,
      })
      return visitRoom(new SupabaseTripStore(sb).visitRoom, trip, user, input)
    }
    const vote = { id: "park", heart: true }
    expect((await visit("host", { picks: ["cafe", "note", "missing"] }))?.mine).toEqual(["cafe"])
    expect((await visit("host", { vote }))?.mine).toEqual(["cafe", "park"])
    expect((await visit("host", { vote, focus: "park" }))?.mine).toEqual(["cafe", "park"])
    await db.exec("update public.trip_ballots set seen_at = now() - interval '30 days'")
    expect(await visit("guest", { vote })).toEqual({
      mine: ["park"], matches: [{ id: "park", votes: 2 }], watching: [], online: 1,
    })
    expect((await visit("host", { vote: { id: "cafe", heart: false } }))?.mine).toEqual(["park"])
    await db.exec(`update public.trips set doc = doc - 'collaborators'`)
    expect(await visit("guest")).toBeNull()
    expect(await visit("host")).toEqual({ mine: ["park"], matches: [], watching: [], online: 1 })
    await db.exec("reset role; delete from public.trips")
    expect((await db.query("select * from public.trip_ballots")).rows).toEqual([])
  } finally {
    await db.close()
  }
}, 20000)
