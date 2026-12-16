import type { ConciergePlace } from "../../lib/conciergeGrounding"
import { clockMinutes, dayStarts } from "./dayClock"
import { LIMITS } from "./limits"
import type { PlaceResult } from "./geocode"
import { isToSchedule } from "./map/geo"
import { addDays, daysBetween } from "./meta"
import { reservationOf } from "./bookings/kinds"
import { STOP_STATUS_OF } from "./bookings/status"
import type { ItemStatus, ItemTheme, ItineraryItem, ItemKind, Trip, TripDay, TripLocation } from "./types"

// Pure itinerary-mutation helpers behind the editor UI. Every function
// returns new arrays (no in-place mutation) so React state updates and the
// debounced PATCH save stay predictable.

export function makeItem(kind: ItemKind, title = ""): ItineraryItem {
  return {
    id: `it-${crypto.randomUUID().slice(0, 8)}`,
    kind,
    title,
    status: "none",
    createdBy: "user",
  }
}

export function placeItem(place: PlaceResult): ItineraryItem {
  return {
    ...makeItem("place", place.name.slice(0, LIMITS.itemTitle)),
    location: {
      name: place.name.slice(0, LIMITS.locationName),
      address: place.address?.slice(0, LIMITS.address),
      lat: place.lat,
      lng: place.lng,
      category: place.category?.slice(0, 40),
      ...(place.placeId && place.placeId.length <= 256 ? { placeId: place.placeId } : {}),
      source: "user",
      confidence: "high",
    },
  }
}

function mapDay(days: TripDay[], dayId: string, fn: (day: TripDay) => TripDay): TripDay[] {
  return days.map((d) => (d.id === dayId ? fn(d) : d))
}

/**
 * Where the day's plan ends: the "To schedule" heading, or the end of the list.
 * Everything from there on is parked off the route (`splitDay`).
 */
function planEnd(items: readonly ItineraryItem[]): number {
  const at = items.findIndex(isToSchedule)
  return at < 0 ? items.length : at
}

/** Insert before an onward stop or at the end of the route, above parked places. */
function insertBeforeParked(items: readonly ItineraryItem[], item: ItineraryItem, before?: string): ItineraryItem[] {
  const end = planEnd(items)
  const index = before ? items.findIndex(i => i.id === before) : -1
  const at = index >= 0 && index < end ? index : end
  return [...items.slice(0, at), item, ...items.slice(at)]
}

/** Add an item before a stop or at the end of a day's plan (never under its "To schedule" heading). */
export function addItem(days: TripDay[], dayId: string, item: ItineraryItem, before?: string): TripDay[] {
  return mapDay(days, dayId, (day) => ({ ...day, items: insertBeforeParked(day.items, item, before) }))
}

/** Use the skipped slot, never its booking, cost, or other details. */
export function recordInstead(day: TripDay, skippedId: string, item: ItineraryItem): TripDay {
  const at = day.items.findIndex((stop) => stop.id === skippedId)
  const skipped = day.items[at]
  if (skipped?.status !== "skipped" || day.items.length >= LIMITS.itemsPerDay) return day
  const done: ItineraryItem = { ...item, status: "completed", time: skipped.time, endTime: skipped.endTime }
  return { ...day, items: insertBeforeParked(day.items, done, day.items[at + 1]?.id) }
}

/**
 * Insert an item where its time says it belongs on the route. Untimed items,
 * and items on a day with no times at all, go last on the route. Either way
 * they land above a "To schedule" heading: what is parked under it stays
 * parked, and its times are not the route's. Existing times are read on the
 * day's clock (`dayStarts`), so a 22:00 stop lands before a 01:00 one listed
 * after a late dinner. Mirrors the server's `insertByTime` (server/src/trips/dayClock.ts).
 */
export function insertByTime(items: readonly ItineraryItem[], item: ItineraryItem): ItineraryItem[] {
  const end = planEnd(items)
  const plan = items.slice(0, end)
  const parked = items.slice(end)
  const start = clockMinutes(item.time)
  const starts = dayStarts(plan)
  if (start === null || starts.every((s) => s === null)) return [...plan, item, ...parked]
  let at = plan.length
  for (let i = 0; i < plan.length; i++) {
    if (starts[i] !== null && starts[i]! > start) {
      at = i
      break
    }
  }
  // Don't strand the new item above a heading that introduces the next block.
  while (at > 0 && plan[at - 1]!.kind === "section" && (starts[at - 1] === null || starts[at - 1]! > start)) at -= 1
  return [...plan.slice(0, at), item, ...plan.slice(at), ...parked]
}

/**
 * Set or clear a stop's start. A place parked under "To schedule" that is
 * given a time joins the route at that time, as the heading's hint promises.
 */
export function setItemTime(days: TripDay[], dayId: string, itemId: string, time: string | undefined): TripDay[] {
  return mapDay(days, dayId, (day) => {
    const at = day.items.findIndex((i) => i.id === itemId)
    if (at < 0) return day
    const item: ItineraryItem = { ...day.items[at]!, time }
    if (time && (at > planEnd(day.items) || firstBookingTime(day.items[at]!, item))) return { ...day, items: insertByTime(day.items.filter((_, i) => i !== at), item) }
    return { ...day, items: day.items.map((existing, i) => (i === at ? item : existing)) }
  })
}

/**
 * Take the "To schedule" heading away and keep its places: they join the
 * end of the route, in the order they were parked.
 */
export function unparkDay(days: TripDay[], dayId: string): TripDay[] {
  return mapDay(days, dayId, (day) => {
    const items = day.items.filter((item) => !isToSchedule(item))
    return items.length === day.items.length ? day : { ...day, items }
  })
}

// Manual bookings are appended without a departure. Place the first clock
// value on the chosen date, but respect deliberate ordering on later edits.
function firstBookingTime(previous: ItineraryItem, item: ItineraryItem) {
  return item.kind === "reservation" && !previous.time && clockMinutes(item.time) !== null
}

export function updateItem(
  days: TripDay[],
  dayId: string,
  itemId: string,
  patch: Partial<Omit<ItineraryItem, "id">>,
): TripDay[] {
  return mapDay(days, dayId, (day) => {
    const previous = day.items.find(i => i.id === itemId)
    if (!previous) return day
    const item = { ...previous, ...patch }
    const items = firstBookingTime(previous, item)
      ? insertByTime(day.items.filter(i => i !== previous), item)
      : day.items.map(i => i === previous ? item : i)
    return { ...day, items }
  })
}

export function removeItem(days: TripDay[], dayId: string, itemId: string): TripDay[] {
  return mapDay(days, dayId, (day) => ({ ...day, items: day.items.filter((i) => i.id !== itemId) }))
}

/** Move an item up (-1) or down (+1) within its day. No-op at the edges. */
export function moveItem(days: TripDay[], dayId: string, itemId: string, direction: -1 | 1): TripDay[] {
  return mapDay(days, dayId, (day) => {
    const idx = day.items.findIndex((i) => i.id === itemId)
    const target = idx + direction
    if (idx < 0 || target < 0 || target >= day.items.length) return day
    const items = [...day.items]
    const [moved] = items.splice(idx, 1)
    items.splice(target, 0, moved!)
    return { ...day, items }
  })
}

/** A stop moved to another day lands where its time falls there, an untimed one last on the route. */
export function moveItemToDay(days: TripDay[], fromDayId: string, itemId: string, toDayId: string): TripDay[] {
  if (fromDayId === toDayId) return days
  const item = days.find((d) => d.id === fromDayId)?.items.find((i) => i.id === itemId)
  if (!item) return days
  return mapDay(removeItem(days, fromDayId, itemId), toDayId, (day) => ({ ...day, items: insertByTime(day.items, item) }))
}

export function duplicateItem(days: TripDay[], dayId: string, itemId: string): TripDay[] {
  return mapDay(days, dayId, (day) => {
    const idx = day.items.findIndex((i) => i.id === itemId)
    if (idx < 0) return day
    const copy: ItineraryItem = {
      ...structuredClone(day.items[idx]!),
      id: `it-${crypto.randomUUID().slice(0, 8)}`,
    }
    // The wishlist lists the place once: the copy is the traveler's own.
    delete copy.fromWishlist
    const items = [...day.items]
    items.splice(idx + 1, 0, copy)
    return { ...day, items }
  })
}

/**
 * A copy of a stop on each of `toDayIds`: its own id, and nothing about how
 * the original went (Done, Skip, Loved it), since the copy hasn't happened
 * yet. A timed copy lands where its time falls on that day, an untimed one
 * last on the route; a booking that ends on a later date (a check-out, an
 * arrival) keeps its length. The stop's own day, a missing day and a full one
 * are passed over; with nothing to copy the same `days` comes back, so no
 * empty undo step is recorded.
 */
export function copyItemToDays(days: TripDay[], fromDayId: string, itemId: string, toDayIds: readonly string[]): TripDay[] {
  const from = days.find((d) => d.id === fromDayId)
  const item = from?.items.find((i) => i.id === itemId)
  if (!from || !item) return days
  const targets = new Set(toDayIds)
  targets.delete(fromDayId)
  let changed = false
  const out = days.map((day) => {
    if (!targets.has(day.id) || day.items.length >= LIMITS.itemsPerDay) return day
    changed = true
    const copy: ItineraryItem = { ...structuredClone(item), id: makeItem(item.kind).id }
    // The wishlist lists the place once: the copy is the traveler's own.
    delete copy.fromWishlist
    delete copy.highlight
    if (copy.status === "completed" || copy.status === "skipped") copy.status = restingStatus(copy)
    if (copy.reservation?.endDate) copy.reservation.endDate = addDays(copy.reservation.endDate, daysBetween(from.date, day.date))
    return { ...day, items: insertByTime(day.items, copy) }
  })
  return changed ? out : days
}

/** What a stop goes back to when Done or Skip is taken off: a booking, the status its booking's state pairs with. */
export function restingStatus(item: Pick<ItineraryItem, "kind" | "reservation">): ItemStatus {
  return item.kind === "reservation" || item.reservation ? STOP_STATUS_OF[reservationOf(item).status] : "none"
}

/** Done and Skip are toggles: pressing the one already set puts the stop back at rest. */
export function toggledStatus(item: Pick<ItineraryItem, "kind" | "reservation" | "status">, status: "completed" | "skipped"): ItemStatus {
  return item.status === status ? restingStatus(item) : status
}

// ── Ideas: places saved for later, on no day yet ─────────────────────────
// These edit the trip document (`ideas` and `days` together), so a stop
// moves between a day and the ideas list in one step.

type IdeaDoc = Pick<Trip, "days" | "ideas">

export const ideasFull = (trip: Pick<Trip, "ideas">) => (trip.ideas?.length ?? 0) >= LIMITS.ideas
export const dayFull = (day: Pick<TripDay, "items">) => day.items.length >= LIMITS.itemsPerDay

/** A stop as an idea: no day, so no time, and nothing about how the day went. */
function asIdea(item: ItineraryItem): ItineraryItem {
  const idea: ItineraryItem = { ...item }
  delete idea.time
  delete idea.endTime
  delete idea.highlight
  delete idea.fromWishlist
  if (idea.status === "completed" || idea.status === "skipped") idea.status = restingStatus(idea)
  return idea
}

/** Save a new place for later. */
export function addIdea<T extends IdeaDoc>(trip: T, item: ItineraryItem): T {
  if (ideasFull(trip)) return trip
  return { ...trip, ideas: [...(trip.ideas ?? []), asIdea(item)] }
}

export function removeIdea<T extends IdeaDoc>(trip: T, ideaId: string): T {
  const ideas = trip.ideas ?? []
  return ideas.some((i) => i.id === ideaId) ? { ...trip, ideas: ideas.filter((i) => i.id !== ideaId) } : trip
}

/**
 * Set an idea's wishlist category, or with null go back to inferring it
 * (the key is removed, not set to undefined, so the document says nothing).
 * Unchanged, it returns the same trip, so no empty undo step is recorded.
 */
export function setIdeaTheme<T extends IdeaDoc>(trip: T, ideaId: string, theme: ItemTheme | null): T {
  const ideas = trip.ideas ?? []
  const idea = ideas.find((i) => i.id === ideaId)
  if (!idea || (idea.theme ?? null) === theme) return trip
  const next: ItineraryItem = { ...idea }
  if (theme) next.theme = theme
  else delete next.theme
  return { ...trip, ideas: ideas.map((i) => (i.id === ideaId ? next : i)) }
}

/** Take a stop off its day and keep it in the ideas list. */
export function saveForLater<T extends IdeaDoc>(trip: T, dayId: string, itemId: string): T {
  const item = trip.days.find((d) => d.id === dayId)?.items.find((i) => i.id === itemId)
  if (!item || ideasFull(trip)) return trip
  const ideas = (trip.ideas ?? []).filter((i) => i.id !== itemId)
  return { ...trip, days: removeItem(trip.days, dayId, itemId), ideas: [...ideas, asIdea(item)] }
}

/** Put an idea before an onward stop or at the end of the planned route. */
export function ideaToDay<T extends IdeaDoc>(trip: T, ideaId: string, dayId: string, before?: string): T {
  const idea = trip.ideas?.find((i) => i.id === ideaId)
  const day = trip.days.find((d) => d.id === dayId)
  if (!idea || !day || dayFull(day)) return trip
  // Ids are unique across the trip; a copy already on a day must not share one.
  const taken = trip.days.some((d) => d.items.some((i) => i.id === idea.id))
  const item: ItineraryItem = { ...idea, ...(taken ? { id: makeItem(idea.kind).id } : {}), fromWishlist: true }
  return { ...trip, ideas: trip.ideas!.filter((i) => i.id !== ideaId), days: addItem(trip.days, dayId, item, before) }
}

export function itemFromConciergePlace(place: ConciergePlace): ItineraryItem {
  const location: TripLocation = {
    name: place.name,
    source: "ai",
    confidence: place.lat != null && place.lng != null ? "high" : "medium",
  }
  if (place.address) location.address = place.address
  if (typeof place.lat === "number") location.lat = place.lat
  if (typeof place.lng === "number") location.lng = place.lng
  if (place.category) location.category = place.category
  if (place.placeId) location.placeId = place.placeId
  return {
    ...makeItem("place", place.name),
    notes: place.notes?.trim() || undefined,
    links: place.mapsUrl ? [place.mapsUrl] : undefined,
    createdBy: "ai",
    location,
  }
}

function placeKey(name: string): string {
  return name.trim().toLowerCase()
}

/** True when this day already has a place with the same name. */
export function dayHasPlaceNamed(day: TripDay, name: string): boolean {
  const key = placeKey(name)
  return day.items.some((i) => {
    if (i.kind !== "place") return false
    return placeKey(i.title) === key || placeKey(i.location?.name ?? "") === key
  })
}
