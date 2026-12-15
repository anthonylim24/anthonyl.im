import { describe, it, expect } from "vitest"
import { clusters, movePlaces, photoPoint } from "../orbit/dreamPlaces"
import { LIMITS } from "../limits"
import { makeItem, makeTrip } from "./tripFixtures"

// JPEG APP1 with a single EXIF IFD pointing to GPS coordinates.
function photo(little: boolean) {
  const data = new ArrayBuffer(144)
  const jpg = new DataView(data)
  jpg.setUint32(0, 0xffd8ffe1)
  jpg.setUint16(4, 140)
  jpg.setUint32(6, 0x45786966)
  const view = new DataView(data, 12)
  const short = (offset: number, n: number) => view.setUint16(offset, n, little)
  const long = (offset: number, n: number) => view.setUint32(offset, n, little)
  function field(at: number, key: number, type: number, count: number, value: number) {
    short(at, key)
    short(at+2, type)
    long(at+4, count)
    if (type === 2) view.setUint8(at+8, value)
    else long(at+8, value)
  }
  short(0, little ? 0x4949 : 0x4d4d)
  short(2, 42)
  long(4, 8)
  short(8, 1)
  field(10, 0x8825, 4, 1, 26)
  short(26, 4)
  field(28, 1, 2, 2, 78)
  field(40, 2, 5, 3, 80)
  field(52, 3, 2, 2, 87)
  field(64, 4, 5, 3, 104)
  ;[38, 42, 0, 9, 9, 0].forEach((n, i) => {
    long(80 + i * 8, n)
    long(84 + i * 8, 1)
  })
  return data
}

describe("local photo locations", () => {
  it.each([true, false])("reads hemisphere and rational minutes, little endian %s", little => {
    expect(photoPoint(photo(little))).toEqual({lat:38.7,lng:-9.15})
  })
  it("ignores damaged headers, zero denominators, fake refs and out-of-range values", () => {
    for (let end = 0; end < 144; end++) expect(photoPoint(photo(true).slice(0,end))).toBeNull()
    for (const [at, bad] of [[84,0],[36,1],[80,91],[48,65535]] as const) {
      const data = photo(true)
      new DataView(data,12).setUint32(at,bad,true)
      expect(photoPoint(data)).toBeNull()
    }
  })
})

describe("Orbit canvas", () => {
  const ideas = [0, .007, .014].map((lat,i) => makeItem({
    id:"p"+i,location:{lat,lng:5,name:"Test "+i,source:"user"},
  }))
  it("keeps places within the selected radius of the anchor, skipping bookings", () => {
    expect(clusters([...ideas,makeItem({status:"booked",location:ideas[0]!.location})], 1000)
      .map(g=>g.items.map(i=>i.id))).toEqual([["p0","p1"]])
    expect(clusters(ideas,2000)[0]?.items).toHaveLength(3)
  })
  it("moves groups in a single edit and supports moving a stop back to the wishlist", () => {
    const doc = makeTrip({ideas})
    const next = movePlaces(doc,["p0","p1"],"","day-1")
    expect(next.days[0]!.items.map(i=>i.id)).toEqual(["p0","p1"])
    expect(next.ideas).toHaveLength(1)
    expect(doc.ideas).toHaveLength(3)
    expect(movePlaces(next,["p1"],"day-1","").ideas).toHaveLength(2)
    expect(movePlaces(next,["p1"],"day-1","day-2").days[1]!.items[0]?.id).toBe("p1")
  })
  it("never partially moves a stale selection or overflows a nearly full day", () => {
    const doc = makeTrip({ideas})
    expect(movePlaces(doc,["p0","missing"],"","day-1")).toBe(doc)
    doc.days[0]!.items = Array.from({length:LIMITS.itemsPerDay-1},(_,i)=>makeItem({id:"s"+i}))
    expect(movePlaces(doc,["p0","p1"],"","day-1")).toBe(doc)
    doc.days[0]!.items[0]!.status="booked"
    expect(movePlaces(doc,["s0"],"day-1","day-2")).toBe(doc)
  })
})
