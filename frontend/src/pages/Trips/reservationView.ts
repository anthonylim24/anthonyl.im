const WALK_MPS = 1.35

/** A distance as figure and unit, so a stat can set the unit apart: 700 m, 1.2 km, 12 km. */
export function distanceParts(meters: number): { value: string; unit: "m" | "km" } {
  if (meters < 1000) return { value: String(Math.round(meters / 10) * 10), unit: "m" }
  const km = meters / 1000
  return { value: km < 10 ? km.toFixed(1) : String(Math.round(km)), unit: "km" }
}

export function formatDistance(meters: number): string {
  const { value, unit } = distanceParts(meters)
  return `${value} ${unit}`
}

/** The overview's Walking figure: "–" until the trip walks more than 500 m. */
export function walkingStat(meters: number): { value: string; unit: string } {
  return meters > 500 ? distanceParts(meters) : { value: "–", unit: "" }
}

export function formatWalkMinutes(meters: number): string {
  const minutes = Math.max(1, Math.round(meters / WALK_MPS / 60))
  if (minutes < 60) return `${minutes} min walk`
  const hours = Math.floor(minutes / 60)
  const rem = minutes % 60
  return rem === 0 ? `${hours}h walk` : `${hours}h ${rem}m walk`
}
