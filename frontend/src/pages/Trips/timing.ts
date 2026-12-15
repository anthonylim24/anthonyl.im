import { clockMinutes, zonedEpoch } from "./dayClock"
import { clockText, travelBetween } from "./live/liveTrip"
import { isLocated } from "./map/geo"
import { schedule } from "./orbit/rehearsal"
import { solarAltitude } from "./orbit/sun"
import { clockLabel, isJourney, stopTitle } from "./timeline/timeline"
import { updateItem } from "./tripEdits"
import type { ItineraryItem, StopIntent, TripDay } from "./types"

export const DEFAULT_CUSHION = 10
export const intentLabel: Record<StopIntent, string> = {
  sunset: "Catch sunset",
  early: "Get there before the crowds",
  lunch: "Have a slow lunch",
  fixed: "Fixed booking",
}

// When the forecast is unavailable, find the descending horizon crossing
// on this local calendar day. Polar days may have no sunset.
function sunsetAt(date: string, zone: string, location: { lat: number; lng: number }) {
  const daylight = (t: number) => solarAltitude(zonedEpoch(date, t, zone), location.lat, location.lng) > -0.833
  for (let hour = 60; hour <= 1440; hour += 60) {
    if (!daylight(hour - 60) || daylight(hour)) continue
    let low = hour - 60, high = hour
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if (daylight(mid)) low = mid
      else high = mid
    }
    return high < 1440 ? high : null
  }
  return null
}

export function sunsetPlan(day: TripDay, item: ItineraryItem, zone: string, forecast: string | undefined,
  now: number | null) {
  if (item.intent !== "sunset" || !isLocated(item) || item.status === "completed") return null
  const stops = schedule(day)
  const index = stops.findIndex(stop => stop.item.id === item.id)
  const previous = stops[index - 1], visit = stops[index], next = stops[index + 1]
  if (!previous || !visit || visit.t >= 1440 || isJourney(previous.item)) return null
  const travel = travelBetween(previous.item, item)
  const solar = clockMinutes(forecast)
  const sunset = solar ?? sunsetAt(day.date, zone, item.location)
  if (!travel || sunset === null) return null

  const cushion = item.cushionMinutes ?? DEFAULT_CUSHION
  const budget = travel.minutes + cushion
  const miss = visit.t >= sunset
  // Keep a viable arrival once chosen. For a miss, aim for at least
  // twenty minutes of daylight on a five-minute planning grid.
  const target = miss ? Math.floor((sunset - 20) / 5) * 5 : visit.t
  const departure = Math.max(target - budget, now ?? 0, previous.end ?? previous.t)
  const onward = next && travelBetween(item, next.item)
  const locked = item.status === "booked" || item.kind === "reservation" || !!item.reservation
  const preview = (extra: number) => {
    const leave = departure + extra
    const arrive = leave + budget
    const margin = sunset - arrive
    const end = visit.end === null ? null : visit.end + arrive - visit.t
    const finish = Math.max(end ?? sunset, sunset) + (onward?.minutes ?? 0)
    const clashes = next && finish > next.t
    const ripple = next ? stopTitle(next.item) + (clashes ? " conflicts at " : " stays at ") + clockLabel(next.t) : ""
    const issue = margin <= 0 ? "Too late for sunset." : locked ? "Booking time is fixed." :
      end !== null && end < sunset ? "Visit would end before sunset." :
      clashes ? "Review the next stop first." : ""
    const canMove = !issue && arrive !== visit.t
    function apply(days: TripDay[]) {
      if (!canMove) return days
      return updateItem(days, day.id, item.id, {
        time: clockText(arrive),
        ...(end !== null && { endTime: clockText(end) }),
      })
    }
    return { leave, arrive, margin, ripple, issue, canMove, apply }
  }
  return { travel, cushion, sunset, estimated: solar === null, miss, preview, ...preview(0) }
}
