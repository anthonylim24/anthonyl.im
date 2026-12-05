import { COUNTRIES, type Country, type Mains } from "./countries"
import { countryCodeForZone, countryCodesFor, dayCountryCodes, namedZone, type TripDays, type TripPlaces } from "./countryPlaces"

// Which countries a trip goes to, with their facts, and the clock maths the
// Essentials panel shows. Pure: data in, data out.

/** The country an IANA zone belongs to, when it is one we know. */
export function countryForZone(zone: string | undefined): Country | undefined {
  const code = countryCodeForZone(zone)
  return code ? COUNTRIES[code] : undefined
}

/**
 * The countries a trip goes to, in the order its destinations (then its
 * days' cities) name them. Falls back to the trip's time zone; `[]` when
 * nothing is recognised.
 */
export function countriesFor(trip: TripPlaces): Country[] {
  return countryCodesFor(trip).map((code) => COUNTRIES[code])
}

/** The country each day is spent in (`dayCountryCodes`). */
export function dayCountries(trip: TripDays): Map<string, Country> {
  return new Map([...dayCountryCodes(trip)].map(([dayId, code]) => [dayId, COUNTRIES[code]]))
}

/** The zone to show a country's clock in: the trip's own, a named city's, or the capital's. */
export function localZone(trip: TripPlaces, country: Country): string {
  if (countryCodeForZone(trip.timezone) === country.code) return trip.timezone
  return namedZone(trip, country.code) ?? country.zone
}

/** "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function zoneCity(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ")
}

export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

/** Minutes the zone is ahead of UTC at that instant (DST included); null for an unknown zone. */
export function zoneOffsetMinutes(zone: string, at: Date): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(at)
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
    const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second"))
    const offset = Math.round((wall - Math.floor(at.getTime() / 1000) * 1000) / 60_000)
    return Number.isFinite(offset) ? offset : null
  } catch {
    return null
  }
}

export interface TimeDifference {
  /** How far the trip's clock is ahead of the viewer's (negative: behind). 5.5 is 5 h 30 min. */
  hours: number
  /** "8 h ahead of you", "3 h 30 min behind you", "Same time as you". */
  label: string
}

export function timeDifference(tripZone: string, viewerZone: string, at: Date): TimeDifference | null {
  const trip = zoneOffsetMinutes(tripZone, at)
  const viewer = zoneOffsetMinutes(viewerZone, at)
  if (trip === null || viewer === null) return null
  const minutes = trip - viewer
  if (minutes === 0) return { hours: 0, label: "Same time as you" }
  const size = Math.abs(minutes)
  const h = Math.floor(size / 60)
  const m = size % 60
  const amount = [h > 0 ? `${h} h` : "", m > 0 ? `${m} min` : ""].filter(Boolean).join(" ")
  return { hours: minutes / 60, label: `${amount} ${minutes > 0 ? "ahead of" : "behind"} you` }
}

/** "Fri 9:41 PM" in that zone; null for an unknown zone. */
export function formatLocalTime(zone: string, at: Date): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(at)
  } catch {
    return null
  }
}

/** "220 V · 60 Hz", "127 / 220 V · 60 Hz", "100 V · 50 / 60 Hz". */
export function formatMains(mains: Mains): string {
  return `${mains.volts.join(" / ")} V · ${mains.hertz.join(" / ")} Hz`
}

/** Socket types at the destination that the traveller's plugs don't fit; `[]` when they fit. */
export function plugsToAdapt(home: Country, destination: Country): readonly string[] {
  if (!home.plugs || !destination.plugs) return []
  const fits = destination.plugs.some((type) => home.plugs?.includes(type))
  return fits ? [] : destination.plugs
}

type VoltageBand = "low" | "high" | "mixed"

function band(mains: Mains | undefined): VoltageBand | null {
  if (!mains) return null
  if (mains.volts.every((v) => v <= 127)) return "low"
  if (mains.volts.every((v) => v >= 220)) return "high"
  return "mixed"
}

/** True when home runs on 100–127 V and the destination on 220–240 V, or the other way round. */
export function voltageDiffers(home: Country, destination: Country): boolean {
  const from = band(home.power)
  const to = band(destination.power)
  return from !== null && to !== null && from !== "mixed" && to !== "mixed" && from !== to
}
