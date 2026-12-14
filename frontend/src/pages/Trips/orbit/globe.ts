import { sun } from "./sun"
import encoded from "./land.txt?raw"
import type { LngLat } from "../map/geo"
import type { TripSummary } from "../types"

// Natural Earth 110m via world-atlas. One bit per half-degree cell, south to north.
const land = atob(encoded)
type Vector = [number, number, number]
export function locationOf(trip: TripSummary): LngLat | undefined {
  const first = trip.points?.[0]
  return trip.center ?? (first && { lng: first[0], lat: first[1] })
}

// Orthographic projection. Precompute positions for a regular, equal-spaced dot mesh.
const rad = Math.PI / 180
const mesh: Vector[] = []
for (let lat = -89; lat < 90; lat += 0.82) {
  const c = Math.cos(lat * rad)
  for (let lon = -180; lon < 180; lon += 0.82 / c) {
    const bit = Math.floor((lat + 90) * 2) * 720 + Math.floor((lon + 180) * 2)
    if (land.charCodeAt(bit >> 3) & (128 >> bit % 8))
      mesh.push([Math.sin(lon * rad) * c, Math.sin(lat * rad), Math.cos(lon * rad) * c])
  }
}
export function paint(ctx: CanvasRenderingContext2D, { lng: lon, lat }: LngLat, trips: TripSummary[], selected?: TripSummary) {
  const size = 1400,
    r = 611
  ctx.setTransform(1, 0, 0, 1, 700, 700)
  ctx.clearRect(-700, -700, size, size)
  const s = Math.sin(lon * rad),
    c = Math.cos(lon * rad),
    a = Math.sin(lat * rad),
    b = Math.cos(lat * rad)
  function project(x: number, y: number, z: number): Vector {
    const t = s * x + c * z
    return [(c * x - s * z) * r, (a * t - b * y) * r, b * t + a * y]
  }
  function point(lng: number, phi: number) {
    const f = Math.cos(phi * rad)
    return project(Math.sin(lng * rad) * f, Math.sin(phi * rad), Math.cos(lng * rad) * f)
  }
  function circle(x: number, y: number, radius: number, color: string | CanvasGradient) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  const gradient = ctx.createRadialGradient(-270, -350, 0, 0, 0, r)
  gradient.addColorStop(0, "#21476b")
  gradient.addColorStop(0.85, "#0c1e35")
  gradient.addColorStop(0.98, "#183d66")
  gradient.addColorStop(1, "#4e85ae")
  ctx.shadowBlur = 75
  ctx.shadowColor = "#3279c799"
  circle(0, 0, r, gradient)
  ctx.shadowBlur = 0
  ctx.lineWidth = 1.3
  ctx.strokeStyle = "#a8d8ff30"
  for (let i = -180; i < 180; i += 15) {
    ctx.beginPath()
    for (let j = -180; j <= 180; j += 2) {
      const [x, y, z] = Math.abs(i) <= 75 ? point(j, i) : [0, 0, -1]
      if (z > 0) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.stroke()
    ctx.beginPath()
    for (let j = -90; j <= 90; j += 2) {
      const [x, y, z] = point(i, j)
      if (z > 0) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.stroke()
  }
  const light = sun(Date.now())
  for (const v of mesh) {
    const [x, y, z] = project(...v)
    if (z < 0.025) continue
    const d = 2.8 + z * 1.8
    const incidence = v[0]*light[0]+v[1]*light[1]+v[2]*light[2]
    const day = Math.max(0, Math.min(1, incidence * 4 + .5))
    ctx.fillStyle = day > .5 ? "#cdf0ff" : "#80abe4"
    ctx.globalAlpha = (.42 + day * .58) * Math.min(1, .5 + z * .52 - y / 1550)
    ctx.fillRect(x, y, d, d)
  }
  ctx.globalAlpha = 1
  // Connect consecutive trip centers. These are links in time, not flight records.
  const ordered = trips.slice().sort((a,b) => a.startDate.localeCompare(b.startDate))
  ctx.strokeStyle = "#ffcb86c0"
  ctx.lineWidth = 2.5
  ctx.setLineDash([8, 8])
  for (let i = 1; i < ordered.length; i++) {
    const start = locationOf(ordered[i-1]!)
    const end = locationOf(ordered[i]!)
    if (!start || !end) continue
    const [x,y,z] = point(start.lng,start.lat)
    const [u,v,w] = point(end.lng,end.lat)
    if (z <= 0 || w <= 0) continue
    ctx.beginPath()
    ctx.moveTo(x,y)
    ctx.quadraticCurveTo((x+u)/2,(y+v)/2 - .24*Math.hypot(x-u,y-v),u,v)
    ctx.stroke()
  }
  ctx.setLineDash([])
  // Draw only itinerary legs whose endpoints face the viewer.
  let previous: Vector | undefined
  ctx.lineWidth = 4
  ctx.strokeStyle = "#ffbf80"
  for (const [lng, lat] of selected?.points ?? []) {
    const next = point(lng, lat)
    if (previous && previous[2] > 0 && next[2] > 0) {
      const [x, y] = next
      const [u, v] = previous
      ctx.beginPath()
      ctx.moveTo(u, v)
      ctx.quadraticCurveTo((x + u) / 2, (y + v) / 2 - Math.hypot(x - u, y - v) * 0.22, x, y)
      ctx.stroke()
    }
    previous = next
  }
  const fontSize = Math.min(58, Math.max(26, (14 * size) / Math.max(ctx.canvas.clientWidth, 1)))
  const labels: { x: number; y: number; width: number }[] = []
  ctx.font = "600 " + fontSize + "px system-ui"
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  const visible: { id: string; x: number; y: number }[] = []
  for (const trip of [selected, ...trips]) {
    if (!trip) continue
    const pos = locationOf(trip)
    if (!pos) continue
    const [x, y, z] = point(pos.lng, pos.lat)
    if (z < 0.06 || visible.some((p) => Math.hypot(x - p.x, y - p.y) < 72)) continue
    visible.push({ id: trip.id, x, y })
    const active = trip === selected
    circle(x, y, 30, active ? "#ffa76377" : "#ffffff33")
    circle(x, y, 12, active ? "#ffac5e" : "white")
    const label = Array.from(trip.name)
    const title = label.length > 18 ? label.slice(0, 17).join("") + "…" : trip.name
    const width = ctx.measureText(title).width
    const top = y + 36
    if (Math.abs(x) + width / 2 > 690 || top + fontSize > 695) continue
    if (labels.some((l) => Math.abs(l.x - x) < (l.width + width) / 2 + 12 && Math.abs(l.y - top) < fontSize * 1.4)) continue
    labels.push({ x, y: top, width })
    ctx.strokeStyle = "#071426"
    ctx.lineWidth = fontSize * 0.22
    ctx.lineJoin = "round"
    ctx.strokeText(title, x, top)
    ctx.fillStyle = active ? "#ffd098" : "white"
    ctx.fillText(title, x, top)
  }
  return visible
}
