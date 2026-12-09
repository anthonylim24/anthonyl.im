// Date labels for the range field, kept apart so DateRange.tsx exports
// components only (Fast Refresh).

const utc = (iso: string) => new Date(`${iso}T12:00:00Z`)

/** A UTC calendar date in US English. */
export const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  utc(iso).toLocaleDateString("en-US", { timeZone: "UTC", ...opts })

/** "Fri, Dec 4 → Tue, Dec 8", or one day when start and end match. */
export function formatRangeLong(start: string, end: string): string {
  const day = (iso: string) => fmt(iso, { weekday: "short", month: "short", day: "numeric" })
  return start === end ? day(start) : `${day(start)} → ${day(end)}`
}
