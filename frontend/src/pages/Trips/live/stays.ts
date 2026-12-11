import { lodgingForNight } from "../lodging"
import type { ItineraryItem, Trip, TripDay } from "../types"

/**
 * Where the traveller sleeps around a day of the trip (`dayIndex` in
 * `trip.days`): "last" night, the bed they woke up in, or "tonight". A stay
 * with a check-out date covers each night up to it; one without lasts until
 * the next stay (`lodging.ts` `nightsByDay`).
 */
export function stayFor(trip: Pick<Trip, "days">, dayIndex: number, night: "last" | "tonight"): { day: TripDay; item: ItineraryItem } | null {
  const day = trip.days[night === "tonight" ? dayIndex : dayIndex - 1]
  if (!day) return null
  const stay = lodgingForNight(trip, day.id)
  if (!stay) return null
  const bookingDay = trip.days.find((d) => d.id === stay.dayId)
  const item = bookingDay?.items.find((item) => item.id === stay.itemId)
  return bookingDay && item && item.status !== "skipped" ? { day: bookingDay, item } : null
}
