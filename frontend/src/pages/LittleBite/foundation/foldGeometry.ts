/*
 * The fold primitive's geometry (direction 4.3). Pure: no DOM, no measuring.
 *
 * A box `w × h` is folded along a straight line. `n` is the line's unit normal,
 * pointing toward the corner being lifted; `P` is a point on the line. The part
 * of the box with `(X − P)·n > 0` has left the page (the flap); the rest is
 * still stuck (the front). The flap is drawn in its unreflected place and then
 * mirrored across the line by a CSS matrix.
 */

export type Corner = 'br' | 'bl' | 'tr' | 'tl'

export type Pt = readonly [number, number]

export type FoldShape = {
  /** Unit normal of the fold line, toward the lifted corner. */
  n: Pt
  /** A point on the fold line. */
  p: Pt
  /** The lifted corner. */
  corner: Pt
  /** Corner-to-opposite-corner distance along `n`. */
  span: number
  /** How far the fold line has travelled from the corner, in px (`depth × span`). */
  reach: number
  /** The stuck part of the box. Empty once the line has passed the far corner. */
  front: Pt[]
  /** The lifted part of the box, before it is mirrored. Empty at depth 0. */
  flap: Pt[]
}

const SIGN: Record<Corner, Pt> = { br: [1, 1], bl: [-1, 1], tr: [1, -1], tl: [-1, -1] }

/** Sutherland–Hodgman: `poly` clipped to the half-plane `side × ((X − p)·n) ≤ 0`. */
function clipHalfPlane(poly: readonly Pt[], n: Pt, p: Pt, side: 1 | -1): Pt[] {
  const out: Pt[] = []
  const dist = (q: Pt) => side * ((q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1])
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const da = dist(a)
    const db = dist(b)
    if (da <= 0) out.push(a)
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

/** Shoelace area of a polygon (always positive). */
export function polygonArea(poly: readonly Pt[]): number {
  let twice = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    twice += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(twice) / 2
}

/**
 * The fold as numbers. `overlap` moves only the flap's cut `overlap` px onto the
 * stuck side, so the mirrored flap laps the front's antialiased edge instead of
 * leaving a hairline of whatever is underneath.
 */
export function foldShape(w: number, h: number, corner: Corner, angleDeg: number, depth: number, overlap = 0): FoldShape {
  const [sx, sy] = SIGN[corner]
  const rad = (angleDeg * Math.PI) / 180
  const n: Pt = [sx * Math.cos(rad), sy * Math.sin(rad)]
  const c: Pt = [sx > 0 ? w : 0, sy > 0 ? h : 0]
  const span = w * Math.abs(n[0]) + h * Math.abs(n[1])
  const d = Number.isFinite(depth) ? Math.max(0, depth) : 0
  const reach = d * span
  const p: Pt = [c[0] - n[0] * reach, c[1] - n[1] * reach]
  const box: Pt[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]
  if (reach <= 0) return { n, p, corner: c, span, reach: 0, front: box, flap: [] }
  const front = reach >= span ? [] : clipHalfPlane(box, n, p, 1)
  const cut: Pt = [p[0] - n[0] * overlap, p[1] - n[1] * overlap]
  const flap = reach >= span + overlap ? box : clipHalfPlane(box, n, cut, -1)
  return { n, p, corner: c, span, reach, front, flap }
}

/** The mirror image of `q` across the fold line of `shape`. */
export function reflectPoint(q: Pt, shape: Pick<FoldShape, 'n' | 'p'>): Pt {
  const d = (q[0] - shape.p[0]) * shape.n[0] + (q[1] - shape.p[1]) * shape.n[1]
  return [q[0] - 2 * d * shape.n[0], q[1] - 2 * d * shape.n[1]]
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r6 = (v: number) => Math.round(v * 1e6) / 1e6

const EMPTY = 'polygon(0px 0px, 0px 0px, 0px 0px)'

export function polygonCss(poly: readonly Pt[]): string {
  if (poly.length < 3) return EMPTY
  return `polygon(${poly.map((q) => `${r2(q[0])}px ${r2(q[1])}px`).join(', ')})`
}

/**
 * `matrix(a, b, c, d, e, f)` for `X' = X − k·((X − P)·n)·n`, to use with
 * `transform-origin: 0 0`. `k = 2` is the mirror across the fold line; a larger
 * `k` also pushes the image away from the line (the flap's cast shadow).
 */
export function foldMatrix(shape: Pick<FoldShape, 'n' | 'p'>, k = 2): string {
  const [nx, ny] = shape.n
  const pn = shape.p[0] * nx + shape.p[1] * ny
  return `matrix(${r6(1 - k * nx * nx)}, ${r6(-k * nx * ny)}, ${r6(-k * nx * ny)}, ${r6(1 - k * ny * ny)}, ${r2(k * pn * nx)}, ${r2(k * pn * ny)})`
}

/** CSS `linear-gradient` angle (0deg = up, clockwise) for the screen direction `v`. */
export function cssAngle(v: Pt): number {
  return r2((Math.atan2(v[0], -v[1]) * 180) / Math.PI)
}

/** How far back from the fold line the cast shade runs on the stuck part, in px. */
export function shadeLengthFor(reach: number): number {
  return reach <= 0 ? 0 : Math.min(14 + 0.25 * reach, 64)
}

/**
 * The strings `<Fold>` needs for one frame.
 *
 * - `front`: `clip-path` of the stuck part.
 * - `flap`: `clip-path` of the lifted part in its unreflected place.
 * - `matrix`: the mirror across the fold line (`transform-origin: 0 0`).
 * - `shadeAngle`: CSS gradient angle pointing from the fold line back over the
 *   stuck part (`shadeAngle + 180` runs from the fold out along the flap).
 * - `shadeLength`: px the cast shade runs back from the line.
 */
export function foldGeometry(
  w: number,
  h: number,
  corner: Corner,
  angleDeg: number,
  depth: number,
): { front: string; flap: string; matrix: string; shadeAngle: number; shadeLength: number } {
  const shape = foldShape(w, h, corner, angleDeg, depth, FLAP_OVERLAP)
  return {
    front: polygonCss(shape.front),
    flap: polygonCss(shape.flap),
    matrix: foldMatrix(shape),
    shadeAngle: cssAngle([-shape.n[0], -shape.n[1]]),
    shadeLength: r2(shadeLengthFor(shape.reach)),
  }
}

/** Px the flap's cut laps onto the stuck side (see `foldShape`). */
export const FLAP_OVERLAP = 0.6

/**
 * A rounded rectangle as a `mask` for `<Fold>`, so a turned page's flap keeps
 * the sheet's corner radius. Sized in px so the radius is not stretched.
 */
export function roundedRectMask(w: number, h: number, radius: number): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'><rect width='${w}' height='${h}' rx='${radius}'/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
