// Pure client/server contract. Never derive an identifier from a booking's
// title, confirmation number or email.
export function flightNumber(value?: string): string | null {
  const match = /^([A-Z]{3}|[A-Z][A-Z0-9]|[0-9][A-Z])[ -]?(\d{1,4})$/.exec(value?.trim().toUpperCase() ?? "")
  return match && Number(match[2]) > 0 ? match[1] + String(Number(match[2])) : null
}

// The real-time feed spans time zones and overnight flights. Historical and
// future-schedule searches are separate products, never queried here.
export function inLiveWindow(date: string, now = Date.now()) {
  const start = Date.parse(date+"T00:00:00Z")
  return now >= start-36*3600_000 && now < start+60*3600_000
}

export type Airport = {
  code: string
  gate?: string
  terminal?: string
  zone?: string
  scheduled?: string
  estimated?: string
  actual?: string
  delay?: number
}
export type FlightSnapshot = {
  status: "scheduled" | "active" | "landed" | "cancelled" | "incident" | "diverted" | "unknown"
  departure: Airport
  arrival: Airport
  position?: { lat:number; lng:number; updated:string }
  checked: number
}
export type TrackingResult = { flight: FlightSnapshot } | { reason: "outside" | "ambiguous" | "missing" | "disabled" | "quota" }
