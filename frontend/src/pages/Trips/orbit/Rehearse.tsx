import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Moon, Pause, Play, Sun } from "lucide-react"
import { sx } from "@/styles/merge"
import { useReducedMotion } from "@/hooks/useReducedMotion"
import { a } from "../atlas.stylex"
import { dayZone, zonedEpoch } from "../dayClock"
import { dayPins, dayRoute, isLocated } from "../map/geo"
import { AtlasMap } from "../map/AtlasMap"
import { formatClock, addDays, formatTripDate } from "../meta"
import { FAHRENHEIT, forecastLine, formatTemp, weatherKind } from "../forecast"
import type { TripDay } from "../types"
import { useRouteCheck } from "./useRouteCheck"
import { Hours } from "./Hours"
import { Choice } from "./Tools"
import { solarAltitude } from "./sun"
import { dayLight, moment, schedule } from "./rehearsal"
import { type JourneyTools, displayTime } from "./voyage"
import "./rehearsal.css"

const MapFrame = memo(AtlasMap)
const clock = (t: number) => formatClock(displayTime(t)) + (t >= 1440 ? " +" + Math.floor(t / 1440) : "")
const plotY = (angle: number) => 52 - angle * .5
const position = (minute: number, limit: number) => 100 * minute / limit + "%"

function useSolarCurve(date:string, zone:string, lat:number|undefined, lng:number|undefined, limit:number) {
  return useMemo(() => lat != null && lng != null ? dayLight(date, zone, {lat,lng}, limit)
    .map(p => (400 * p.minute / limit).toFixed(2) + "," + plotY(p.angle).toFixed(2)).join(" ") : "", [date, zone, lat, lng, limit])
}

export function Rehearse({trip,day,forecast,token,online}: JourneyTools & { day: TripDay }) {
  const pins = useMemo(() => dayPins(day), [day])
  const routes = useMemo(() => [dayRoute(day)], [day])
  const timed = useMemo(() => schedule(day), [day])
  const limit = Math.max(1439, ...timed.map(s => s.end ?? s.t))
  const [cursor, seek] = useState(timed[0]?.t ?? 540)
  const minute = Math.min(cursor, limit)
  const [running, play] = useState(false)
  const reduced = useReducedMotion()
  const playing = running && !reduced && minute < limit
  const root = useRef<HTMLElement>(null)
  const gradient = "sky" + useId().replace(/[^a-z0-9]/gi, "")
  const { previous, next, active, travel, dot } = moment(timed, minute)
  const zone = dayZone(trip, day)
  const origin = pins.find(p => p.variant === "stop") ?? trip.center
  const curve = useSolarCurve(day.date,zone,origin?.lat,origin?.lng,limit)
  const from = previous?.item, to = next?.item
  const route = useRouteCheck({trip,token,online}, travel && from && to && isLocated(from) && isLocated(to) &&
    (travel.mode === "walk" || previous.end != null)
    ? { dayId:day.id, from:from.location, to:to.location, mode:travel.mode,
        departAt:travel.mode === "transit" && previous.end != null ? zonedEpoch(day.date,previous.end,zone) : undefined }
    : undefined)
  const gap = next && previous?.end != null ? Math.round((zonedEpoch(day.date,next.t,zone) - zonedEpoch(day.date,previous.end,zone))/60_000) : null
  const light = origin ? solarAltitude(zonedEpoch(day.date, minute, zone), origin.lat, origin.lng) : null
  const sky = minute < 1440 ? forecast.get(day.id) : undefined
  const hour = sky?.hours?.find(h => h.time.slice(0,2) === displayTime(minute).slice(0,2))
  const date = formatTripDate(addDays(day.date, Math.floor(minute / 1440)), zone)
  const advance = useCallback((to: number) => { play(false); seek(to) }, [])
  const jump = useCallback((id: string) => {
    const stop = timed.find(s => s.item.id === id)
    if (stop) advance(stop.t)
  }, [advance, timed])
  const back = timed.filter(s => s.t < minute).slice(-1)[0]
  const now = active[active.length - 1]
  const time = clock(minute)
  const target = now ?? next ?? previous

  useEffect(() => {
    if (!playing) return
    const step = Math.min(minute + 5, next?.t ?? limit, limit)
    const timer = setTimeout(() => {
      seek(step)
      if (step >= limit) play(false)
    }, previous?.t === minute ? 1450 : 128)
    return () => clearTimeout(timer)
  }, [playing, minute, previous, next, limit])

  useEffect(() => {
    const pause = () => { if (document.hidden || reduced) play(false) }
    pause()
    document.addEventListener("visibilitychange", pause)
    const watcher = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) play(false)
    })
    if (root.current) watcher?.observe(root.current)
    return () => { document.removeEventListener("visibilitychange", pause); watcher?.disconnect() }
  }, [reduced])

  return <>
    <section ref={root} className="voy-rehearsal orrery">
      <div className="voy-map">
        <MapFrame pins={pins} routes={routes} frameKey={day.id} restCenter={trip.center}
          activeId={target?.item.id} dots={dot ? [dot] : undefined} onSelect={jump} label="Itinerary rehearsal" flat/>
        {light !== null && <div className="voy-shade" style={{ opacity:Math.min(.46, Math.max(0,(10-light)/45)) }}/>}
        <span className="orrery-badge">{dot ? "Estimated walk" : "Plan preview"}</span>
      </div>
      <div className="voy-readout">
        <small>{date} · {zone}</small>
        <h3>{time}</h3>
        <div className="orrery-light">
          {light !== null && <span>{light < 0 ? <Moon size={17} aria-hidden/> : <Sun size={17} aria-hidden/>}
            {light < -6 ? "Night" : light < 0 ? "Twilight" : light < 6 ? "Low sun" : "Daylight"} · {Math.round(light)}°
          </span>}
          {hour ? <span>{weatherKind(hour.code).word} · {formatTemp(hour.tempC, FAHRENHEIT)}{FAHRENHEIT ? "F" : "C"} · {hour.rainChance}% precipitation</span>
            : sky && <span>Daily · {forecastLine(sky, FAHRENHEIT)}</span>}
        </div>
        <label className="orrery-clock">
          <svg viewBox="0 0 400 112" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".42"/>
                <stop offset="1" stopColor="currentColor" stopOpacity="0"/>
              </linearGradient>
            </defs>
            <path d="M0 52 H400" stroke="currentColor" strokeOpacity=".38" strokeDasharray="3 5"/>
            {Array.from({length:Math.floor(limit/60)+1}, (_,i) =>
              <path key={i} d={`M${400*i*60/limit} 102v${i%3 ? 4 : 9}`} stroke="currentColor" strokeOpacity=".65"/>)}
            {curve && <>
              <polygon points={"0,100 "+curve+" 400,100"} fill={"url(#"+gradient+")"}/>
              <polyline points={curve} stroke="currentColor" fill="none" strokeWidth="1.8"/>
            </>}
            {timed.map(({item,t,end}) => <rect key={item.id} x={400*t/limit} y={92}
              width={Math.max(2,400*((end ?? t)-t)/limit)} height={6} rx={2} fill="currentColor"/>)}
          </svg>
          <span className="orrery-hand" style={{ left:position(minute,limit) }}>
            <i style={{top: position(light === null ? 95 : plotY(light),112)}}/>
          </span>
          <input {...sx(a.focusable)} type="range" aria-label="Time travel" min={0} max={limit} step={1} value={minute}
            aria-valuetext={time} onChange={e => advance(Number(e.target.value))} onPointerDown={() => play(false)}/>
        </label>
        <div className="orrery-scale" aria-hidden>
          {[0, .25, .5, .75, 1].map(k => <span key={k}>{displayTime(Math.round(limit*k))}</span>)}
        </div>
        <div className="orrery-transport">
          <Choice title="Previous timed stop" disabled={!back} onClick={() => back && advance(back.t)}><ChevronLeft aria-hidden/></Choice>
          {!reduced && <Choice onClick={() => {
            if (minute === limit) seek(0)
            play(!playing)
          }}>{playing ? <Pause size={16} aria-hidden/> : <Play size={16} aria-hidden/>}{playing ? "Pause" : "Play day"}</Choice>}
          <Choice title="Next timed stop" disabled={!next} onClick={() => next && advance(next.t)}><ChevronRight aria-hidden/></Choice>
        </div>
        <div className="orrery-stop" aria-live={playing ? "off" : "polite"}>
          <small>{active.length > 1 ? "Overlapping stops" : now ? "Scheduled" : dot ? "Estimated walk" : previous && previous.end === null ? "Last start · end unknown" : "Unscheduled time"}</small>
          <h4>{now ? active.map(s => s.item.title).join(" · ") : dot ? "Toward "+next?.item.title :
            previous && previous.end === null ? previous.item.title : next ? "Until "+clock(next.t) : "No more timed stops"}</h4>
          {next && <p>Next · {clock(next.t)} · {next.item.title}</p>}
          {travel && <p>{route.result ? "From " : "Estimated "+travel.label+" from "}{travel.from.title}{gap != null && " · "+Math.max(0,gap)+" min available"}</p>}
          {travel && gap != null && gap < (route.result?.minutes ?? travel.minutes) && <p className="voy-warning">Allow more travel time before {next?.item.title}.</p>}
          {!playing && route.controls}
          {!playing && online && target?.item.kind === "place" && <Hours item={target.item} token={token}/>}
        </div>
      </div>
    </section>
    <p>Drag the timeline or use arrow keys. The bars show scheduled stops.{origin && " The curve estimates sun height at "+("title" in origin ? origin.title : "the trip center")+"."} Walking dots are straight-line estimates. Verify opening hours and transit.</p>
    <div className="voy-row">{timed.map(({item,t}) => <Choice key={item.id} active={active.some(s => s.item.id === item.id)}
      onClick={() => advance(t)}>{clock(t)} · {item.title}</Choice>)}</div>
  </>
}
