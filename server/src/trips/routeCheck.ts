import { z } from "zod"
import type { RoutesLookup } from "./conciergeTools"

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
export const routeCheck = z.object({
  from: point,
  to: point,
  mode: z.enum(["walk", "transit"]),
  // A detour includes the walk back to the itinerary.
  onward: point.optional(),
  departAt: z.number().int().min(0).max(8640000000000000).optional(),
  dayId: z.string().max(256),
}).strict().refine(x => !x.onward || x.mode === "walk")

export async function checkJourney(input: z.infer<typeof routeCheck>, lookup: RoutesLookup, timeZone: string, signal: AbortSignal) {
  const { from, to, onward, mode, departAt } = input
  // Never display a current transit timetable for an unsupported past trip.
  if (mode === "transit" && departAt != null && departAt <= Date.now() - 6 * 86_400_000) return null
  const legs = await Promise.all([
    lookup({ from, to, mode, timeZone, signal, departAt: departAt != null ? new Date(departAt) : null }),
    ...(onward ? [lookup({ from: to, to: onward, mode, timeZone, signal })] : []),
  ])
  let minutes = 0
  let km = 0
  for (const leg of legs) {
    if (!leg || !Number.isFinite(leg.minutes) || leg.minutes <= 0 || !Number.isFinite(leg.km) || leg.km < 0) return null
    minutes += Math.ceil(leg.minutes)
    km += leg.km
  }
  return { minutes, km: Math.round(km * 10) / 10, steps: legs[0]?.steps, reaches: legs[0]?.reaches }
}
