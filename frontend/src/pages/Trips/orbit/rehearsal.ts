import { dayStarts, dayEnd, zonedEpoch } from "../dayClock"
import { travelBetween } from "../live/liveTrip"
import { isLocated, splitDay, type LngLat } from "../map/geo"
import type { TripDay } from "../types"
import { solarAltitude } from "./sun"

export function schedule(day: TripDay) {
  const { planned } = splitDay(day)
  const starts = dayStarts(planned)
  return planned.flatMap((item, i) => {
    const t = starts[i]
    if (t == null || item.status === "skipped" || item.kind === "section") return []
    // A check-out or arrival in a different zone has no same-day finish
    // on this clock. Leave the duration open rather than guess.
    const r = item.reservation
    const end = (r?.endDate && r.endDate !== day.date) || r?.endTimezone ? null : dayEnd(t, item.endTime)
    return [{ item, t, end }]
  }).sort((a,b) => a.t - b.t)
}

export function moment(stops: ReturnType<typeof schedule>, minute: number) {
  const nextIndex = stops.findIndex(stop => stop.t > minute)
  const previous = stops[(nextIndex < 0 ? stops.length : nextIndex) - 1]
  const next = stops[nextIndex]
  const active = stops.filter(s => s.t === minute || (s.t < minute && s.end !== null && minute < s.end))
  const travel = previous && next && previous.item.kind === "place" && next.item.kind === "place"
    ? travelBetween(previous.item, next.item) : null
  // A hypothetical walker leaves as late as possible to make the next
  // scheduled start. Never interpolate unknown departures, transit or flights.
  let dot: LngLat | undefined
  if (previous && next && !active.length && previous.end !== null &&
    travel?.mode === "walk" && isLocated(previous.item) && isLocated(next.item)) {
    const leave = next.t - travel.minutes
    if (leave >= previous.end && minute >= leave) {
      const fraction = (minute - leave) / travel.minutes
      const a = previous.item.location, b = next.item.location
      const dx = ((b.lng - a.lng + 540) % 360) - 180
      dot = { lat: a.lat + fraction * (b.lat - a.lat), lng: ((a.lng + fraction * dx + 540) % 360) - 180 }
    }
  }
  return { previous, next, active, travel, dot }
}

// Preserve a single reference point for the whole plot so scrubbing through
// an airport transfer doesn't jump the sun between two different continents.
export function dayLight(date: string, zone: string, ref: LngLat, limit: number) {
  const samples: { minute: number; angle: number }[] = []
  for (let t = 0; t < limit + 15; t += 15) {
    const minute = Math.min(t, limit)
    samples.push({ minute, angle: solarAltitude(zonedEpoch(date, minute, zone), ref.lat, ref.lng) })
  }
  return samples
}
