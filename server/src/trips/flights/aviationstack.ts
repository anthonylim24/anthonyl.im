import { LRU } from "../../igPlaces/lru"
import { flightNumber, type TrackingResult, type FlightSnapshot, type Airport } from "./contract"

type Request = { number:string; date:string; from?:string; to?:string }
export type FlightLookup = (request: Request) => Promise<TrackingResult>
type Row = Record<string,unknown>
const object = (raw: unknown): Row => raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Row : {}
const text = (value: unknown, max=32) => typeof value === "string" && value.trim() && value.length<=max ? value.trim() : undefined
const time = (value: unknown) => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(value)
  && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined
const code = (value:unknown) => /^[A-Z]{3}$/.test(text(value)?.toUpperCase() ?? "") ? text(value)!.toUpperCase() : undefined
function airport(value: unknown): Airport {
  const raw = object(value)
  return {
    code:code(raw.iata) ?? "—", gate:text(raw.gate), terminal:text(raw.terminal), zone:text(raw.timezone,64),
    scheduled:time(raw.scheduled), estimated:time(raw.estimated), actual:time(raw.actual),
    delay:typeof raw.delay === "number" && Number.isInteger(raw.delay) && raw.delay > 0 ? raw.delay : undefined,
  }
}

export function selectFlight(rows: unknown[], request: Request, checked: number): TrackingResult {
  const from = code(request.from), to = code(request.to)
  const matches = rows.map(object).filter(row=>{
    const number = object(row.flight)
    const exact = [number.iata,number.icao].some(value=>flightNumber(text(value))===request.number)
    return exact && row.flight_date === request.date &&
      (!from || code(object(row.departure).iata)===from) && (!to || code(object(row.arrival).iata)===to)
  })
  if (!matches.length) return {reason:"missing"}
  if (matches.length!==1) return {reason:"ambiguous"}
  const row = matches[0]!
  const raw = object(row.live)
  const updated = time(raw.updated)
  const status = row.flight_status
  const flight:FlightSnapshot = {
    checked, departure:airport(row.departure), arrival:airport(row.arrival),
    status:status==="active" || status==="scheduled" || status==="landed" || status==="cancelled" ||
      status==="incident" || status==="diverted" ? status : "unknown",
  }
  if (updated && Date.parse(updated) <= checked + 60_000 && status === "active" &&
    typeof raw.latitude === "number" && Math.abs(raw.latitude)<=90 &&
    typeof raw.longitude === "number" && Math.abs(raw.longitude)<=180) {
    flight.position = {lat:raw.latitude,lng:raw.longitude,updated}
  }
  return {flight}
}

// A shared lookup outlives one tab's cancellation, but never its own deadline.
// Only public number filters go upstream. Dates and airport codes are checked
// here because flight_date selects the provider's historical product.
export function createFlightLookup(key:string, send: typeof fetch = fetch):FlightLookup {
  const cache = new LRU<string,Promise<{rows:unknown[];checked:number}>>({max:200,ttlMs:90_000})
  let pausedUntil=0
  const read = async (number:string)=>{
    const url = new URL("https://api.aviationstack.com/v1/flights")
    url.searchParams.set("access_key",key)
    url.searchParams.set(/^[A-Z]{3}/.test(number) ? "flight_icao" : "flight_iata", number)
    const response = await send(url,{signal:AbortSignal.timeout(8_000),redirect:"error",cache:"no-store"})
    if (response.status===429) pausedUntil=Date.now()+300_000
    if (!response.ok) throw new Error("Feed unavailable")
    const data = object(await response.json())
    if (!Array.isArray(data.data) || data.error) throw new Error("Invalid flight feed")
    return {rows:data.data,checked:Date.now()}
  }
  return async request=>{
    const {number}=request
    let loading=cache.get(number)
    if (!loading) {
      if (Date.now()<pausedUntil) return {reason:"quota"}
      loading=read(number)
      cache.set(number,loading)
    }
    try {
      const {rows,checked}=await loading
      return selectFlight(rows,request,checked)
    } catch {
      if (cache.get(number)===loading) cache.delete(number)
      if (Date.now()<pausedUntil) return {reason:"quota"}
      // Never expose downstream request URLs or errors containing the API key.
      throw new Error("Flight status unavailable")
    }
  }
}
