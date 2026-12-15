import { distanceMeters } from "../../map/geo"

export interface Fix {
  lat: number
  lng: number
  accuracy: number
  at: number
  start: boolean
}

export const LIMIT = 2000
export const MAX_ACCURACY = 60

export function validFix(p: Fix) {
  return !!p && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180 &&
    Number.isFinite(p.accuracy) && p.accuracy > 0 && p.accuracy <= MAX_ACCURACY &&
    Number.isFinite(p.at) && p.at > 0 && p.at < 8640000000000000 && typeof p.start === "boolean"
}

// Record movement, not drift. Never draw a connection through a pause or
// across a long signal loss. Discard jumps faster than ordinary ground travel.
export function acceptFix(previous: Fix | undefined, candidate: Fix, now: number) {
  if (!validFix(candidate) || now - candidate.at > 30_000 || candidate.at > now + 2000) return
  if (!previous) return { ...candidate, start: true }
  const elapsed = (candidate.at - previous.at) / 1000
  if (elapsed <= 0) return
  if (candidate.start || elapsed > 600) return { ...candidate, start: true }
  const distance = distanceMeters(previous, candidate)
  if (elapsed < 10 || distance < Math.max(12, previous.accuracy, candidate.accuracy) || distance / elapsed > 110) return
  return candidate
}

// A north-up diagram built entirely from the samples. No map tiles, external
// routing, place lookups or precise coordinate labels.
export function project(fixes: Fix[]) {
  const cos = Math.max(0.001, Math.cos((fixes[0]?.lat ?? 0) * Math.PI / 180))
  let lon = fixes[0]?.lng ?? 0
  let metres = 0
  let seconds = 0
  const points = fixes.map((p, i) => {
    lon = p.lng + Math.round((lon - p.lng) / 360) * 360
    const prev = fixes[i - 1]
    if (prev && !p.start) {
      metres += distanceMeters(prev, p)
      seconds += (p.at - prev.at) / 1000
    }
    return { x: lon * cos, y: -p.lat, metres, seconds, start: p.start || !prev }
  })
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const left = Math.min(...xs), right = Math.max(...xs)
  const top = Math.min(...ys), bottom = Math.max(...ys)
  const scale = Math.min(500 / Math.max(0.0001, right - left), 260 / Math.max(0.0001, bottom - top))
  return points.map(p => ({
    ...p,
    x: +(300 + (p.x - (left + right) / 2) * scale).toFixed(2),
    y: +(170 + (p.y - (top + bottom) / 2) * scale).toFixed(2),
  }))
}
