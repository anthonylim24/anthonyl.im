/*
 * The vinyl sticker's geometry, pure: its silhouette as polygons, hit-testing, and the peel.
 *
 * Units are px in the sticker's own frame: the die-cut box centered on the origin, x right, y down,
 * before the sticker's tilt. The peel is the classic page curl: a straight fold line with unit
 * normal `n` (pointing at the edge being lifted) at `p·n = d`. Points with `p·n ≤ d` stay on the
 * page. Points past it wrap a cylinder of radius `R` standing on the line, and past half its
 * circumference lie flat on their back at height `2R`. The vertex shader in `renderer.ts` is
 * `curlPoint` in GLSL.
 */

export interface Vec {
  readonly x: number
  readonly y: number
}

/** One closed ring of the outline. */
export type Ring = readonly Vec[]
/** A sticker's silhouette: one ring per die-cut piece. */
export type Shape = readonly Ring[]

export interface Curl {
  /** Unit normal of the fold line, toward the lifted edge. */
  n: Vec
  /** The fold line is `p·n = d`. */
  d: number
  /** How far the fold line has come in from the edge, px. 0 is flat. */
  reach: number
  /** Radius of the curl, px. */
  radius: number
}

export const FLAT: Curl = { n: { x: 1, y: 0 }, d: Number.POSITIVE_INFINITY, reach: 0, radius: 0 }

const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y
const len = (a: Vec) => Math.hypot(a.x, a.y)

/**
 * The kiss-cut outline from the manifest (`M x y C … Z` in a box 1 wide and h/w tall) as rings in
 * px about the center of a die-cut box `width × height`. Each cubic adds its midpoint and its end.
 */
export function outlineShape(d: string, width: number, height: number): Shape {
  const tokens = d.match(/[MLCZmlcz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? []
  const rings: Vec[][] = []
  let ring: Vec[] = []
  let at = { x: 0, y: 0 }
  let i = 0
  const num = () => Number(tokens[i++])
  const put = (x: number, y: number) => ring.push({ x: x * width - width / 2, y: y * width - height / 2 })
  let command = ''
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) command = tokens[i++].toUpperCase()
    if (command === 'Z') {
      if (ring.length > 2) rings.push(ring)
      ring = []
      continue
    }
    if (command === 'M') {
      if (ring.length > 2) rings.push(ring)
      ring = []
      at = { x: num(), y: num() }
      put(at.x, at.y)
      // Further pairs after a moveto are linetos.
      command = 'L'
    } else if (command === 'L') {
      at = { x: num(), y: num() }
      put(at.x, at.y)
    } else if (command === 'C') {
      const x1 = num()
      const y1 = num()
      const x2 = num()
      const y2 = num()
      const x = num()
      const y = num()
      put(0.125 * at.x + 0.375 * x1 + 0.375 * x2 + 0.125 * x, 0.125 * at.y + 0.375 * y1 + 0.375 * y2 + 0.125 * y)
      at = { x, y }
      put(x, y)
    } else {
      i++
    }
  }
  if (ring.length > 2) rings.push(ring)
  return rings
}

/** Even-odd point in polygon over every ring. */
export function contains(shape: Shape, p: Vec): boolean {
  let inside = false
  for (const ring of shape) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]
      const b = ring[j]
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
  }
  return inside
}

function ringArea(ring: Ring): number {
  let twice = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    twice += a.x * b.y - b.x * a.y
  }
  return Math.abs(twice) / 2
}

export function shapeArea(shape: Shape): number {
  return shape.reduce((sum, ring) => sum + ringArea(ring), 0)
}

/** The furthest the shape reaches along unit `n`: max of `p·n`. */
export function support(shape: Shape, n: Vec): number {
  let best = Number.NEGATIVE_INFINITY
  for (const ring of shape) for (const p of ring) best = Math.max(best, dot(p, n))
  return best
}

/** Sutherland–Hodgman: the part of `ring` with `p·n > d`. */
function clipBeyond(ring: Ring, n: Vec, d: number): Vec[] {
  const out: Vec[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const da = dot(a, n) - d
    const db = dot(b, n) - d
    if (da > 0) out.push(a)
    if ((da > 0 && db <= 0) || (da <= 0 && db > 0)) {
      const t = da / (da - db)
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
  }
  return out
}

/** Fraction of the sticker's area that has left the page under `curl`. */
export function peeledFraction(shape: Shape, curl: Curl): number {
  if (!(curl.reach > 0)) return 0
  const total = shapeArea(shape)
  if (total <= 0) return 0
  const lifted = shape.reduce((sum, ring) => sum + ringArea(clipBeyond(ring, curl.n, curl.d)), 0)
  return Math.min(1, lifted / total)
}

/**
 * How far the fold line must come in for the lifted edge to travel `pulled` px back over the
 * sticker: the edge's arc length `s` past the line satisfies `s − R sin(s/R) = pulled` while it is
 * on the cylinder, and `2s − πR = pulled` once it lies flat on its back.
 */
export function reachFor(pulled: number, radius: number): number {
  if (!(pulled > 0)) return 0
  if (!(radius > 0)) return pulled / 2
  if (pulled >= Math.PI * radius) return (pulled + Math.PI * radius) / 2
  let lo = 0
  let hi = Math.PI * radius
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (mid - radius * Math.sin(mid / radius) < pulled) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** Most the fold may turn away from the edge it started at, radians. */
export const MAX_TURN = (60 * Math.PI) / 180

/** How a grab peels, decided once when the pull starts. */
export interface Peel {
  /** Unit normal of the fold line at the start, toward the edge that lifts first. */
  n: Vec
  /** How far the fold may turn from `n` each way (radians: toward negative angles, toward positive) before the line would lift some other part of the shape. */
  turn: readonly [number, number]
  /** The curl's radius once it is under way, px. */
  radius: number
  /** Radius and reach at the first touch: a small lip, or an edge already lifted. */
  radius0: number
  reach0: number
}

const turnBy = (v: Vec, a: number): Vec => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) })
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/** Distance from `p` along unit `n` to where the ray first leaves the outline. */
function exitAlong(shape: Shape, p: Vec, n: Vec): number {
  let best = Number.POSITIVE_INFINITY
  for (const ring of shape) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const e = { x: b.x - a.x, y: b.y - a.y }
      const denom = n.x * e.y - n.y * e.x
      if (Math.abs(denom) < 1e-12) continue
      const ap = { x: a.x - p.x, y: a.y - p.y }
      const t = (ap.x * e.y - ap.y * e.x) / denom
      const u = (ap.x * n.y - ap.y * n.x) / denom
      if (t > 1e-9 && u >= 0 && u <= 1) best = Math.min(best, t)
    }
  }
  return Number.isFinite(best) ? best : 0
}

/** Length of the line `p·n = d` that lies inside the shape. */
function chord(shape: Shape, n: Vec, d: number): number {
  const t = { x: -n.y, y: n.x }
  const cuts: number[] = []
  for (const ring of shape) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const da = dot(a, n) - d
      const db = dot(b, n) - d
      if (da > 0 !== db > 0) {
        const k = da / (da - db)
        cuts.push(dot(a, t) + (dot(b, t) - dot(a, t)) * k)
      }
    }
  }
  cuts.sort((x, y) => x - y)
  let inside = 0
  for (let i = 0; i + 1 < cuts.length; i += 2) inside += cuts[i + 1] - cuts[i]
  return inside
}

/**
 * How far a fold facing `n` can come in from the shape's furthest point before the line reaches
 * a second lobe, so that what lifts is no longer one piece: the drop from the top of the outline
 * along `n` to the next peak that stands clear of it (by more than `dip`). Infinite for a shape
 * with one peak that way, as any convex one.
 */
export function lobeMargin(shape: Shape, n: Vec, dip: number): number {
  const top = support(shape, n)
  let second = Number.NEGATIVE_INFINITY
  for (const ring of shape) {
    const h = ring.map((p) => dot(p, n))
    const count = h.length
    const peak = Math.max(...h)
    // Another piece of the sticker is its own lobe.
    if (peak < top - 1e-9) {
      second = Math.max(second, peak)
      continue
    }
    for (let i = 0; i < count; i++) {
      if (!(h[i] >= h[(i + count - 1) % count] && h[i] > h[(i + 1) % count])) continue
      if (h[i] >= top - 1e-9) continue
      // Walk each way to higher ground; the peak stands clear when both walks dip below it by `dip`.
      let clear = true
      for (const stepBy of [1, -1]) {
        let low = h[i]
        let j = i
        for (let k = 1; k < count; k++) {
          j = (j + stepBy + count) % count
          if (h[j] > h[i]) break
          low = Math.min(low, h[j])
        }
        if (h[i] - low <= dip) clear = false
      }
      if (clear) second = Math.max(second, h[i])
    }
  }
  return Number.isFinite(second) ? top - second : Number.POSITIVE_INFINITY
}

/** Directions tried for the fold, and the step of the walk that bounds its turn. */
const AXES = 72
const TURN_STEP = (2.5 * Math.PI) / 180

/**
 * The peel a grab at `grab` starts. The fold faces the edge whose lifting is local to the grab:
 * near the grab along its own direction, lifting a small part of the shape by the time it reaches
 * the finger, and with nothing else of the shape further out that way (so the croissant's thin
 * tip peels along its length, not across it into the body). `hint`, the pull so far, settles
 * a grab in the middle: the edge behind the pull comes up and follows it. The curl's radius
 * fits the sticker and the width of what lifts, and starts as a small lip.
 *
 * `start` continues an edge already lifted (the invitation) instead of choosing one.
 */
export function peelFor(shape: Shape, grab: Vec, hint: Vec, maxRadius: number, start?: { n: Vec; reach: number; radius: number }): Peel {
  const total = shapeArea(shape)
  const size = Math.sqrt(Math.max(total, 1))
  const dip = 0.04 * size
  let n = start?.n
  if (!n) {
    const h = len(hint)
    const behind = h > 0 ? { x: -hint.x / h, y: -hint.y / h } : null
    let best = Number.POSITIVE_INFINITY
    for (let k = 0; k < AXES; k++) {
      const a = (2 * Math.PI * k) / AXES
      const axis = { x: Math.cos(a), y: Math.sin(a) }
      const lifted = total > 0 ? shape.reduce((sum, ring) => sum + ringArea(clipBeyond(ring, axis, dot(grab, axis))), 0) / total : 0
      const cost =
        lifted +
        (0.6 * exitAlong(shape, grab, axis)) / size +
        (0.6 * chord(shape, axis, support(shape, axis) - 0.1 * size)) / size +
        Math.max(0, 1 - lobeMargin(shape, axis, dip) / (0.35 * size)) +
        (behind ? 0.1 * (1 - dot(axis, behind)) : 0)
      if (cost < best) {
        best = cost
        n = axis
      }
    }
  }
  const axis = n ?? { x: 1, y: 0 }
  // Walk each way from the axis while the fold still lifts one piece, near the grab, no wider than it starts.
  const lip = (v: Vec) => chord(shape, v, support(shape, v) - 0.1 * size)
  const widest = Math.max(1.5 * lip(axis), 0.45 * size)
  const local = (v: Vec) => lobeMargin(shape, v, dip) >= 0.25 * size && lip(v) <= widest
  const reachable = (sign: number) => {
    let a = 0
    while (a + TURN_STEP <= MAX_TURN + 1e-9 && local(turnBy(axis, sign * (a + TURN_STEP)))) a += TURN_STEP
    return a
  }
  const radius = Math.max(4, Math.min(maxRadius, 0.3 * chord(shape, axis, support(shape, axis) - 1.5 * maxRadius)))
  return {
    n: axis,
    turn: [reachable(-1), reachable(1)],
    radius,
    radius0: start ? start.radius : 0.3 * radius,
    reach0: start ? start.reach : 0,
  }
}

/**
 * The curl a pull makes. `pull` is how far the pointer has moved since the grab, in the sticker's
 * frame.
 *
 * The lifted edge follows the pointer back over the sticker. A pull outward, away from the
 * sticker, has nowhere to take the edge, so its outward part is mirrored inward: whichever way it
 * is pulled, the edge lifts by as much as the pointer travels. The fold leans with the pull's
 * sideways part, as far as `peel.turn` allows, and the radius eases from the first lip to its
 * full size over the first few radii of the pull.
 */
export function curlFor(shape: Shape, peel: Peel, pull: Vec): Curl {
  const edge = peel.n
  const out = dot(pull, edge)
  const inward = out > 0 ? { x: pull.x - 2 * out * edge.x, y: pull.y - 2 * out * edge.y } : pull
  const pulled = len(inward)
  let n = edge
  if (pulled > 0) {
    // The fold faces back along the pull; a short pull keeps to the edge's own direction.
    const facing = { x: -inward.x + edge.x * peel.radius, y: -inward.y + edge.y * peel.radius }
    const turn = Math.atan2(edge.x * facing.y - edge.y * facing.x, dot(edge, facing))
    n = turnBy(edge, Math.max(-peel.turn[0], Math.min(peel.turn[1], turn)))
  }
  const along = Math.max(0, -dot(inward, n))
  const radius = peel.radius0 + (peel.radius - peel.radius0) * smooth(along / (2.5 * peel.radius))
  const reach = peel.reach0 + reachFor(along, radius)
  return { n, d: support(shape, n) - reach, reach, radius }
}

/** Where the point `p` of the flat sticker is under `curl`: its new place, its height, and how far it has turned (0 flat, π on its back). */
export function curlPoint(p: Vec, curl: Curl): { x: number; y: number; z: number; theta: number } {
  const s = dot(p, curl.n) - curl.d
  if (!(s > 0) || !(curl.radius > 0)) return { x: p.x, y: p.y, z: 0, theta: 0 }
  const R = curl.radius
  const onCylinder = s < Math.PI * R
  const along = onCylinder ? curl.d + R * Math.sin(s / R) : curl.d - (s - Math.PI * R)
  const z = onCylinder ? R * (1 - Math.cos(s / R)) : 2 * R
  const shift = along - dot(p, curl.n)
  return { x: p.x + curl.n.x * shift, y: p.y + curl.n.y * shift, z, theta: onCylinder ? s / R : Math.PI }
}

/** Radius of a sticker's curl: vinyl is stiffer than paper, so the bend is tight but never a crease. */
export function curlRadius(width: number, height: number): number {
  return Math.max(7, Math.min(26, 0.1 * Math.min(width, height)))
}

/** A sticker placed in the scene: its center, tilt (radians) and scale. */
export interface Placed {
  cx: number
  cy: number
  angle: number
  scale: number
}

/** A scene point in the sticker's own frame. */
export function toLocal(placed: Placed, p: Vec): Vec {
  const dx = p.x - placed.cx
  const dy = p.y - placed.cy
  const c = Math.cos(placed.angle)
  const s = Math.sin(placed.angle)
  return { x: (dx * c + dy * s) / placed.scale, y: (-dx * s + dy * c) / placed.scale }
}

/** A vector (no translation) from the scene into the sticker's frame. */
export function vectorToLocal(placed: Placed, v: Vec): Vec {
  const c = Math.cos(placed.angle)
  const s = Math.sin(placed.angle)
  return { x: (v.x * c + v.y * s) / placed.scale, y: (-v.x * s + v.y * c) / placed.scale }
}

/** The topmost of `stickers` (listed bottom to top) whose silhouette is under `p`, or null. */
export function hitTest<T extends { placed: Placed; shape: Shape }>(stickers: readonly T[], p: Vec): T | null {
  for (let i = stickers.length - 1; i >= 0; i--) {
    const sticker = stickers[i]
    if (contains(sticker.shape, toLocal(sticker.placed, p))) return sticker
  }
  return null
}

/** Half extents of a `w × h` box turned by `angle`: what it covers on the page. */
export function turnedHalf(w: number, h: number, angle: number): Vec {
  const c = Math.abs(Math.cos(angle))
  const s = Math.abs(Math.sin(angle))
  return { x: (w * c + h * s) / 2, y: (w * s + h * c) / 2 }
}
