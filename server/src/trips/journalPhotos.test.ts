import { expect, test } from "bun:test"
import { PGlite } from "@electric-sql/pglite"
import { createTripsRouter } from "../routes/trips"
import { MemoryTripStore } from "./store"


const image = Buffer.from([255,216,255,192,0,11,8,1,0,2,0,1,1,17,0,255,218,0,8,1,1,0,0,63,0,23,255,217]).toString("base64")

test("only the authenticated owner of a journal photo can retrieve it, even on a shared trip", async () => {
  const store = new MemoryTripStore()
  const app = createTripsRouter({ store, verifyAuth:async auth => auth ?? null })
  const created = await app.request("/", {
    method:"POST", headers:{ Authorization:"owner", "Content-Type":"application/json" },
    body:JSON.stringify({ name:"Summer", destinations:["Seoul"], startDate:"2027-05-10",endDate:"2027-05-10", timezone:"Asia/Seoul" }),
  })
  const {trip:{id}} = await created.json() as {trip:{id:string}}
  const trip = (await store.get(id))!
  await store.updateIfUnchanged({...trip, collaborators:[{userId:"friend",role:"viewer"}]},trip.updatedAt)
  const read = (user: string, body?: object, owner = user, day = trip.days[0]!.id) =>
    app.request("/"+id+"/journal/"+day, {
      method: body ? "POST" : "GET",
      headers: {Authorization:user, "X-Journal-Owner":owner, "Content-Type":"application/json"},
      body: body && JSON.stringify(body),
    })
  expect((await read("stranger")).status).toBe(404)
  expect((await read("friend",undefined,"friend","missing")).status).toBe(404)
  expect((await read("friend",undefined,"owner")).status).toBe(403)
  expect((await read("friend",{jpeg:"invalid",expected:null})).status).toBe(400)
  const saved = await read("friend",{jpeg:image,expected:null})
  expect(saved.status).toBe(200)
  expect(saved.headers.get("cache-control")).toContain("no-store")
  const {photo} = await saved.json() as {photo:{revision:string; jpeg:string}}
  expect(photo.jpeg).toBe(image)
  expect(await (await read("owner")).json()).toEqual({available:true,photo:null})
  expect(await (await read("friend")).json()).toEqual({available:true,photo})
  expect((await read("friend",{jpeg:null,expected:null})).status).toBe(409)
  expect((await read("friend",{jpeg:null,expected:photo.revision})).status).toBe(200)
  expect(await (await read("friend")).json()).toEqual({available:true,photo:null})
  expect(JSON.stringify(await store.get(id))).not.toContain(image)
})

test("journal migration rejects stale writes and prunes photos as access, days or the trip disappear", async () => {
  const db = new PGlite()
  try {
    const migration = await Bun.file(new URL("../../../supabase/migrations/20261214_trip_journal_photos.sql",import.meta.url)).text()
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.trips(id text primary key, owner_id text not null, doc jsonb not null);
      insert into public.trips values ('t','owner','{"days":[{"id":"one"},{"id":"two"}],"collaborators":[{"userId":"guest"}]}');
      ${migration}
    `)
    const save = async (user: string, day: string, expected: string | null, jpeg: string | null = image) =>
      (await db.query<{ saved: string }>("select save_journal_photo('t',$1,$2,$3,$4) as saved",[user,day,expected,jpeg])).rows[0]!.saved
    const count = async () => (await db.query("select user_id from trip_journal_photos")).rows.length
    const first = await save("owner","one",null)
    expect(await save("owner","one",null)).toBe("conflict")
    expect(await save("owner","one",first)).not.toBe(first)
    expect(await save("owner","one",first,null)).toBe("conflict")
    expect(await save("nobody","one",null)).toBe("missing")
    expect(await save("owner","missing",null)).toBe("missing")
    await save("guest","one",null)
    await save("owner","two",null)
    expect(await count()).toBe(3)
    await db.exec("update trips set doc = doc - 'collaborators'")
    expect(await count()).toBe(2)
    await db.exec("update trips set doc = doc #- '{days,0}'")
    expect(await count()).toBe(1)
    await db.exec("delete from trips")
    expect(await count()).toBe(0)
    for (const role of ["anon","authenticated"]) {
      const privileges = await db.query(`select has_table_privilege('${role}','trip_journal_photos','select') as read,
        has_function_privilege('${role}','save_journal_photo(text,text,text,uuid,text)','execute') as write`)
      expect(privileges.rows).toEqual([{read:false,write:false}])
    }
  } finally {
    await db.close()
  }
}, 30000)
