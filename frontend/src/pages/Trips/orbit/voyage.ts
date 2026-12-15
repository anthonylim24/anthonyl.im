import type { Trip, TripDay, ItineraryItem } from "../types"
import type { UndoMark } from "../editorMachine"
import type { GetToken } from "../tripsApi"
import type { DayForecast } from "../forecast"
import { bookingForm } from "../bookings/kinds"
import { clockMinutes, dayStarts, validZone, dayEnd, zonedEpoch, wallClock } from "../dayClock"
import { arrival, isoOf, parseDate } from "../calendar/bookingTime"
import { addItem, dayFull, ideaToDay, moveItemToDay, saveForLater } from "../tripEdits"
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
  importBookings: (text?: string) => void
  instagram: () => void
  recap: () => void
  studio: () => void
}

export const fixed = (i: ItineraryItem) => i.intent === "fixed" || i.kind === "reservation" || !!i.reservation || i.status === "booked" || i.status === "completed" || i.kind === "section"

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
export function delayPlan(day: TripDay, id: string, delay: number, zone = day.timezone || "UTC", trip?: Pick<Trip, "days" | "timezone">) {
  const { planned } = splitDay(day)
  const at = planned.findIndex(i => i.id === id)
  if (at < 0 || !Number.isInteger(delay) || delay <= 0) return []
  const date = parseDate(day.date)
  if (!date) return []
  const instant = (minute: number) => zonedEpoch(day.date, minute, zone)
  const starts = dayStarts(planned)
  if (starts[at] == null) return []
  const rows: ItineraryItem[] = []
  let previous = -1
  const shiftsCleanly = (minute:number) => minute+delay < 1440 &&
    zonedEpoch(day.date, minute+delay, zone)-zonedEpoch(day.date, minute, zone) === delay*60_000 &&
    wallClock(zonedEpoch(day.date, minute+delay, zone),zone).minutes === minute+delay
  for (let i=at; i<planned.length; i++) {
    const item = planned[i]!
    if (fixed(item)) break
    const start = starts[i]
    if (start == null || item.status === "skipped") continue
    if (start < previous || !shiftsCleanly(start)) return []
    const end = dayEnd(start,item.endTime)
    if (end != null && !shiftsCleanly(end)) return []
    previous = end ?? start
    rows.push({ ...item, time: displayTime(start+delay), endTime: end === null ? undefined : displayTime(end+delay) })
  }
  const moved = new Map(rows.map(i => [i.id,i]))
  const shifted = rows.map(row => {
    const start = clockMinutes(row.time)!
    return { start: instant(start), previous: instant(start-delay), end: instant(clockMinutes(row.endTime) ?? start+1) }
  })
  // A rental or stay reserves two appointments, leaving the time between free.
  // Its return can be on this day even when the pickup is on an earlier day.
  const hits = (time: number) => shifted.some(row => row.previous <= time && time < row.end)
  for (const source of trip?.days ?? [day]) {
    for (const item of splitDay(source).planned) {
      const r = item.reservation
      if (!r || item.status === "skipped" || !r.endDate || !item.endTime) continue
      const form = bookingForm(r.type)
      if (form !== "stay" && form !== "car") continue
      const minutes = clockMinutes(item.endTime)
      const endZone = validZone(r.endTimezone) ?? validZone(source.timezone) ?? validZone(trip?.timezone) ?? zone
      if (minutes !== null && parseDate(r.endDate) && hits(zonedEpoch(r.endDate, minutes, endZone))) return []
    }
  }
  const after = dayStarts(planned.map(i=>moved.get(i.id) ?? i))
  for (const [index,item] of planned.entries()) {
    const t = starts[index]
    if (t == null) continue
    // A start crossing noon can silently turn a later 05:30 into next day.
    if (after[index] !== t + (moved.has(item.id) ? delay : 0)) return []
    if (moved.has(item.id) || item.status === "skipped") continue
    const start = instant(t)
    const form = bookingForm(item.reservation?.type)
    if (form === "stay" || form === "car") {
      if (hits(start)) return []
      const drop = dayEnd(t, item.endTime)
      if (!item.reservation?.endDate && drop !== null && hits(instant(drop))) return []
      continue
    }
    const landed = arrival(item, { zone, date, minutes: t })
    const end = landed?.zone
      ? zonedEpoch(isoOf(landed.date), landed.minutes, landed.zone)
      : instant(dayEnd(t,item.endTime) ?? t+1)
    if (shifted.some(row => (start < row.end && end > row.start)
      || (start >= row.previous && start <= row.start))) return []
  }
  return rows
}

// Recheck the endpoint in the latest trip before removing a wishlist item.
export function addDetour(doc: Trip, dayId: string, place: ItineraryItem, ideaId?: string, before?: string) {
  const target = doc.days.find(d => d.id === dayId)
  if (!target || dayFull(target)) return doc
  if (before && !splitDay(target).planned.some(i => i.id === before && i.status !== "skipped")) return doc
  return ideaId ? ideaToDay(doc,ideaId,dayId,before) : {...doc,days:addItem(doc.days,dayId,place,before)}
}

export function detours(ideas: ItineraryItem[], here: {lat:number;lng:number}, minutes: number, mood: string, next = here) {
  return ideas.filter(isLocated).flatMap(i => {
    if (i.kind !== "place" || fixed(i) || i.status === "skipped" || (mood && themeOf(i) !== mood)) return []
    const meters = distanceMeters(here,i.location) + distanceMeters(i.location,next)
    const walk = Math.ceil(meters * 1.35 / 70)
    const visit = minutes - walk - 15
    return visit >= 20 ? [{ item:i, walk, visit }] : []
  }).sort((a,b) => a.walk-b.walk)
}


// Preserve the time slot and each place’s own id, links, notes and price.
// Re-read both stops so a shared booking can never become a wishlist idea.
export function swapForRain(doc: Trip, dayId: string, stopId: string, ideaId: string) {
  const day = doc.days.find(d=>d.id===dayId)
  if (!day || stopId===ideaId) return doc
  const stop = splitDay(day).planned.find(i=>i.id===stopId)
  const idea = doc.ideas?.find(i=>i.id===ideaId)
  if (!stop || !idea || [stop,idea].some(i=>i.kind!=="place" || fixed(i) || i.status==="skipped")) return doc
  if (doc.days.some(d=>d.items.some(i=>i.id===ideaId))) return doc
  const without = {...doc,ideas:doc.ideas!.filter(i=>i.id!==ideaId)}
  const saved = saveForLater(without,dayId,stopId)
  if (saved===without) return doc
  const replacement:ItineraryItem = {...idea, time:stop.time, endTime:stop.endTime, fromWishlist:true}
  return {...doc,ideas:saved.ideas,days:doc.days.map(d=>d!==day ? d : {...d,items:d.items.map(i=>i===stop ? replacement : i)})}
}
