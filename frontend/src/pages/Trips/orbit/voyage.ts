import type { Trip, TripDay, ItineraryItem } from "../types"
import type { UndoMark } from "../editorMachine"
import type { GetToken } from "../tripsApi"
import type { DayForecast } from "../forecast"
import { clockMinutes } from "../dayClock"
import { dayFull, ideaToDay, moveItemToDay } from "../tripEdits"
import { isLocated, distanceMeters, splitDay } from "../map/geo"
import { themeOf } from "../ideas/themes"

export interface JourneyTools {
  trip: Trip
  base: string
  editable: boolean
  online: boolean
  token: GetToken
  edit: (fn: (doc: Trip) => Trip, mark?: UndoMark) => void
  forecast: ReadonlyMap<string, DayForecast>
  share: () => void
  importBookings: () => void
  instagram: () => void
  recap: () => void
  studio: () => void
}

export const fixed = (i: ItineraryItem) => i.kind === "reservation" || !!i.reservation || i.status === "booked" || i.status === "completed" || i.kind === "section"

export function transfer(doc: Trip, id: string, dest: string) {
  const target = doc.days.find(d => d.id === dest)
  if (!target || dayFull(target)) return doc
  const from = doc.days.find(d => d.items.some(i => i.id === id))
  if (!from) return ideaToDay(doc,id,dest)
  if (from.id === dest || from.items.some(i => i.id === id && fixed(i))) return doc
  return { ...doc, days: moveItemToDay(doc.days,from.id,id,dest) }
}

export const displayTime = (t: number) => [Math.floor(t/60)%24,t%60].map(x => String(x).padStart(2,"0")).join(":")

// Move a contiguous block, never a reservation. Don't create a collision
// with the next appointment or silently roll a stop onto a different date.
export function delayPlan(day: TripDay, id: string, delay: number) {
  const { planned } = splitDay(day)
  const at = planned.findIndex(i => i.id === id)
  if (at < 0 || delay <= 0) return []
  const rows: ItineraryItem[] = []
  let previous = -1
  for (const item of planned.slice(at)) {
    const start = clockMinutes(item.time)
    if (start === null || item.status === "skipped") continue
    if (start < previous) return []
    if (fixed(item)) break
    const end = clockMinutes(item.endTime)
    if (end !== null && end < start) return []
    previous = end ?? start
    if (previous + delay >= 1440) return []
    rows.push({ ...item, time: displayTime(start+delay), endTime: end === null ? undefined : displayTime(end+delay) })
  }
  const moved = new Set(rows.map(i => i.id))
  for (const item of planned) {
    const t = clockMinutes(item.time)
    if (t === null || moved.has(item.id) || item.status === "skipped") continue
    const end = clockMinutes(item.endTime) ?? t+1
    if (end < t || rows.some(row => {
      const start = clockMinutes(row.time)!
      return t < (clockMinutes(row.endTime) ?? start+1) && end > start
        || (t >= start-delay && t <= start)
    })) return []
  }
  return rows
}

export function detours(ideas: ItineraryItem[], here: {lat:number;lng:number}, minutes: number, mood: string, next = here) {
  return ideas.filter(isLocated).flatMap(i => {
    if (i.status === "skipped" || (mood && themeOf(i) !== mood)) return []
    const meters = distanceMeters(here,i.location) + distanceMeters(i.location,next)
    const walk = Math.ceil(meters * 1.35 / 70)
    const visit = minutes - walk - 15
    return visit >= 20 ? [{ item:i, walk, visit }] : []
  }).sort((a,b) => a.walk-b.walk)
}
