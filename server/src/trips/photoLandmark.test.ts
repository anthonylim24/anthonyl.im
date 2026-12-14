import { expect, test } from "bun:test"
import { createTripsRouter } from "../routes/trips"
import { MemoryTripStore } from "./store"
import { createLandmarkModel, isPhotoPreview, landmarkSuggestion, MAX_LANDMARK_BYTES, type LandmarkModel } from "./photoLandmark"

// Minimal frame and scan markers, never sent to a real provider.
const jpeg = Uint8Array.of(255,216,255,192,0,11,8,1,0,2,0,1,1,17,0,255,218,0,8,1,1,0,0,63,0,23,255,217)
const match = { name:"경복궁", city:"서울" }

async function fixture(model: LandmarkModel | null) {
  const store = new MemoryTripStore()
  const owner = crypto.randomUUID()
  const app = createTripsRouter({store, verifyAuth:async h=>h ?? null, landmarkModel:model})
  const res = await app.request("/", {
    method:"POST", headers:{ Authorization:owner, "Content-Type":"application/json" },
    body:JSON.stringify({ name:"Synthetic", destinations:["Seoul"], startDate:"2027-05-10",endDate:"2027-05-10", timezone:"Asia/Seoul" }),
  })
  const {trip} = await res.json() as {trip:{id:string}}
  const post = (user = owner, bytes = jpeg) => app.request("/"+trip.id+"/photo-landmark", {
    method:"POST", headers:{...(user && {Authorization:user}), "Content-Type":"image/jpeg"}, body:bytes,
  })
  return { post, read:()=>store.get(trip.id) }
}

test("accepts only a bounded preview and a plain name/city suggestion", () => {
  expect(isPhotoPreview(jpeg)).toBe(true)
  const wide = jpeg.slice()
  wide[9]=4
  expect(isPhotoPreview(wide)).toBe(false)
  expect(isPhotoPreview(Uint8Array.of(255,216,255,225,0,4,5,6,...jpeg.slice(2)))).toBe(false)
  for (let i=0; i<jpeg.length; i++) expect(isPhotoPreview(jpeg.slice(0,i))).toBe(false)
  expect(landmarkSuggestion(JSON.stringify(match))).toEqual(match)
  for (const bad of ["", "[]", JSON.stringify({...match,url:"link"}),JSON.stringify({...match,city:""}),JSON.stringify({...match,name:"https://example.com/"})])
    expect(landmarkSuggestion(bad)).toBeNull()
})

test("checks access and payload before any lookup, returns a suggestion, never writes the trip", async () => {
  let calls=0
  const {post,read}=await fixture(async () => {
    calls++
    return JSON.stringify(match)
  })
  const before=await read()
  expect((await post("")).status).toBe(401)
  expect((await post("outsider")).status).toBe(404)
  expect((await post(undefined,Uint8Array.of(1,2,3))).status).toBe(400)
  expect((await post(undefined,new Uint8Array(MAX_LANDMARK_BYTES+1))).status).toBe(413)
  expect(calls).toBe(0)
  expect(await (await post()).json()).toEqual({suggestion:match})
  expect(calls).toBe(1)
  expect(await read()).toEqual(before)
})

test("unavailable model and provider failures are generic", async () => {
  for (const model of [null, async () => { throw new Error("sensitive") }]) {
    const {post}=await fixture(model)
    const response=await post()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain("sensitive")
  }
})

test("the landmark model sends only the resized image and reads visible parts", async () => {
  const model=createLandmarkModel("test", (async (_url: unknown, init?: RequestInit) => {
    const body=JSON.parse(String(init?.body))
    expect(body.contents[0].parts).toEqual([{inlineData:{mimeType:"image/jpeg",data:Buffer.from(jpeg).toString("base64")}}])
    expect(init?.redirect).toBe("error")
    return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{thought:true,text:"hidden"},{text:JSON.stringify(match)}]}}]})
  }) as typeof fetch)
  expect(await model(jpeg,new AbortController().signal)).toBe(JSON.stringify(match))
})
