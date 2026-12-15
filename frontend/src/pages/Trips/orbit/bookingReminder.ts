import { departureDate } from "../../../../../server/src/trips/flights/contract"
import { dayStarts } from "../dayClock"
import type { ItineraryItem, Trip, TripDay } from "../types"

export function bookingDates(day: TripDay) {
  return dayStarts(day.items.map(item => item.kind === "section" ? {} : item))
    .map(start => departureDate(day.date, start))
}

// Whitelist calendar fields. Even a manually entered title may contain a
// confirmation code, so a public calendar only gets the generic title.
export function bookingReminder(trip: Trip, day: TripDay, item: ItineraryItem): Trip {
  const r = item.reservation
  const reminder: ItineraryItem = {
    id: item.id, title: "Travel booking", kind: "reservation", createdBy: "user",
    time: item.time, endTime: item.endTime, status: item.status,
    reservation: r && {type:r.type, status:r.status, endDate:r.endDate, endTimezone:r.endTimezone},
  }
  return {
    ...trip, name:"Travel booking", slug:"travel-booking",
    days:[{...day, date:bookingDates(day)[day.items.findIndex(i=>i.id===item.id)] ?? day.date, title:"", items:[reminder]}],
  }
}
