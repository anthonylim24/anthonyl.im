import { useEffect, useRef, useState } from "react"
import { Radar } from "lucide-react"
import { sx } from "@/styles/merge"
import { HttpStatusError } from "@/effect/errors"
import { requestJson } from "@/effect/http"
import { runPromise } from "@/effect/runtime"
import { a } from "../../atlas.stylex"
import { validZone } from "../../dayClock"
import { AtlasMap } from "../../map/AtlasMap"
import type { GetToken } from "../../tripsApi"
import { Choice } from "../Tools"
import { flightNumber, inLiveWindow, type Airport, type FlightSnapshot, type TrackingResult } from "../../../../../../server/src/trips/flights/contract"
import "./flight.css"

type Props = {
  token:GetToken; online:boolean; tripId:string; dayId:string; itemId:string; date:string; number?:string
}

const message = {
  outside:"Live tracking opens near the scheduled departure date.",
  ambiguous:"More than one flight matches. Add airport codes to the booking to identify the leg.",
  missing:"No exact match for this flight and date. Check the airline or try again closer to departure.",
  disabled:"Live tracking is unavailable on this server.",
  quota:"The flight feed has reached its limit. Try again later.",
  error:"Flight status unavailable. Check the airline or try again.",
  changed:"This booking has changed. Save or reload the trip before tracking.",
}

function localTime(time:string|number, zone?:string) {
  return new Intl.DateTimeFormat(undefined,{
    timeZone:validZone(zone) ?? "UTC", day:"numeric", month:"short",hour:"numeric",minute:"2-digit",timeZoneName:"short",
  }).format(new Date(time))
}

function AirportTime({airport,label}:{airport:Airport;label:string}) {
  const time = airport.actual ?? airport.estimated ?? airport.scheduled
  return <div>
    <small>{label}</small>
    <strong>{airport.code}</strong>
    {time && <span>{airport.actual ? "Actual" : airport.estimated ? "Expected" : "Scheduled"}<br/>{localTime(time,airport.zone)}</span>}
    {airport.delay && <span className="voy-flight-delay">Delayed {airport.delay} min</span>}
    {airport.terminal && <span className="voy-flight-terminal">Terminal {airport.terminal}</span>}
    {airport.gate && <span className="voy-flight-gate">Gate {airport.gate}</span>}
  </div>
}

function Board({flight}:{flight:FlightSnapshot}) {
  const pos = flight.position
  return <>
    <div className="voy-flight-head">
      <strong>{flight.status === "active" ? "In progress" : flight.status === "cancelled" ? "Canceled" : flight.status}</strong>
      <span>Checked {localTime(flight.checked)}</span>
    </div>
    <div className="voy-flight-endpoints">
      <AirportTime airport={flight.departure} label="Departure"/>
      <AirportTime airport={flight.arrival} label="Arrival"/>
    </div>
    {pos ? <>
      <div className="voy-flight-map">
        <AtlasMap pins={[{lat:pos.lat,lng:pos.lng,id:"plane",variant:"dot",title:"Last reported position"}]}
          flat bare frameKey={pos.updated} label="Last reported aircraft position" maxZoom={5}/>
      </div>
      <span>Last position · {pos.lat.toFixed(2)}, {pos.lng.toFixed(2)} · {localTime(pos.updated)}</span>
    </> : flight.status==="active" && <span>Position not reported</span>}
  </>
}

function Feed({token,online,tripId,dayId,itemId,date,number}:Props) {
  const root = useRef<HTMLDivElement>(null)
  const [last,setLast] = useState<FlightSnapshot>()
  const [notice,setNotice] = useState("")
  const [attempt,retry] = useState(0)
  const [busy,loading] = useState(false)
  const terminal = last?.status==="cancelled" || last?.status==="landed"

  useEffect(()=>{
    if (!online || terminal) return
    let inView=typeof IntersectionObserver==="undefined"
    let request:AbortController|undefined
    let timer:number|undefined
    let next=0
    let stopped=false
    const pause=()=>{
      clearTimeout(timer)
      request?.abort()
      request=undefined
    }
    const update=()=>{
      if (!inView || document.hidden) { pause(); return }
      if (stopped || request) return
      clearTimeout(timer)
      if (next>Date.now()) {timer=window.setTimeout(update,next-Date.now()); return}
      if (!inLiveWindow(date)) {setNotice(message.outside);return}
      const ctrl = new AbortController()
      request=ctrl
      loading(true)
      setNotice("")
      void runPromise(requestJson<TrackingResult>(token, "/api/trips/"+encodeURIComponent(tripId)+"/flight-status", {
        method:"POST",signal:ctrl.signal,body:JSON.stringify({dayId,itemId,date,number}),
      },{timeoutMs:11_000,timeoutMessage:"Flight check timed out"})).then(result=>{
        if (ctrl.signal.aborted) return
        if ("flight" in result) setLast(result.flight)
        else {
          setNotice(message[result.reason])
          stopped=true
        }
      }).catch((error:unknown)=>{
        if (ctrl.signal.aborted) return
        const status=error instanceof HttpStatusError ? error.status : 0
        setNotice(status===429 ? message.quota : status===409 ? message.changed : message.error)
        stopped=true
      }).finally(()=>{
        if (ctrl.signal.aborted) return
        loading(false)
        request=undefined
        next=Date.now()+120_000
        if (!stopped) timer=window.setTimeout(update,120_000)
      })
    }
    const observer=typeof IntersectionObserver==="undefined" ? null : new IntersectionObserver(([entry])=>{
      inView=!!entry?.isIntersecting
      update()
    })
    if (root.current) observer?.observe(root.current)
    document.addEventListener("visibilitychange",update)
    update()
    return ()=>{pause();observer?.disconnect();document.removeEventListener("visibilitychange",update)}
  },[token,online,tripId,dayId,itemId,date,number,attempt,terminal])

  return <div className="voy-flight-feed" ref={root}>
    <div role="status">
      {!online ? "Offline. Updates paused." : notice || (busy ? "Checking flight…" : !terminal ? "Updates every 2 min while visible" : "Tracking finished")}
    </div>
    {last && <Board flight={last}/>}
    {online && notice && <Choice onClick={()=>retry(n=>n+1)}>Retry flight check</Choice>}
    <p>Aviationstack · Updates can lag. Confirm changes with your airline.</p>
  </div>
}

export function FlightTracker(props:Props) {
  const [tracking,toggle] = useState(false)
  const number = flightNumber(props.number)
  if (!number) return <p>Add a flight number like UA 123 to check its status.</p>
  const url="https://www.google.com/search?q="+encodeURIComponent(number+" flight status "+props.date)
  return <section className="voy-flight ph-no-capture" aria-label={"Flight "+number}>
    <small>{number} · Flight status</small>
    {tracking ? <>
      <Feed {...props} number={number}/>
      <Choice onClick={()=>toggle(false)}>Stop tracking</Choice>
    </> : inLiveWindow(props.date) ? <>
      <p>Tracking sends only {number} to Aviationstack.</p>
      <Choice disabled={!props.online} onClick={()=>toggle(true)}><Radar size={16} aria-hidden/>Track flight</Choice>
    </> : <p>{message.outside}</p>}
    <a {...sx(a.focusable,"voy-choice")} href={url} target="_blank" rel="noreferrer">Search Google for flight status ↗</a>
  </section>
}
