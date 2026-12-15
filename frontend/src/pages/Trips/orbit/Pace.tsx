import { Link } from "react-router-dom"
import { ArrowUpRight, TriangleAlert } from "lucide-react"
import { clockLabel, layoutDay, leaveAt } from "../timeline/timeline"
import { formatMinutes } from "../timeline/travel"
import { plural } from "../meta"
import type { TripDay } from "../types"

interface Row {
  day: TripDay
  date: string
  index: number
}

/** One local-time scale for the whole trip. Beyond-midnight stops extend
 * the scale for every row so the columns continue to line up. */
export function Pace({ days, basePath }: { days: Row[]; basePath: string }) {
  const rows = days.map(row => ({ ...row, layout: layoutDay(row.day) }))
  const lastMinute = rows.reduce((end, { layout }) =>
    layout.blocks.reduce((max, block) => Math.max(max, block.end), end), 1440)
  const hours = Math.ceil(lastMinute / 360) * 6
  const width = hours * 60
  const ticks = Array.from({ length: hours / 6 }, (_, i) => i * 6)
  return (
    <div className="plan-pace">
      <p>Local time for each day. Stripes show estimated durations. Gaps allow for estimated travel between pinned stops.</p>
      <nav aria-label="Days">
        {rows.map(({ day, index, date, layout }) => {
          const path = `${basePath}/day/${day.id}`
          const blocks = layout.blocks.filter(b => b.outcome !== "skipped")
          const gap = layout.gaps.reduce<typeof layout.gaps[number] | null>((best, g) => g.free > (best?.free ?? 14) ? g : best, null)
          const first = blocks[0]
          const last = blocks.reduce((n, block) => Math.max(n, block.end), 0)
          const conflict = layout.conflicts[0]
          return (
            <Link key={day.id} to={path} aria-label={`Day ${index + 1}, ${date}, ${plural(day.items.length, "item")}`}>
              <div className="plan-pace-day">
                <span className="plan-number" aria-hidden>{String(index + 1).padStart(2, "0")}</span>
                <div>
                  <small>{date}</small>
                  <h3>{day.title || day.city || `Day ${index + 1}`} <ArrowUpRight size={16} aria-hidden /></h3>
                </div>
              </div>
              <div>
                <div className="plan-scale" aria-hidden>
                  {ticks.map(hour => <span key={hour}>{hour >= 24 ? "+" : ""}{String(hour % 24).padStart(2, "0")}</span>)}
                </div>
                <svg viewBox={`0 0 ${width} 24`} preserveAspectRatio="none" aria-hidden>
                  {ticks.map(hour => <path key={hour} d={`M${hour * 60} 0v24`} stroke="currentColor" strokeOpacity=".35" strokeWidth="3" />)}
                  {blocks.map(block => (
                    <rect key={block.itemId} x={block.start} y={24 * block.lane / block.lanes}
                      width={Math.max(6, block.end - block.start)} height={24 / block.lanes} rx={2}
                      fill={block.estimated ? "url(#orbit-estimate)" : "var(--orbit-path)"} />
                  ))}
                </svg>
                <small>
                  {first ? [clockLabel(first.start), clockLabel(last) + (last >= 1440 ? " (+1)" : "")].join(" – ") : "No timed stops"}
                  {layout.untimed.length > 0 && ` · ${layout.untimed.length} untimed`}
                </small>
              </div>
              <div className="plan-gap">
                {conflict ? (
                  <strong><TriangleAlert size={16} aria-hidden /> {conflict.detail}</strong>
                ) : gap ? (
                  <><strong>~{formatMinutes(gap.free)} free</strong><small>{clockLabel(gap.from)} – {clockLabel(leaveAt(gap))}</small></>
                ) : (
                  <strong>{plural(blocks.length, "timed stop")}</strong>
                )}
              </div>
            </Link>
          )
        })}
      </nav>
      <svg width="0" height="0" aria-hidden>
        <defs>
          <pattern id="orbit-estimate" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
            <rect width="7" height="12" fill="var(--orbit-path)" />
          </pattern>
        </defs>
      </svg>
    </div>
  )
}
