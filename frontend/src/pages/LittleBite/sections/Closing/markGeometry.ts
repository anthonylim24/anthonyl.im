import { FOODS } from '../../foundation/content'
import { STICKERS, type FoodId } from '../../foundation/stickers'

/*
 * The closing's mark as numbers. Pure: no DOM.
 *
 * The mark is the app icon's bitten disc (foundation/BittenMark: a disc of radius 21 centered at
 * (31, 33) in a 42-unit box from (10, 12), with three bites out of its upper right). Here it is
 * drawn at `MARK_SIZE` px inside a box padded by `MARK_PAD` on every side, so its contact shadow
 * and hairline have room and `<Fold>` (whose box is its clip) cuts none of them off.
 */

/** Px across the mark at scale 1. */
export const MARK_SIZE = 420
/** Px of clear room round it inside the fold's box. */
export const MARK_PAD = 12
/** The fold's box, a square. */
export const MARK_BOX = MARK_SIZE + 2 * MARK_PAD

/** The resting peel and the peel while Share is hovered or focused, as fractions of the disc (direction 3.9). */
export const PEEL_REST = 0.16
export const PEEL_HOT = 0.24

const UNIT = MARK_SIZE / 42
/** The disc, in the padded box's px. */
export const DISC = { cx: MARK_PAD + (31 - 10) * UNIT, cy: MARK_PAD + (33 - 12) * UNIT, r: 21 * UNIT } as const
/** The three bites, in the padded box's px. */
export const BITES = [
  { cx: 50.5, cy: 19.1, r: 9.5 },
  { cx: 41.5, cy: 10.7, r: 7.8 },
  { cx: 55.6, cy: 29.6, r: 7.6 },
].map((bite) => ({ cx: MARK_PAD + (bite.cx - 10) * UNIT, cy: MARK_PAD + (bite.cy - 12) * UNIT, r: bite.r * UNIT }))

/**
 * `<Fold>` measures depth from its box's corner, as a fraction of the box's span along the fold
 * normal. A disc does not reach its box's corner, so a small depth would lift nothing. This turns
 * a peel measured on the disc itself (0 = the fold line touches the disc's rim, 1 = it has crossed
 * the whole disc) into the depth `<Fold>` wants, for a fold from the lower right corner.
 */
export function markFoldDepth(peel: number, angleDeg = 45): number {
  if (!(peel > 0)) return 0
  const rad = (angleDeg * Math.PI) / 180
  const nx = Math.cos(rad)
  const ny = Math.sin(rad)
  const span = MARK_BOX * (nx + ny)
  // From the corner back to the disc's rim, along the normal.
  const gap = span - (DISC.cx * nx + DISC.cy * ny + DISC.r)
  return (gap + Math.min(peel, 1) * 2 * DISC.r) / span
}

/** The peel `markFoldDepth` turned into `depth`: where a drag starts from. Under the disc's rim it is 0. */
export function markPeel(depth: number, angleDeg = 45): number {
  if (!(depth > 0)) return 0
  const rad = (angleDeg * Math.PI) / 180
  const nx = Math.cos(rad)
  const ny = Math.sin(rad)
  const span = MARK_BOX * (nx + ny)
  const gap = span - (DISC.cx * nx + DISC.cy * ny + DISC.r)
  return Math.max(0, (depth * span - gap) / (2 * DISC.r))
}

/**
 * The furthest a hand can pull the corner: half the disc. Up to there the lifted piece, mirrored
 * across the fold, still lies on the disc, so it never leaves the mark's box.
 */
export const PEEL_PULL = 0.5

/**
 * The peel while the corner is held: the peel it was grabbed at, plus the hand's travel toward
 * the disc's middle (box px along the fold's normal). The lifted piece is the corner mirrored
 * across the fold, so it moves twice as far as the fold: the fold goes half as far as the hand,
 * and the piece under the finger stays under it. Near `PEEL_PULL` it gives less and less.
 */
export function pulledPeel(start: number, travel: number): number {
  const raw = start + travel / (4 * DISC.r)
  const knee = PEEL_PULL * 0.75
  if (raw <= knee) return Math.max(raw, 0)
  const room = PEEL_PULL - knee
  return knee + room * (1 - Math.exp(-(raw - knee) / room))
}

const circle = (c: { cx: number; cy: number; r: number }, grow: number, fill: string) =>
  `<circle cx='${round(c.cx)}' cy='${round(c.cy)}' r='${round(c.r + grow)}' fill='${fill}'/>`
const round = (value: number) => Math.round(value * 100) / 100

/** The inside of an SVG `<mask>` for the bitten disc; `grow` px fattens the disc and thins the bites (a hairline's outer edge). */
export function markMaskShapes(grow = 0): string {
  return circle(DISC, grow, '#fff') + BITES.map((bite) => circle(bite, -grow, '#000')).join('')
}

/** The mark's silhouette in its padded box as a CSS `url(...)`, for `<Fold mask>`: the flap and its shade take the disc's shape. */
export function markSilhouette(): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${MARK_BOX}' height='${MARK_BOX}' viewBox='0 0 ${MARK_BOX} ${MARK_BOX}'>` +
    `<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${MARK_BOX}' height='${MARK_BOX}'>${markMaskShapes()}</mask>` +
    `<rect width='${MARK_BOX}' height='${MARK_BOX}' mask='url(#m)'/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** One of the visitor's stickers on the mark: its die-cut box's center and width in the padded box's px, and its lean. */
export interface HeapSpot {
  id: FoodId
  cx: number
  cy: number
  width: number
  tilt: number
}

/** The most of the day the mark prints: the latest five landed. */
export const HEAP_MAX = 5

/**
 * The heap for one to five stickers: each sticker's center as a fraction of the radius from the
 * disc's center (y down), in landing order, and their long edge before the kilocalorie scale, as
 * a fraction of the radius. Older ones lie around the edge, the latest on top in the middle. Every
 * one stays on the disc and clear of the three bites, which eat its upper right; the lower right
 * runs under the resting peel, so the corner lifts part of the visitor's own page.
 */
const HEAPS: readonly { side: number; at: readonly (readonly [number, number])[] }[] = [
  { side: 0.98, at: [[-0.12, 0.02]] },
  { side: 0.8, at: [[-0.3, -0.1], [0.18, 0.24]] },
  { side: 0.72, at: [[-0.44, -0.2], [0.16, 0.2], [-0.2, 0.3]] },
  { side: 0.66, at: [[-0.5, -0.06], [-0.08, -0.42], [0.2, 0.16], [-0.24, 0.4]] },
  { side: 0.62, at: [[-0.54, 0.04], [-0.14, -0.44], [0.24, 0.12], [-0.18, 0.46], [-0.16, -0.02]] },
]

/** The visitor's day as a heap on the disc: the latest five, once each. Size follows kilocalories (direction 2.4). */
export function heapSpots(day: readonly FoodId[]): HeapSpot[] {
  const latest = [...new Set(day)].slice(-HEAP_MAX)
  if (latest.length === 0) return []
  const heap = HEAPS[latest.length - 1]
  return latest.map((id, index) => {
    const [x, y] = heap.at[index]
    const { w, h, tilt } = STICKERS[id]
    const side = heap.side * DISC.r * Math.min(Math.max(Math.sqrt(FOODS[id].kcal / 250), 0.8), 1.25)
    return { id, cx: DISC.cx + x * DISC.r, cy: DISC.cy + y * DISC.r, width: w >= h ? side : (side * w) / h, tilt }
  })
}

/** The fold's normal at the mark's 45 degrees: toward the lower right corner. */
const AXIS = Math.SQRT1_2
/** Px of disc kept over the stamp's nearest corner at the resting peel, so not a pixel of it shows. */
export const STAMP_CLEAR = 4

/**
 * Under the disc's lower right, where the corner lifts, the field carries a small stamp: the
 * visitor's day. Its lower right corner, the point of it nearest the lifted corner, stands on the
 * fold's axis just inside the resting fold line, so at rest the disc hides all of it and a pull
 * uncovers it from that corner. (The bites are on the other side of the disc's middle.)
 */
export function stampCorner(): { x: number; y: number } {
  const reach = DISC.r * (1 - 2 * PEEL_REST) - STAMP_CLEAR
  return { x: DISC.cx + reach * AXIS, y: DISC.cy + reach * AXIS }
}

/**
 * How much of a level stamp `w` by `h` px, with its lower right corner at `stampCorner()`, a peel
 * has uncovered: 0 to 1, measured along the fold's normal (the fold line sweeps across it from that
 * corner).
 */
export function stampUncovered(peel: number, w: number, h: number): number {
  const corner = stampCorner()
  const line = DISC.r * (1 - 2 * Math.max(peel, 0))
  const far = (corner.x - DISC.cx + corner.y - DISC.cy) * AXIS
  const near = far - (w + h) * AXIS
  return Math.min(Math.max((far - line) / (far - near), 0), 1)
}
