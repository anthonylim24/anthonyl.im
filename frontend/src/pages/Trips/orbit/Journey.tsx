import { Pace } from "./Pace"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { ArrowRight, ChartNoAxesGantt, Check, LayoutGrid, MapPin, Plus, Search, X } from "lucide-react"
import { ItemIcon } from "../ItemIcon"
import { formatClock, formatTripDate, plural, todayIsoIn } from "../meta"
import { isLocated, splitDay } from "../map/geo"
import { travelBetween } from "../live/liveTrip"
import type { Trip } from "../types"
import "./plan.css"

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
    // Filtered results can skip intervening places. Only show estimates
    // between adjacent scheduled places on the unfiltered route.
    const legs = stops.map((item, i) => {
      const previous = stops[i - 1]
      if (term || previous?.kind !== "place" || item.kind !== "place" || parked.includes(item) ||
          previous.status === "skipped" || item.status === "skipped") return null
      return travelBetween(previous, item)
    })
    return [{ day, date, index, stops, parked, legs }]
  })
  return (
    <section className="orbit-plan" aria-labelledby="days-title">
      <div className="plan-heading">
        <h2 id="days-title">Day by day</h2>
        <button {...sx(a.focusable)} type="button" aria-pressed={pace} onClick={() => setPace(!pace)}>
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
        <div className="plan-results">
          <span role="status">{days.length ? plural(days.length, "matching day") : "No days or stops found"}</span>
          <button {...sx(a.focusable)} type="button" onClick={() => setQuery("")}><X size={14} aria-hidden /> Clear search</button>
        </div>
      )}
      {pace ? <Pace days={days} basePath={basePath} /> : (
        <nav aria-label="Days" className="plan-days">
          {days.map(({ day, date, index, stops, parked, legs }) => {
            const path = `${basePath}/day/${day.id}`
            const now = day.date === today
            return (
              <article key={day.id}>
                <Link className="plan-sign" to={path}
                  aria-label={`Day ${index + 1}, ${date}${now ? ", today" : ""}, ${plural(day.items.length, "item")}`}>
                  <div>
                    <small>{now && <strong>Today / </strong>}{date}</small>
                    <h3>{day.title || day.city || `Day ${index + 1}`}</h3>
                  </div>
                  <span className="plan-number" aria-hidden>{String(index + 1).padStart(2, "0")}</span>
                  <ArrowRight size={32} strokeWidth={3} aria-hidden />
                </Link>
                {stops.length > 0 && (
                  <ol className="plan-line">
                    {stops.map((item, position) => (
                      <li key={item.id}>
                        {legs[position] && <span className="plan-leg">≈ {legs[position].label}</span>}
                        {position === 1 && stops.length > 2 && (
                          <svg className="plan-bend" aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
                            <path d="M0 0C0 45 100 55 100 100" />
                            <path d="M0 0H34C46 0 54 100 66 100H100" />
                          </svg>
                        )}
                        <Link to={path + "#stop-" + encodeURIComponent(item.id)}>
                          <span className="plan-station" aria-hidden>
                            {item.status === "completed" ? <Check size={18} /> : (
                              <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={18} />
                            )}
                          </span>
                          <small>{item.status === "completed" && "Done · "}{item.status === "skipped" ? "Skipped" : parked.includes(item) ? "To schedule" : item.time ? formatClock(item.time) : "Anytime"}</small>
                          <span className="plan-name">
                            {item.title || item.location?.name || item.notes || "Untitled stop"}
                          </span>
                        </Link>
                        {isLocated(item) && (
                          <button {...sx(a.focusable)} type="button" aria-label={`Show ${item.title || item.location.name} on map`} onClick={() => onLocate(item.id)}>
                            <MapPin size={17} aria-hidden />
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
                <footer>
                  <span>
                    {[day.city, plural(stops.length, term ? "result" : "plan")].filter(Boolean).join(" · ")}
                    {!stops.length && <> · <span>Open day</span></>}
                  </span>
                  {weather(day.id)}
                  {canAdd && (
                    <Link to={path} state={{ compose: true }} aria-label={`Add to day ${index + 1}`}>
                      <Plus size={16} aria-hidden /> Add a stop
                    </Link>
                  )}
                </footer>
              </article>
            )
          })}
        </nav>
      )}
    </section>
  )
}
