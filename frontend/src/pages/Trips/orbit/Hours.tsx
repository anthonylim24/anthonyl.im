import { useEffect, useRef, useState, useMemo } from "react"
import { Clock3 } from "lucide-react"
import { detailsTarget, loadPlaceDetails } from "../ideas/placeDetailsApi"
import type { ItineraryItem } from "../types"
import { Choice } from "./Tools"
import type { JourneyTools } from "./voyage"

export function Hours({item,token}:{item:ItineraryItem;token:JourneyTools["token"]}) {
  const target = detailsTarget(item)
  const id = target?.key
  const key = useMemo(()=>id ? {id} : undefined,[id])
  const [answer,setAnswer] = useState<{key:NonNullable<typeof key>;pending?:boolean;name?:string;hours?:string[]}>()
  const state = answer?.key === key ? answer : undefined
  const controller = useRef<AbortController|null>(null)
  useEffect(()=>()=>controller.current?.abort(),[key])
  if (!target || !key) return null
  async function load() {
    if (!target || !key) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setAnswer({key,pending:true})
    const details = await loadPlaceDetails(token,target,request.signal).catch(()=>null)
    if (!request.signal.aborted) setAnswer({key,name:details?.name,hours:details?.hours})
  }
  return <div className="voy-route-check">
    <Choice disabled={state?.pending} onClick={()=>state?.hours ? setAnswer(undefined) : void load()}>
      <Clock3 size={16} aria-hidden/>{state?.pending ? "Looking up hours…" : state?.hours ? "Hide hours" : "Check hours"}
    </Choice>
    <div role="status">{state && !state.pending && (state.hours ? <>
      <p>{state.name} · Regular hours from Google Maps. Holidays may differ.</p>
      <ul>{state.hours.map((h,i)=><li key={i}>{h}</li>)}</ul>
    </> : <p>Hours unavailable. Confirm with the venue.</p>)}</div>
  </div>
}
