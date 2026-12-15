import type { MultiPolygon, Polygon } from "geojson"
import { bufferedHull, hullBuffer } from "../../../../../server/src/trips/areaHull"
import { addressLocality, streetLine } from "../ideas/address"
import { ideaName } from "../ideas/contract"
import { themeLabel, themeOf } from "../ideas/themes"
import type { ItineraryItem, Trip, TripDay } from "../types"
import { HEART_REACH } from "./ideaFolds"

// Pure geometry + pin derivation for the Trips map. No MapLibre imports, so
// pages and tests can use it without loading the map chunk.

export interface LngLat {
  lat: number
  lng: number
}

export interface AtlasPin extends LngLat {
  id: string
  title: string
  /** Text inside a stop pin (its order in the day, or the day number). */
  label?: string
  /** `stop`: numbered teardrop. `dot`: small round marker. `trip`: dot + name chip.
   *  `idea`: a wishlist place, in the wishlist color (`AtlasMapProps.ideaPins`, never `pins`).
   *  `hotel`: where the traveler sleeps, from another day (`withStays`): an ink tile with
   *  the hotel glyph, not numbered, framed or toured. */
  variant?: "stop" | "dot" | "trip" | "idea" | "hotel"
  /** A stop that is where the traveler sleeps (the check-in): keeps its number and wears the hotel mark. */
  lodging?: boolean
  /** Per-pin accent (index globe: each trip keeps its own color). */
  accent?: string
  /** Just added: plays the drop-in animation once. */
  fresh?: boolean
  /** What a screen reader hears after the pin's name: a wishlist place's category, town and street. */
  description?: string
}

const EARTH_M = 6_371_000
const rad = (deg: number) => (deg * Math.PI) / 180

export function distanceMeters(a: LngLat, b: LngLat): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Same-named places closer than this are one place; further apart, two (branches of a chain). */
const SAME_PLACE_M = 300

/** Whether two places with the same name are close enough to be one. */
export const atSameSpot = (a: LngLat, b: LngLat) => distanceMeters(a, b) < SAME_PLACE_M

/** Diagonal of the points' bounding box, in meters. */
export function spanMeters(points: readonly LngLat[]): number {
  if (points.length < 2) return 0
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const p of points) {
    minLat = Math.min(minLat, p.lat)
    maxLat = Math.max(maxLat, p.lat)
    minLng = Math.min(minLng, p.lng)
    maxLng = Math.max(maxLng, p.lng)
  }
  return distanceMeters({ lat: minLat, lng: minLng }, { lat: maxLat, lng: maxLng })
}

export function centroid(points: readonly LngLat[]): LngLat | null {
  if (points.length === 0) return null
  // Stops either side of the antimeridian, all in the Pacific half (Fiji,
  // the Aleutians), average across it: a plain mean of 178° and -180° is the
  // Gulf of Guinea. Anywhere else the plain mean stands.
  const pacific = points.every((p) => Math.abs(p.lng) > 90) && points.some((p) => p.lng < 0) && points.some((p) => p.lng > 0)
  let lat = 0
  let lng = 0
  for (const p of points) {
    lat += p.lat
    lng += pacific && p.lng < 0 ? p.lng + 360 : p.lng
  }
  const mean = lng / points.length
  return { lat: lat / points.length, lng: mean > 180 ? mean - 360 : mean }
}

/** Points this close are one place to search around: a city and its day trips. */
const CLUSTER_M = 60_000

/**
 * Where a "near the trip" search should look: the middle of the biggest
 * group of points, not the middle of all of them. A flight's departure
 * airport or a second city drags a plain centroid out to sea or between
 * cities, where a nearby search finds neither. Ties go to the group nearest
 * `hint` (the trip's destination). No points: the hint itself.
 */
export function searchCenter(points: readonly LngLat[], hint?: LngLat | null): LngLat | null {
  if (points.length === 0) return hint ?? null
  let south = Infinity
  let north = -Infinity
  let west = Infinity
  let east = -Infinity
  for (const { lat, lng } of points) {
    south = Math.min(south, lat)
    north = Math.max(north, lat)
    west = Math.min(west, lng)
    east = Math.max(east, lng)
  }
  // A meridian leg plus an equatorial leg upper-bounds any distance in this box.
  if (EARTH_M * rad(north - south + east - west) <= CLUSTER_M) return centroid(points)

  const counts = new Uint32Array(points.length).fill(1)
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (distanceMeters(points[i]!, points[j]!) <= CLUSTER_M) {
        counts[i]!++
        counts[j]!++
      }
    }
  }
  let best = points[0]!
  let bestCount = 0
  let bestToHint = Infinity
  points.forEach((point, index) => {
    const count = counts[index]!
    if (count < bestCount) return
    const toHint = hint ? distanceMeters(point, hint) : 0
    if (count > bestCount || toHint < bestToHint) {
      best = point
      bestCount = count
      bestToHint = toHint
    }
  })
  return centroid(points.filter((point) => distanceMeters(best, point) <= CLUSTER_M))
}

/**
 * The points worth framing: drops far outliers (one stop across the river)
 * so the camera fits where the trip mostly happens. Falls back to every
 * point when the trip is genuinely spread out.
 */
export function corePoints<T extends LngLat>(points: readonly T[]): T[] {
  if (points.length < 5) return [...points]
  const mid = centroid(points)!
  const distances = points.map((p) => distanceMeters(mid, p))
  const median = [...distances].sort((a, b) => a - b)[Math.floor(distances.length / 2)]!
  const kept = points.filter((_, i) => distances[i]! <= Math.max(median * 2.5, 400))
  return kept.length >= points.length * 0.7 ? kept : [...points]
}

export function isLocated(item: ItineraryItem): item is ItineraryItem & { location: LngLat & { name: string } } {
  return typeof item.location?.lat === "number" && typeof item.location?.lng === "number"
}

/**
 * Heading that parks places the traveler has not fitted into the day yet
 * (Instagram imports land here on a day that runs to a clock). Everything
 * under it is on the day but not on its route.
 */
export const TO_SCHEDULE = "To schedule"

export const isToSchedule = (item: ItineraryItem) => item.kind === "section" && (item.title ?? "").trim() === TO_SCHEDULE

/** Stops and bookings; headings and notes are not stops. */
export const isStop = (item: ItineraryItem) => item.kind !== "section" && item.kind !== "note"

/** The day's plan proper, and the places parked under "To schedule". */
export function splitDay(day: Pick<TripDay, "items">): { planned: ItineraryItem[]; parked: ItineraryItem[] } {
  const at = day.items.findIndex(isToSchedule)
  if (at < 0) return { planned: day.items, parked: [] }
  return { planned: day.items.slice(0, at), parked: day.items.slice(at + 1) }
}

/** A stop the traveler marked skipped: still on the day, never on its route. */
const isSkipped = (item: ItineraryItem) => item.status === "skipped"

/** Pinned stops on the day's route, in order. Parked and skipped places are not on it. */
export function locatedItems(day: TripDay): ItineraryItem[] {
  return splitDay(day).planned.filter((item) => isLocated(item) && !isSkipped(item))
}

/** Numbered stop pins for one day, in itinerary order, then a plain dot for each skipped or parked place. */
export function dayPins(day: TripDay, fresh?: ReadonlySet<string>): AtlasPin[] {
  const stops = locatedItems(day).map(
    (item, index): AtlasPin => ({
      id: item.id,
      lat: item.location!.lat!,
      lng: item.location!.lng!,
      title: item.title || item.location!.name,
      label: String(index + 1),
      variant: "stop",
      fresh: fresh?.has(item.id),
    }),
  )
  const skipped = splitDay(day)
    .planned.filter((item) => isLocated(item) && isSkipped(item))
    .map(
      (item): AtlasPin => ({
        id: item.id,
        lat: item.location!.lat!,
        lng: item.location!.lng!,
        title: `${item.title || item.location!.name} (skipped)`,
        variant: "dot",
      }),
    )
  const parked = splitDay(day)
    .parked.filter(isLocated)
    .map(
      (item): AtlasPin => ({
        id: item.id,
        lat: item.location.lat,
        lng: item.location.lng,
        title: `${item.title || item.location.name} (to schedule)`,
        variant: "dot",
        fresh: fresh?.has(item.id),
      }),
    )
  return [...stops, ...skipped, ...parked]
}

/** Id prefix for the overview's per-day pins. */
export const DAY_PIN = "day:"

/** One pin per day, at the middle of that day's stops, labeled with the day number. */
export function tripPins(trip: Pick<Trip, "days">): AtlasPin[] {
  return trip.days.flatMap((day, dayIndex) => {
    const mid = centroid(dayRoute(day))
    if (!mid) return []
    const count = locatedItems(day).length
    return [
      {
        id: `${DAY_PIN}${day.id}`,
        lat: mid.lat,
        lng: mid.lng,
        title: `Day ${dayIndex + 1}${day.title ? `, ${day.title}` : ""}: ${count} pinned ${count === 1 ? "stop" : "stops"}`,
        label: String(dayIndex + 1),
        variant: "stop" as const,
      },
    ]
  })
}

/**
 * One pin per wishlist idea that has a point, in list order. The id is the
 * idea's own (`trip.ideas[].id`): idea pins travel on their own prop and
 * marker set, so they never share a namespace with stops.
 */
export function ideaPins(trip: Pick<Trip, "ideas">): AtlasPin[] {
  return (trip.ideas ?? []).flatMap((idea): AtlasPin[] => {
    const lat = idea.location?.lat
    const lng = idea.location?.lng
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return []
    return [{ id: idea.id, lat: lat!, lng: lng!, title: ideaName(idea), variant: "idea", description: ideaDescription(idea) }]
  })
}

/**
 * "Neighborhoods, Busan. 203 Gamnae 2-ro, Saha-gu": what the preview card
 * says about a wishlist place, from the place alone, so its pin has it from
 * the first paint rather than once a card is up.
 */
function ideaDescription(idea: ItineraryItem): string {
  const address = idea.location?.address
  const town = addressLocality(address)
  const street = streetLine(address, town, ideaName(idea))
  return [[themeLabel(themeOf(idea)), town].filter(Boolean).join(", "), street].filter(Boolean).join(". ")
}

/** Every located stop on the trip (the overview's small dots). */
export function tripDots(trip: Pick<Trip, "days">): LngLat[] {
  return trip.days.flatMap(dayRoute)
}

export function dayRoute(day: TripDay): LngLat[] {
  return locatedItems(day).map((item) => ({ lat: item.location!.lat!, lng: item.location!.lng! }))
}

/** Everything a pin draws, as one string: equal keys need no map update. */
export function pinsKey(pins: readonly AtlasPin[]): string {
  return pins
    .map((p) => `${p.id}|${p.lat}|${p.lng}|${p.label ?? ""}|${p.title}|${p.variant ?? ""}|${p.accent ?? ""}|${p.fresh ? 1 : 0}|${p.lodging ? 1 : 0}|${p.description ?? ""}`)
    .join("\n")
}

/** Route geometry as one string, for the same purpose. */
export function routesKey(routes: readonly (readonly LngLat[])[]): string {
  return routes.map((route) => route.map((p) => `${p.lat},${p.lng}`).join(";")).join("|")
}

/** Straight-line length of a day's route, in meters. */
export function routeMeters(points: readonly LngLat[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += distanceMeters(points[i - 1]!, points[i]!)
  return total
}

export function formatCoord(point: LngLat): string {
  const lat = `${Math.abs(point.lat).toFixed(2)}°${point.lat >= 0 ? "N" : "S"}`
  const lng = `${Math.abs(point.lng).toFixed(2)}°${point.lng >= 0 ? "E" : "W"}`
  return `${lat} ${lng}`
}

/**
 * Project points into a `width × height` box for the cover charts. Longitude
 * is scaled by cos(latitude) so a city doesn't look stretched; a lone point
 * (or none) lands in the middle.
 */
export function projectToBox(
  points: readonly LngLat[],
  width: number,
  height: number,
  inset: number,
): Array<{ x: number; y: number }> {
  const project = boxProjection(points, width, height, inset)
  return project ? points.map(project) : []
}

/**
 * The projection `projectToBox` fits to `points`, as a function, so other
 * points can be placed in the same frame (the fallback chart's wishlist pins,
 * which must not rescale the stops). Null when there is nothing to fit.
 */
export function boxProjection(
  points: readonly LngLat[],
  width: number,
  height: number,
  inset: number,
): ((point: LngLat) => { x: number; y: number }) | null {
  if (points.length === 0) return null
  const mid = centroid(points)!
  const k = Math.cos(rad(mid.lat))
  const xs = points.map((p) => (p.lng - mid.lng) * k)
  const ys = points.map((p) => -(p.lat - mid.lat))
  const spanX = Math.max(...xs) - Math.min(...xs)
  const spanY = Math.max(...ys) - Math.min(...ys)
  const scale = Math.min((width - inset * 2) / (spanX || 1), (height - inset * 2) / (spanY || 1))
  const usable = spanX === 0 && spanY === 0 ? 0 : scale
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2
  return (p) => ({
    x: width / 2 + ((p.lng - mid.lng) * k - cx) * usable,
    y: height / 2 + (-(p.lat - mid.lat) - cy) * usable,
  })
}

/**
 * The part of a `viewWidth` × `viewHeight` viewBox that an element of
 * `width` × `height` px shows under `preserveAspectRatio="xMidYMid slice"`:
 * it fills the element and crops what overflows, evenly on both sides. Null
 * while the element has no size (not laid out yet): treat all of it as shown.
 */
export function sliceView(
  width: number,
  height: number,
  viewWidth: number,
  viewHeight: number,
): { left: number; top: number; right: number; bottom: number } | null {
  if (!(width > 0 && height > 0)) return null
  const scale = Math.max(width / viewWidth, height / viewHeight)
  const shownWidth = width / scale
  const shownHeight = height / scale
  const left = (viewWidth - shownWidth) / 2
  const top = (viewHeight - shownHeight) / 2
  return { left, top, right: left + shownWidth, bottom: top + shownHeight }
}

/** A pin where the camera puts it on screen, with its place in the day (its number). */
interface ScreenPin {
  id: string
  x: number
  y: number
  /** The pin's number; pins that share a spot line up in this order. */
  rank: number
}

/**
 * Sideways offsets that keep pins from covering each other. Pins closer than
 * `width` × `height` px form a row, numbered left to right in their own order
 * ("1 2 3 4", never "2 3 4 1"), and centered on where they stand, so a row
 * stays inside the frame the camera fitted to the points.
 */
export function spreadPins(pins: readonly ScreenPin[], width = 30, height = 26, frameWidth?: number): Map<string, number> {
  const placed: Array<{ pin: ScreenPin; x: number; row: number }> = []
  let rows = 0
  for (const pin of [...pins].sort((a, b) => a.x - b.x || a.rank - b.rank)) {
    let x = pin.x
    let row = -1
    for (let pass = 0; pass < 6; pass++) {
      // Half a pixel of slack: a pin moved to exactly `width` past another
      // can measure 29.999… away in floating point and be "hit" by it again,
      // which stacked the fourth pin of a crowd on the third.
      const hit = placed.find((p) => Math.abs(p.x - x) < width - 0.5 && Math.abs(p.pin.y - pin.y) < height)
      if (!hit) break
      x = hit.x + width
      row = hit.row
    }
    placed.push({ pin, x, row: row >= 0 ? row : rows++ })
  }
  const offsets = new Map<string, number>()
  for (let r = 0; r < rows; r++) {
    const members = placed.filter((p) => p.row === r)
    const slots = members.map((p) => p.x).sort((a, b) => a - b)
    const byRank = [...members].sort((a, b) => a.pin.rank - b.pin.rank || a.pin.x - b.pin.x)
    // Move the row so its middle sits over the middle of the pins it holds.
    let shift = (members.reduce((sum, p) => sum + p.pin.x, 0) - slots.reduce((sum, x) => sum + x, 0)) / members.length
    // A centered row can hang off the edge of a small, fitted preview.
    if (frameWidth !== undefined) {
      const left = width / 2 - slots[0]!
      const right = frameWidth - width / 2 - slots[slots.length - 1]!
      if (left <= right) shift = Math.max(left, Math.min(right, shift))
    }
    byRank.forEach((p, i) => offsets.set(p.pin.id, Math.round(slots[i]! + shift - p.pin.x)))
  }
  return offsets
}

/** Sweep the blocked intervals, considering the closest point in each free gap.
 * Two intervals touching at their endpoints leave exactly one usable point. */
function nearestGap(start: number, blocked: { min: number; max: number }[], size: number, margin: number): number | undefined {
  let cursor = size ? margin : -Infinity
  const end = size ? size - margin : Infinity
  let best: number | undefined
  const consider = (limit: number) => {
    if (cursor > limit) return
    const point = Math.max(cursor, Math.min(start, limit))
    if (best === undefined || Math.abs(point - start) <= Math.abs(best - start)) best = point
  }
  for (const { min, max } of blocked.sort((a, b) => a.min - b.min)) {
    if (min >= end) break
    consider(min)
    cursor = Math.max(cursor, max)
  }
  consider(end)
  return best
}

/** A check-in's raised glyph can reach the stop in the row above. Check
 * the final row positions, including the 1.3× selected state. Only move
 * the check-in, to the nearest free gap on either side of its number. */
export function spreadStops(pins: readonly (ScreenPin & { lodging?: boolean })[], frameWidth: number, overlays: readonly MapBox[] = []): Map<string, number> {
  const offsets = spreadPins(pins)
  const center = (pin: ScreenPin) => pin.x + (offsets.get(pin.id) ?? 0)
  for (const stop of pins) {
    if (!stop.lodging) continue
    const nearby = pins.filter((other) => {
      if (other === stop) return false
      const dy = other.y - stop.y
      return dy > -74 && dy < (other.lodging ? 74 : 40)
    }).map(center)
    const x = center(stop)
    // A row already spaced at one pin diameter keeps its route order.
    if (!nearby.some((other) => Math.abs(other - x) < 29.5)) continue
    if (frameWidth && (x < 0 || x > frameWidth)) continue
    const blocked = nearby.map((pos) => ({ min: pos - 38, max: pos + 38 }))
    for (const box of overlays) {
      if (stop.y > box.top && stop.y - 82 < box.bottom) blocked.push({ min: box.left - 19, max: box.right + 19 })
    }
    offsets.set(stop.id, (nearestGap(x, blocked, frameWidth, 19) ?? x) - stop.x)
  }
  return offsets
}

export type MapBox = { top: number; right: number; bottom: number; left: number }

/** Each box blocks heart centers within one touch radius of its edges.
 * Reserve the full target so taps inside a neighboring disc stay on it. */
function placeHeart(x: number, y: number, occupied: MapBox[], width: number, height: number) {
  const reach = HEART_REACH
  if ((width > 0 && (x < 0 || x > width)) || (height > 0 && (y < 0 || y > height))) return { x, y }
  const gapAt = (column: number) => {
    const blocked = occupied
      .filter(({ left, right }) => column > left - reach && column < right + reach)
      .map(({ top, bottom }) => ({ min: top - reach, max: bottom + reach }))
    return nearestGap(y, blocked, height, reach)
  }
  let left = width >= reach * 2 ? Math.max(reach, Math.min(x, width - reach)) : x
  let top = gapAt(left)
  // A full column can only open up at the edge of an obstacle.
  if (top === undefined) {
    const edges = occupied.flatMap((box) => [box.left - reach, box.right + reach])
    for (const edge of edges.sort((a, b) => Math.abs(a - x) - Math.abs(b - x))) {
      if (edge < reach || edge > width - reach) continue
      top = gapAt(edge)
      if (top !== undefined) {
        left = edge
        break
      }
    }
  }
  if (top === undefined) return undefined
  occupied.push({ left: left - reach, right: left + reach, top: top - reach, bottom: top + reach })
  return { x: left, y: top }
}

type HeartPoint = { x: number; y: number }

/** Prefer each projected position. If an early heart splits the only gap,
 * repack from the top left, filling one column at a time. Only use the
 * repacked layout when it makes more hearts reachable. */
export function placeHearts(points: HeartPoint[], obstacles: MapBox[], width: number, height: number): HeartPoint[] {
  const occupied = [...obstacles]
  const placed = points.map(({ x, y }) => placeHeart(x, y, occupied, width, height))
  if (placed.every((point) => point !== undefined)) return placed

  const visible = points.map(({ x, y }, index) => ({ x, y, index }))
    .filter(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height)
    .sort((a, b) => a.x - b.x || a.y - b.y)
  const boxes = [...obstacles]
  const slots: HeartPoint[] = []
  for (let i = 0; i < visible.length; i++) {
    const slot = placeHeart(HEART_REACH, HEART_REACH, boxes, width, height)
    if (!slot) break
    slots.push(slot)
  }
  const repack = slots.length > occupied.length - obstacles.length
  if (repack) {
    visible.forEach(({ index }, i) => { placed[index] = slots[i] })
  }

  // When the card leaves too few slots, preserve the reachable targets.
  // Overflow pins can sit under the card until it closes, but must not
  // intercept taps on a placed pin or another overflow pin.
  const targets = (repack ? boxes : occupied).slice(obstacles.length)
  return placed.map((p, i) => {
    if (p) return p
    const point = points[i]!
    return placeHeart(point.x, point.y, targets, width, height) ?? point
  })
}

export function numberedDestination(pin: AtlasPin): boolean {
  return Boolean(pin.label) && (pin.variant === "dot" || pin.variant === "trip")
}

/** Check the final rows, since centering one can move a badge into another.
 * Only crowded charts need the nearest free grid slot instead of a row. */
export function placeBadges(pins: readonly ScreenPin[], width: number, height: number): ScreenPin[] {
  const step = 24
  const offsets = spreadPins(pins, step, step, width)
  const placed = pins.map((pin) => ({ ...pin, x: pin.x + (offsets.get(pin.id) ?? 0) }))
  const clear = placed.every(({ x, y }, i) =>
    x >= 11 && x <= width - 11 && y >= 11 && y <= height - 11 &&
    placed.every((p, j) => i === j || Math.abs(p.x - x) >= 23 || Math.abs(p.y - y) >= 23))
  if (clear) return placed

  const columns = Math.max(1, Math.floor(width / step))
  const rows = Math.max(Math.ceil(pins.length / columns), Math.floor(height / step))
  const slots = Array.from({ length: columns * rows }, (_, i) => ({
    x: (i % columns + 0.5) * width / columns,
    y: (Math.floor(i / columns) + 0.5) * height / rows,
  }))
  return pins.map((pin) => {
    const distance = (slot: { x: number; y: number }) => Math.hypot(slot.x - pin.x, slot.y - pin.y)
    let best = 0
    for (let i = 1; i < slots.length; i++) {
      if (distance(slots[i]!) < distance(slots[best]!)) best = i
    }
    return { ...pin, ...slots.splice(best, 1)[0] }
  })
}

/** A neighborhood drawn on the map: OpenStreetMap's boundary, or a shape drawn around its stops (`approximate`). */
export interface AreaShape {
  geometry: Polygon | MultiPolygon
  approximate: boolean
  /** The area's stops, marked and named on the map while it is drawn. */
  stops?: ReadonlyArray<LngLat & { title: string }>
}

/** The shape drawn around an area's stops when there is no boundary to show, projected about their middle. */
export function approximateArea(points: readonly LngLat[]): AreaShape | null {
  const mid = centroid(points)
  if (!mid) return null
  return { geometry: { type: "Polygon", coordinates: [bufferedHull(points, mid, hullBuffer(spanMeters(points)))] }, approximate: true }
}

/** The corners of a shape's bounding box, for framing the camera on it. */
export function shapeCorners(geometry: Polygon | MultiPolygon): LngLat[] {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  for (const polygon of polygons) {
    for (const [lng, lat] of polygon[0] ?? []) {
      minLat = Math.min(minLat, lat!)
      maxLat = Math.max(maxLat, lat!)
      minLng = Math.min(minLng, lng!)
      maxLng = Math.max(maxLng, lng!)
    }
  }
  if (!Number.isFinite(minLat)) return []
  return [
    { lat: minLat, lng: minLng },
    { lat: maxLat, lng: maxLng },
  ]
}
