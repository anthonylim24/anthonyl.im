import { useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, ArrowRight, Globe2, Plus } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { formatCoord } from "../map/geo"
import { dayCount, formatRange, plural, tripTiming } from "../meta"
import type { TripSummary } from "../types"
import { locationOf, paint } from "./globe"
import { orbit as s } from "./orbit.stylex"
import "./explore.css"

interface Props {
  trips: TripSummary[]
  onDevice: boolean
  href: (trip: TripSummary) => string
}

const rest = { lng: -18, lat: 21 }

function entryNumber(index: number) {
  return String(index + 1).padStart(2, "0")
}

function Globe({ trips, selected, select }: { trips: TripSummary[]; selected?: TripSummary; select: (id: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const camera = useRef((selected && locationOf(selected)) ?? rest)
  const pick = useLatestCallback(select)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    const node = canvas.current
    const ctx = node?.getContext("2d")
    if (!node || !ctx) {
      setFallback(true)
      return
    }
    const target = selected && locationOf(selected)
    const from = camera.current
    const delta = (target?.lng ?? from.lng) - from.lng
    const turn = delta - 360 * Math.round(delta / 360)
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
    let frame = 0
    let pins: ReturnType<typeof paint> = []
    let start: { x: number; y: number; lng: number; lat: number } | undefined
    const draw = () => {
      pins = paint(ctx, camera.current, trips, selected)
    }
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null
    resize?.observe(node)
    const began = performance.now()
    const move = (now: number) => {
      const t = reduce.matches || document.hidden || !target ? 1 : Math.min(1, (now - began) / 150)
      const k = 1 - (1 - t) ** 3
      if (target) camera.current = { lng: from.lng + turn * k, lat: from.lat + (target.lat - from.lat) * k }
      draw()
      if (t < 1) frame = requestAnimationFrame(move)
    }
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return
      cancelAnimationFrame(frame)
      node.setPointerCapture(e.pointerId)
      start = { x: e.clientX, y: e.clientY, ...camera.current }
    }
    const drag = (e: PointerEvent) => {
      if (!start || !node.hasPointerCapture(e.pointerId)) return
      const scale = 160 / node.clientWidth
      camera.current = {
        lng: start.lng + (start.x - e.clientX) * scale,
        lat: Math.max(-90, Math.min(90, start.lat + (e.clientY - start.y) * scale)),
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(draw)
    }
    const up = (e: PointerEvent) => {
      if (!start || !node.hasPointerCapture(e.pointerId)) return
      const tap = Math.hypot(start.x - e.clientX, start.y - e.clientY) < 6
      start = undefined
      if (!tap) return
      const box = node.getBoundingClientRect()
      const scale = box.width / 1400
      const x = e.clientX - box.left - box.width / 2,
        y = e.clientY - box.top - box.height / 2
      const distance = (p: typeof pins[number]) => Math.hypot(x - p.x * scale, y - p.y * scale)
      const pin = pins.filter(p => distance(p) <= 22).sort((a,b) => distance(a)-distance(b))[0]
      if (pin) pick(pin.id)
    }
    const reset = () => {
      if (!target) return
      cancelAnimationFrame(frame)
      camera.current = target
      draw()
    }
    const rotate = (event: KeyboardEvent) => {
      const dx = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0
      const dy = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0
      if (!dx && !dy && event.key !== "Home") return
      event.preventDefault()
      if (event.key === "Home") return reset()
      cancelAnimationFrame(frame)
      camera.current = {lng: camera.current.lng + dx*15, lat: Math.max(-90, Math.min(90, camera.current.lat + dy*15))}
      draw()
    }
    node.addEventListener("keydown", rotate)
    node.addEventListener("dblclick", reset)
    if (target && (turn || target.lat !== from.lat)) move(began)
    else draw()
    node.addEventListener("pointerdown", down)
    node.addEventListener("pointermove", drag)
    node.addEventListener("pointerup", up)
    return () => {
      cancelAnimationFrame(frame)
      resize?.disconnect()
      node.removeEventListener("keydown", rotate)
      node.removeEventListener("dblclick", reset)
      node.removeEventListener("pointerdown", down)
      node.removeEventListener("pointermove", drag)
      node.removeEventListener("pointerup", up)
    }
  }, [selected, trips, pick])
  return fallback ? (
    <Globe2 {...sx(s.canvas)} strokeWidth={0.4} aria-hidden />
  ) : (
    <canvas
      ref={canvas}
      width={1400}
      height={1400}
      {...sx(s.canvas)}
      role="group"
      tabIndex={0}
      aria-label="Trip globe. Drag or use arrow keys to rotate. Home or double-click to recenter. Choose trips below."
    />
  )
}

function LocalTime({ zone }: { zone: string }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])
  let label: string
  try {
    const time = new Intl.DateTimeFormat("en", { timeZone: zone, hour: "2-digit", hourCycle: "h23", minute: "2-digit", timeZoneName: "short" })
    label = time.format(now)
  } catch {
    return null
  }
  return <time dateTime={now.toISOString()}>{label}</time>
}

export default function Orbit({ trips, onDevice, href }: Props) {
  const [id, setId] = useState<string | null>(null)
  const index = Math.max(
    0,
    trips.findIndex((t) => t.id === id),
  )
  const trip = trips[index]
  const chronological = useMemo(() => trips.slice().sort((a,b) => a.startDate.localeCompare(b.startDate)), [trips])
  const stamp = (iso:string) => {
    const date = new Date(iso+"T12:00:00Z")
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString("en",{month:"short",year:"numeric",timeZone:"UTC"}) : iso
  }
  const coord = trip && locationOf(trip)
  const timing = trip && tripTiming(trip)
  const traveling = timing?.phase === "now"
  const places = trip?.destinations.join(" · ")
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rail.current
    const button = el?.children[index] as HTMLElement | undefined
    if (!el || !button) return
    const left = button.offsetLeft
    if (left < el.scrollLeft || left + button.offsetWidth > el.scrollLeft + el.clientWidth)
      el.scrollLeft = left - (el.clientWidth - button.offsetWidth) / 2
  }, [index, trips])
  const step = (offset: number) => setId(trips[(index + offset + trips.length) % trips.length].id)
  return (
    <div className="orbit-explore">
      <div {...sx(s.stage, "orbit-globe")}>
        <div className="explore-entry">
          <div aria-live="polite" aria-atomic="true">
            {trip && timing && (
              <div className="explore-heading">
                <p>{timing.phase === "past" ? "Past trip" : timing.label}</p>
                <p className="explore-dates">
                  {formatRange(trip.startDate, trip.endDate)} · {plural(dayCount(trip.startDate, trip.endDate), "day")}
                  {!coord && " · No map location"}
                </p>
              </div>
            )}
            {trip ? (
              <h1 data-long={trip.name.length > 12 || undefined}>{trip.name}</h1>
            ) : (
              <h1>Where to <em>next?</em></h1>
            )}
            {places && !trip?.name.toLowerCase().split(" · ").includes(places.toLowerCase()) && <p className="explore-places">{places}</p>}
          </div>
          {trip && (
            <div className="explore-action">
              <LocalTime zone={trip.timezone} />
              <Link to={href(trip) + (traveling ? "?experience=go" : "")}>
                {traveling ? "Today’s briefing" : "View trip"} <ArrowRight size={26} aria-hidden />
              </Link>
            </div>
          )}
          {!trip && !onDevice && (
            <div className="explore-action">
              <Link to="/trips/new">
                Plan a trip <Plus size={24} aria-hidden />
              </Link>
            </div>
          )}
        </div>
        <div className="explore-plate">
          <Globe trips={chronological} selected={trip} select={setId} />
          {coord && <span className="explore-coordinate">{formatCoord(coord)}</span>}
          {trips.length > 1 && <span className="explore-bookmark" aria-hidden>{entryNumber(index)}</span>}
        </div>
      </div>
      {trip && trips.length > 1 && (
        <label className="voy-years">
          <time>{stamp(chronological[0]!.startDate)}</time>
          <input {...sx(a.focusable)} type="range" min={0} max={trips.length-1} value={chronological.indexOf(trip)}
            aria-label="Travel history" aria-valuetext={trip.name + " · " + trip.startDate}
            onChange={e => setId(chronological[Number(e.target.value)]!.id)} />
          <time>{stamp(chronological[chronological.length-1]!.startDate)}</time>
        </label>
      )}
      {trip && (
        <div {...sx(s.dock, "explore-contents")}>
          {trips.length > 1 && (
            <button type="button" aria-label="Previous trip" className="explore-turn" onClick={() => step(-1)}>
              <ArrowLeft size={21} aria-hidden />
            </button>
          )}
          <div ref={rail} {...sx(s.rail, "explore-rail")}>
            {trips.map((t, position) => (
              <button
                type="button"
                key={t.id}
                aria-pressed={trip === t}
                {...sx(s.item)}
                onClick={() => setId(t.id)}
              >
                <span aria-hidden className="explore-number">{entryNumber(position)}</span>
                <span {...sx(s.label)}>
                  <span {...sx(s.name)}>{t.name}</span>
                  <span {...sx(s.range)}>{formatRange(t.startDate, t.endDate)}</span>
                </span>
              </button>
            ))}
          </div>
          {trips.length > 1 && (
            <button type="button" aria-label="Next trip" className="explore-turn" onClick={() => step(1)}>
              <ArrowRight size={21} aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
