import { useRef, type PointerEvent } from "react"
import { Moon, Sunset } from "lucide-react"
import { ItemIcon } from "../ItemIcon"
import type { schedule } from "./rehearsal"
import { displayTime } from "./voyage"

const turn = 12 * 60
const degrees = (minute: number) => minute * 360 / turn
const trackRadius = 170

type Stops = ReturnType<typeof schedule>

interface DayDialProps {
  minute: number
  time: string
  limit: number
  timed: Stops
  active: Stops
  remaining: number | null
  light: number | null
  onSeek: (minute: number) => void
}

// Show the 12 hours nearest the hand. The same angle can refer to morning,
// evening or tomorrow, so always unwrap a pointer position around the cursor.
function readPointer(event: PointerEvent<HTMLDivElement>, minute: number, limit: number) {
  const box = event.currentTarget.getBoundingClientRect()
  const x = event.clientX - box.left - box.width / 2
  const y = event.clientY - box.top - box.height / 2
  if (Math.hypot(x, y) < box.width * .18) return minute
  const value = Math.atan2(x, -y) * turn / (2 * Math.PI)
  const nearest = value + Math.round((minute - value) / turn) * turn
  return Math.max(0, Math.min(limit, Math.round(nearest)))
}

function dialMarkers(timed: Stops, minute: number) {
  const markers: Stops = []
  const atStart = timed.some(stop => stop.t === minute)
  for (const stop of timed) {
    if (stop.t <= minute - turn / 2 || stop.t > minute + turn / 2) continue
    // Reserve the selected marker's space so a newly visible earlier stop
    // cannot unmount the button that received keyboard focus.
    if (atStart && stop.t < minute && minute - stop.t < 60) continue
    // At the smallest dial with icons an hour is still over 50px on the
    // ring. Keep that gap across the seam too. Every stop stays in the list.
    if (markers.length && (stop.t - markers[markers.length - 1].t < 60 || markers[0].t + turn - stop.t < 60)) continue
    markers.push(stop)
  }
  return markers
}

const ticks = Array.from({ length: 144 }, (_, index) => {
  const hour = index % 12 === 0
  return <path key={index} transform={`rotate(${index * 2.5})`}
    d={hour ? "M0 -196v14" : "M0 -196v6"} stroke="currentColor"
    strokeWidth={hour ? 1.6 : .8} opacity={hour ? 1 : .42}/>
})

export function DayDial({ minute, time, limit, timed, active, remaining, light, onSeek }: DayDialProps) {
  const tap = useRef<{ x: number; y: number } | null>(null)
  const start = minute - turn / 2
  const end = minute + turn / 2
  const markers = dialMarkers(timed, minute)
  // Bound the scale by this day's stops and the hand. Leave a break on
  // the opposite side where the clock would otherwise jump twelve hours.
  const firstHour = timed.length ? Math.floor(Math.min(minute, timed[0].t) / 60) : 0
  const lastHour = Math.ceil((timed.length ? Math.max(minute, ...timed.map(stop => stop.end ?? stop.t)) : limit) / 60)
  const SunIcon = light !== null && light < 0 ? Moon : Sunset
  const status = active.length ? "At this stop" : "Local time"
  return <div className="orrery-dial">
    <div className="orrery-face"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const stop = (event.target as Element).closest("button")?.dataset.minute
        tap.current = stop === undefined ? null : { x: event.clientX, y: event.clientY }
        onSeek(stop === undefined ? readPointer(event, minute, limit) : Number(stop))
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        // Keep a tap on the edge of a marker pinned to its exact start.
        if (tap.current && Math.hypot(event.clientX - tap.current.x, event.clientY - tap.current.y) < 6) return
        tap.current = null
        onSeek(readPointer(event, minute, limit))
      }}>
      <svg viewBox="-200 -200 400 400" aria-hidden>
        {ticks}
        <circle r={trackRadius} fill="none" stroke="currentColor" strokeOpacity=".17" strokeWidth="6"/>
        {timed.map(stop => {
          const from = Math.max(start, stop.t)
          const to = Math.min(end, stop.end ?? stop.t)
          if (to < from || to === start) return null
          return <circle key={stop.item.id} r={trackRadius} pathLength={turn}
            strokeDasharray={`${Math.max(1, to - from)} ${turn}`} transform={`rotate(${degrees(from) - 90})`}
            stroke={active.includes(stop) ? "var(--dial-signal)" : "currentColor"}
            strokeWidth="8" strokeLinecap="round" fill="none"/>
        })}
        <g transform={`rotate(${degrees(minute)})`} fill="var(--orbit-highlight)">
          <path d="M0 -96V-195" stroke="var(--orbit-highlight)" strokeWidth="3"/>
          <circle cy="-195" r="5"/>
        </g>
        {Array.from({ length: 11 }, (_, i) => {
          const hour = Math.floor(start / 60) + i + 1
          if (hour < firstHour || hour > lastHour || hour * 60 > limit) return null
          const angle = degrees(hour * 60)
          return <text key={hour} transform={`rotate(${angle}) translate(0 -118) rotate(${-angle})`}
            textAnchor="middle" dy=".34em">{hour % 24}</text>
        })}
      </svg>
      <div className="orrery-center">
        <span>{minute >= 1440 ? `Day +${Math.floor(minute / 1440)}` : status}</span>
        <h3 aria-label={time}>{displayTime(minute)}</h3>
        {remaining !== null && remaining > 0 && <span>{remaining} min left</span>}
        {light !== null && <SunIcon strokeWidth={1.2} aria-hidden/>}
      </div>
      {markers.map(stop => {
        const { item, t } = stop
        const angle = 2 * Math.PI * t / turn
        const title = "Jump to " + item.title + " · " + displayTime(t) + (t >= 1440 ? " +" + Math.floor(t / 1440) : "")
        return <button type="button" key={item.id} data-minute={t}
          aria-pressed={active.includes(stop)} aria-label={title} title={title} onClick={() => onSeek(t)}
          style={{ left: 50 + trackRadius / 4 * Math.sin(angle) + "%", top: 50 - trackRadius / 4 * Math.cos(angle) + "%" }}>
          <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type}
            strokeWidth={1.7} aria-hidden/>
        </button>
      })}
    </div>
    <p>Turn the dial{markers.length > 0 && <span> or tap a stop</span>}</p>
  </div>
}
