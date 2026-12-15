import { Pace } from "./Pace"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { ChartNoAxesGantt, LayoutGrid, ArrowUpRight, MapPin, Plus, Search, X } from "lucide-react"
import { ItemIcon } from "../ItemIcon"
import { formatClock, formatTripDate, plural, todayIsoIn } from "../meta"
import { isLocated, splitDay } from "../map/geo"
import type { Trip } from "../types"
import { Postcard } from "./Postcard"

interface Props {
  trip: Trip
  basePath: string
  canAdd: boolean
  onLocate: (id: string) => void
  weather: (dayId: string) => ReactNode
}

/** The overview doubles as a cross-day search. Keep each match in its day's
 * context, including stops without a pin or a scheduled time. */
export function Journey({ trip, basePath, canAdd, onLocate, weather }: Props) {
  const [query, setQuery] = useState("")
  const [pace, setPace] = useState(false)
  const term = query.trim().toLowerCase()
  const today = todayIsoIn(trip.timezone)
  const days = trip.days.flatMap((day, index) => {
    const date = formatTripDate(day.date, trip.timezone, { weekday: "long", month: "long" })
    const all = [date, day.city, day.title, day.date, `Day ${index + 1}`].join(" ").toLowerCase().includes(term)
    const { planned, parked } = splitDay(day)
    const stops = [...planned, ...parked].filter(item => item.kind !== "section" && (all ||
      [item.title, item.location?.name, item.location?.address, item.notes, item.time].join(" ").toLowerCase().includes(term)))
    if (!all && !stops.length) return []
    return [{ day, date, index, stops, parked }]
  })
  return (
    <section className="orbit-journey" aria-labelledby="days-title">
      <div className="orbit-heading">
        <h2 id="days-title">Day by day</h2>
        <button {...sx(a.focusable, "orbit-pace-switch")} type="button" aria-pressed={pace} onClick={() => setPace(!pace)}>
          {pace ? <LayoutGrid size={17} aria-hidden /> : <ChartNoAxesGantt size={17} aria-hidden />}
          {pace ? "Day cards" : "Compare pace"}
        </button>
        <label>
          <Search size={16} aria-hidden />
          <input {...sx(a.focusable)} type="search" value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Find a day or stop" aria-label="Find a day or stop" />
        </label>
      </div>
      {term && (
        <div className="orbit-results">
          <span role="status">{days.length ? plural(days.length, "matching day") : "No days or stops found"}</span>
          <button {...sx(a.focusable)} type="button" onClick={() => setQuery("")}><X size={14} aria-hidden /> Clear search</button>
        </div>
      )}
      {pace ? <Pace days={days} basePath={basePath} /> : (
        <nav aria-label="Days" className="orbit-days">
          {days.map(({ day, date, index, stops, parked }) => {
            const path = `${basePath}/day/${day.id}`
            const now = day.date === today
            return (
              <article key={day.id} data-current={now || undefined}>
                <Link className="orbit-day-cover" to={path}
                  aria-label={`Day ${index + 1}, ${date}${now ? ", today" : ""}, ${plural(day.items.length, "item")}`}>
                  <Postcard seed={trip.id} edition={index + 1} />
                  <span>{now ? "Today" : `Day ${String(index + 1).padStart(2, "0")}`} · {date}</span>
                  <h3>{day.title || day.city || `Day ${index + 1}`}</h3>
                  <ArrowUpRight size={20} aria-hidden />
                </Link>
                <div className="orbit-day-meta">
                  <span>{[day.city, plural(stops.length, term ? "result" : "plan")].filter(Boolean).join(" · ")}</span>
                  {weather(day.id)}
                </div>
                {!stops.length && <p>Open day</p>}
                {stops.map(item => (
                  <div key={item.id} className="orbit-stop">
                    <Link to={path + "#stop-" + encodeURIComponent(item.id)}>
                      <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={16} aria-hidden />
                      <span>
                        <small>{item.status === "completed" && "Done · "}{item.status === "skipped" ? "Skipped" : parked.includes(item) ? "To schedule" : item.time ? formatClock(item.time) : "Anytime"}</small>
                        {item.title || item.location?.name || item.notes || "Untitled stop"}
                      </span>
                    </Link>
                    {isLocated(item) && (
                      <button {...sx(a.focusable)} type="button" aria-label={`Show ${item.title || item.location.name} on map`} onClick={() => onLocate(item.id)}>
                        <MapPin size={16} aria-hidden />
                      </button>
                    )}
                  </div>
                ))}
                {canAdd && (
                  <Link to={path} state={{ compose: true }} className="orbit-add" aria-label={`Add to day ${index + 1}`}>
                    <Plus size={16} aria-hidden /> Add a stop
                  </Link>
                )}
              </article>
            )
          })}
        </nav>
      )}
    </section>
  )
}
