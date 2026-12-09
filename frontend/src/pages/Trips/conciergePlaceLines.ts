import type { ConciergePlace } from "../../lib/conciergeGrounding"

/** "9 min walk from MAAT", or a distance once it stops being a walk. */
export function walkLine(walk: NonNullable<ConciergePlace["walk"]>): string {
  const from = walk.from === "you" ? "you" : walk.from
  if (walk.meters > 2500) return `${(walk.meters / 1000).toFixed(1)} km from ${from}`
  return `${walk.minutes} min walk from ${from}`
}

/** "Open Fri 12:00–22:30" / "Closed Sun" / "Fri 12:00–22:30". */
export function hoursLine(place: ConciergePlace): { text: string; state: "open" | "closed" | "unknown" } | null {
  if (!place.hours) return null
  const day = place.hoursDay ? `${place.hoursDay} ` : ""
  if (/^closed$/i.test(place.hours)) return { text: `Closed ${place.hoursDay ?? "that day"}`, state: "closed" }
  if (place.open === false) return { text: `Closed at ${place.time ?? "that time"} · ${day}${place.hours}`, state: "closed" }
  if (place.open === true) return { text: `Open ${day}${place.hours.replace(/^Open /, "")}`, state: "open" }
  return { text: `${day}${place.hours}`, state: "unknown" }
}
