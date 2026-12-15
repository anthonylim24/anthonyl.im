import { test, expect } from "bun:test"
import { createFlightLookup, selectFlight } from "./aviationstack"
import { flightNumber, inLiveWindow } from "./contract"
import { MemoryTripStore } from "../store"
import { createTripsRouter } from "../../routes/trips"

const today = new Date().toISOString().slice(0,10)
const query = {number:"UA123",date:today}
const row = {flight_date:today,flight:{iata:"UA123",icao:"UAL123"},flight_status:"active",
  departure:{iata:"SFO",timezone:"America/Los_Angeles",gate:"G1"},arrival:{iata:"LHR"},
  live:{latitude:34.2,longitude:-120,updated:new Date().toISOString()}}
test("matches a dated flight leg, refuses ambiguity and ignores invalid positions",()=>{
  expect(flightNumber("ua 0123")).toBe("UA123")
  expect(flightNumber("9W-21")).toBe("9W21")
  expect(flightNumber("123456")).toBeNull()
  expect(flightNumber("UA 123 PNR")).toBeNull()
  expect(inLiveWindow("2002-01-01")).toBe(false)
  const choices=[row,{...row,departure:{iata:"LAX"}},{...row,flight_date:"2002-01-01"}]
  expect(selectFlight(choices,query,Date.now())).toEqual({reason:"ambiguous"})
  expect(selectFlight(choices,{...query,from:"sfo"},Date.now())).toMatchObject({flight:{status:"active",position:{lat:34.2}}})
  expect(selectFlight(choices,{...query,number:"BA123"},Date.now())).toEqual({reason:"missing"})
  const bad = selectFlight([{...row,live:{...row.live,latitude:980}}],query,Date.now())
  expect("flight" in bad && bad.flight.position).toBeUndefined()
})
test("shares in-flight lookups across dates, filters each response and never sends private fields",async()=>{
  const calls:string[]=[]
  const lookup = createFlightLookup("fixture", (async (url:URL)=>{
    calls.push(url.href)
    return Response.json({data:[row]})
  }) as unknown as typeof fetch)
  const [a,b]=await Promise.all([lookup({...query,from:"My address"}),lookup({...query,date:"2002-01-01"})])
  expect(a).toMatchObject({flight:{status:"active"}})
  expect(b).toEqual({reason:"missing"})
  await lookup(query)
  expect(calls).toEqual(["https://api.aviationstack.com/v1/flights?access_key=fixture&flight_iata=UA123"])
})
test("suppresses additional provider calls when quota runs out",async()=>{
  let calls=0
  const lookup=createFlightLookup("fixture", (async ()=>{ calls++;return new Response("private",{status:429}) }) as typeof fetch)
  expect(await lookup(query)).toEqual({reason:"quota"})
  expect(await lookup({...query,number:"BA23"})).toEqual({reason:"quota"})
  expect(calls).toBe(1)
})
test.each([true,false])("checks membership and saved departure date (overnight %s)",async overnight=>{
  const date = overnight ? new Date(Date.parse(today)-86_400_000).toISOString().slice(0,10) : today
  const store = new MemoryTripStore()
  await store.create({
    id:"trip-demo",ownerId:"traveller",name:"Trip",startDate:date,endDate:date,timezone:"UTC",collaborators:[],status:"active",tags:[],
    days:[{id:"d",date,items:[
      {id:"dinner",time:"23:00",kind:overnight ? "place" : "section",title:"Dinner",status:"none",createdBy:"user"},
      {id:"i",time:"01:00",kind:"reservation",title:"Personal",status:"booked",createdBy:"user",
      reservation:{type:"flight",number:"UA 123",status:"confirmed",confirmation:"Secret"}}]}],
    destinations:["London"],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),
  })
  let calls=0
  const app=createTripsRouter({store,verifyAuth:async token=>token??null,flightLookup:async data=>{
    calls++
    return selectFlight([row],data,Date.now())
  }})
  const post=(user:string,number:string,departure=today)=>app.request("/trip-demo/flight-status",{method:"POST",headers:{authorization:user},
    body:JSON.stringify({itemId:"i",dayId:"d",date:departure,number})})
  expect((await post("stranger","UA123")).status).toBe(404)
  expect((await post("traveller","BA123")).status).toBe(409)
  if(overnight) expect((await post("traveller","UA123",date)).status).toBe(409)
  expect(calls).toBe(0)
  const res=await post("traveller","UA123")
  expect(calls).toBe(1)
  expect(res.headers.get("cache-control")).toContain("no-store")
  expect(await res.text()).not.toContain("Secret")
})
