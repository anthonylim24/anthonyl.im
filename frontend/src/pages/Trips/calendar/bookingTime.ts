import type { ItineraryItem } from "../types"
import { clockMinutes, validZone, wallClock, zonedEpoch } from "../dayClock"

export function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0")
}

/** "2026-07-10" → [2026, 7, 10], or null. */
export function parseDate(date: string | undefined): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "")
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  return [y, mo, d]
}

export function addDays([y, m, d]: [number, number, number], days: number): [number, number, number] {
  const next = new Date(Date.UTC(y, m - 1, d + days))
  return [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()]
}

export const isoOf = ([y, m, d]: [number, number, number]) => `${y}-${pad(m)}-${pad(d)}`

/** A local time in a zone (null: floating) on a date. */
export interface Stamp {
  zone: string | null
  date: [number, number, number]
  minutes: number
}

/**
 * The arrival of a booking that ends somewhere else or on another day: its
 * `endTime` in `endTimezone` (else the day's zone), on `endDate` when given,
 * else the first such time after it leaves. Null when it has none, or it
 * would land before it leaves.
 */
export function arrival(item: ItineraryItem, depart: Stamp & { zone: string }): Stamp | null {
  const booking = item.reservation
  if (!booking || (!booking.endTimezone && !booking.endDate)) return null
  const minutes = clockMinutes(item.endTime)
  if (minutes === null) return null
  const zone = validZone(booking.endTimezone) ?? depart.zone
  const leaves = zonedEpoch(isoOf(depart.date), depart.minutes, depart.zone)
  const given = parseDate(booking.endDate)
  let date = given ?? (parseDate(wallClock(leaves, zone).date) as [number, number, number])
  if (!given && zonedEpoch(isoOf(date), minutes, zone) <= leaves) date = addDays(date, 1)
  return zonedEpoch(isoOf(date), minutes, zone) > leaves ? { zone, date, minutes } : null
}
