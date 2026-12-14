import { distanceMeters, isLocated, type LngLat } from "../map/geo"
import { dayFull, ideaToDay, ideasFull, saveForLater } from "../tripEdits"
import { LIMITS } from "../limits"
import type { ItineraryItem, Trip } from "../types"
import { fixed, transfer } from "./voyage"

/** Read only EXIF GPS tags in a JPEG header. Never expose the file to place search. */
export function photoPoint(header: ArrayBuffer): LngLat | null {
  try {
    const bytes = new DataView(header)
    if (bytes.getUint16(0) !== 0xffd8) return null
    for (let i = 2; i < bytes.byteLength;) {
      const marker = bytes.getUint16(i)
      if (marker === 0xffda || marker === 0xffd9 || marker < 0xff00) break
      const size = bytes.getUint16(i + 2)
      if (size < 2) break
      if (marker === 0xffe1 && size >= 16 && bytes.getUint32(i + 4) === 0x45786966 && bytes.getUint16(i + 8) === 0) {
        // EXIF offsets are relative to this TIFF segment, never the entire file.
        const tiff = new DataView(header, i + 10, size - 8)
        const little = tiff.getUint16(0) === 0x4949
        const u16 = (p: number) => tiff.getUint16(p, little)
        const u32 = (p: number) => tiff.getUint32(p, little)
        if ((!little && u16(0) !== 0x4d4d) || u16(2) !== 42) return null
        function tag(dir: number, key: number, type: number, count: number) {
          const n = u16(dir)
          for (let j = 0; j < n; j++) {
            const p = dir + 2 + j * 12
            if (u16(p) === key && u16(p+2) === type && u32(p+4) === count) return p+8
          }
          return null
        }
        const gps = tag(u32(4), 0x8825, 4, 1)
        if (gps == null) return null
        const dir = u32(gps)
        function coordinate(key: number, signs: string, max: number) {
          const ref = tag(dir, key, 2, 2)
          const value = tag(dir, key+1, 5, 3)
          if (ref == null || value == null) return null
          const sign = signs.indexOf(String.fromCharCode(tiff.getUint8(ref)))
          if (sign === -1) return null
          const dms = u32(value)
          const numberAt = (p: number) => u32(p)/u32(p+4)
          const minutes = numberAt(dms+8), seconds = numberAt(dms+16)
          const degrees = numberAt(dms) + minutes/60 + seconds/3600
          if (minutes >= 60 || seconds >= 60 || !Number.isFinite(degrees) || degrees > max) return null
          return sign ? -degrees : degrees
        }
        const lat = coordinate(1, "NS", 90), lng = coordinate(3, "EW", 180)
        return lat === null || lng === null || (!lat && !lng) ? null : { lat, lng }
      }
      i += size + 2
    }
  } catch {
    // Truncated headers and invalid offsets leave the manual search available.
  }
  return null
}

export const movable = (item: ItineraryItem) => item.kind === "place" && !fixed(item)

/** Keep a cluster within a radius of its first pin, avoiding chains across a city. */
export function clusters(ideas: ItineraryItem[], radius: number) {
  const groups: { anchor: LngLat; items: ItineraryItem[] }[] = []
  for (const item of ideas) {
    if (!movable(item) || !isLocated(item)) continue
    const group = groups.find(g => distanceMeters(item.location, g.anchor) <= radius)
    if (group) group.items.push(item)
    else groups.push({ anchor:item.location, items:[item] })
  }
  return groups.filter(group => group.items.length > 1)
}

export function movePlaces(trip: Trip, ids: string[], from: string, to: string): Trip {
  if (!ids.length || from === to || new Set(ids).size !== ids.length) return trip
  const source = from ? trip.days.find(day => day.id === from)?.items : trip.ideas
  if (!source || !ids.every(id => source.some(item => item.id === id && movable(item)))) return trip
  if (!to) return ids.length === 1 && !ideasFull(trip) ? saveForLater(trip, from, ids[0]!) : trip
  const target = trip.days.find(day => day.id === to)
  if (!target || dayFull(target) || target.items.length + ids.length > LIMITS.itemsPerDay) return trip
  if (from) return ids.length === 1 ? transfer(trip, ids[0]!, to) : trip
  return ids.reduce((doc, id) => ideaToDay(doc, id, to), trip)
}
