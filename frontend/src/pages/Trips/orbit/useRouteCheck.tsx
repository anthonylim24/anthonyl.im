import { useEffect, useRef, useState, useMemo } from "react"
import { MapPinned } from "lucide-react"
import { requestJson } from "@/effect/http"
import { runPromise } from "@/effect/runtime"
import { directionsLink } from "@/lib/externalMaps"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import type { LngLat } from "../map/geo"
import { Choice } from "./Tools"
import type { JourneyTools } from "./voyage"

type Access = Pick<JourneyTools,"trip"|"token"|"online">
type Journey = {
  dayId: string
  from: LngLat
  to: LngLat
  onward?: LngLat
  mode: "walk" | "transit"
  departAt?: number
}
type Result = { minutes:number; km:number; steps?:string[]; reaches?:string }
const pin = ({lat,lng}:LngLat) => ({lat,lng})

// The request contains coordinates only. Never serialize a TripLocation's
// title, address or the rest of a booking alongside its pins.
function routeBody(route: Journey) {
  return JSON.stringify({
    dayId:route.dayId, from:pin(route.from), to:pin(route.to),
    onward:route.onward && pin(route.onward), mode:route.mode, departAt:route.departAt,
  })
}

export function useRouteCheck({trip,token,online}:Access, journey?:Journey, label = "Check route") {
  const body = journey && routeBody(journey)
  const key = useMemo(()=>online && body ? {id:trip.id,body} : undefined,[online,trip.id,body])
  const controller = useRef<AbortController | null>(null)
  const [answer,setAnswer] = useState<{key:NonNullable<typeof key>;pending?:boolean;route?:Result}>()
  useEffect(()=>()=>controller.current?.abort(),[key])
  const state = answer?.key === key ? answer : undefined
  useEffect(()=>{
    if (!state?.route) return
    const timer = setTimeout(()=>setAnswer(undefined), journey?.mode === "transit" ? 60_000 : 300_000)
    return ()=>clearTimeout(timer)
  },[state,journey?.mode])
  async function check() {
    if (!key || !body) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setAnswer({key,pending:true})
    try {
      const { route } = await runPromise(requestJson<{route:Result|null}>(token,
        "/api/trips/"+encodeURIComponent(trip.id)+"/route-check",
        {method:"POST",body,signal:request.signal,cache:"no-store"},
        {timeoutMs:12_000, timeoutMessage:"Directions timed out."}))
      if (!request.signal.aborted) setAnswer({key,route:route ?? undefined})
    } catch {
      if (!request.signal.aborted) setAnswer({key})
    }
  }
  const link = journey && directionsLink({ origin:journey.from, destination:journey.onward ?? journey.to,
    waypoints:journey.onward ? [journey.to] : undefined, mode:journey.mode })
  const result = state?.route
  const controls = journey ? <div className="voy-route-check ph-no-capture">
    <div className="voy-row">
      {online && <Choice disabled={state?.pending} onClick={()=>void check()}><MapPinned size={16} aria-hidden/>
        {state?.pending ? "Checking…" : result ? "Refresh route" : label}</Choice>}
      {link && <a {...sx(a.focusable,"voy-choice")} href={link.href} target="_blank" rel="noreferrer">Directions ↗</a>}
    </div>
    <div role="status">
      {result ? <>
        <p>Google Maps · {result.km} km · {result.minutes} min {journey.mode === "walk" ? "walking" : "by transit"}
          {result.reaches && " · Arrive around "+result.reaches}</p>
        {!!result.steps?.length && <details><summary {...sx(a.focusable)}>Transit steps</summary>
          <ol>{result.steps.map((step,i)=><li key={i}>{step}</li>)}</ol></details>}
      </> : state && !state.pending && <p>Route unavailable. Check directions in Maps.</p>}
    </div>
  </div> : null
  return { result, controls, pending: !!state?.pending }
}
