/*
 * The page turn's rules, as plain functions (direction, storyboard 6). No DOM, no motion values.
 *
 * Pages are numbered from the top of the stack: 0 is today, 1 yesterday, 2 two days ago. A page
 * that has been turned lies folded away at `TURNED`; a page at rest is at 0. So the stack is a
 * function of one number, the day on show: every page above it is turned.
 */

export const PAGE_KEYS = ['today', 'yesterday', 'twoDaysAgo'] as const
export type PageKey = (typeof PAGE_KEYS)[number]
export const PAGE_COUNT = PAGE_KEYS.length

/** Degrees of the fold normal from horizontal. */
export const FOLD_ANGLE = 55
/** The crease may lean this far either way while the sheet is moving. */
export const ANGLE_SWING = 8
/** Fold depth of a page that has been turned: past the far corner, so it is gone. */
export const TURNED = 1.15
/** A released drag completes past this much of the turn. */
export const COMPLETE_DEPTH = 0.35
/** Or when it is let go moving toward the turn faster than this, in px/s. */
export const FLICK = 500
/** Px a pointer travels before a press on the sheet becomes a drag. */
export const SLOP = 8
/** Px of travel along the fold normal over which the crease comes under the finger. */
export const CATCH = 90
/** The hint lifts the corner this far. */
export const HINT_DEPTH = 0.1

/** +1 turns to an earlier day (deeper into the stack), -1 back to a later one. */
export type Direction = 1 | -1

export interface Size {
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
const smooth = (t: number) => {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

/** The sheet's box: 300 × 620 under 900px; from 900px, 380 × 780 scaled down to 84 percent of a short viewport. */
export function sheetSize(viewportWidth: number, viewportHeight: number): Size {
  if (viewportWidth < 900) {
    const w = clamp(viewportWidth - 24, 240, 300)
    return { w, h: Math.round((w * 620) / 300) }
  }
  const h = clamp(viewportHeight * 0.84, 520, 780)
  return { w: Math.round((h * 380) / 780), h: Math.round(h) }
}

export function canTurn(index: number, direction: Direction, count = PAGE_COUNT): boolean {
  const next = index + direction
  return next >= 0 && next < count
}

/** The day on show after a turn; unchanged where there is no page to turn to. */
export function turnedIndex(index: number, direction: Direction, count = PAGE_COUNT): number {
  return canTurn(index, direction, count) ? index + direction : index
}

/** Which page folds for a turn from `index`: its own page going earlier, the one above it coming back. */
export function foldingPage(index: number, direction: Direction): number {
  return direction === 1 ? index : index - 1
}

/** Where every page's fold rests when `index` is the day on show. */
export function restDepths(index: number, count = PAGE_COUNT): number[] {
  return Array.from({ length: count }, (_, page) => (page < index ? TURNED : 0))
}

/** Under reduced motion the stack is the same, in opacity: the pages above the day on show are clear. */
export function restOpacities(index: number, count = PAGE_COUNT): number[] {
  return Array.from({ length: count }, (_, page) => (page < index ? 0 : 1))
}

/** The top page is `index`; the only other page that can be seen is the one a turn would reveal. */
export function isPageShown(page: number, index: number, folding: number | null): boolean {
  return page === index || page === index + 1 || page === folding
}

/** The fold normal (toward the lower right corner) and the sheet's span along it. */
function axis({ w, h }: Size) {
  const rad = (FOLD_ANGLE * Math.PI) / 180
  const nx = Math.cos(rad)
  const ny = Math.sin(rad)
  return { nx, ny, span: w * nx + h * ny }
}

/** How far `point` is from the lower right corner along the fold normal, in px. */
export function reachAt(size: Size, point: Point): number {
  const { nx, ny } = axis(size)
  return (size.w - point.x) * nx + (size.h - point.y) * ny
}

/**
 * Whether a press at `start` that has moved to `point` begins a turn, and which.
 * Only the right third turns to an earlier day and only the left third brings a later one back.
 * A finger must move mostly sideways (the sheet leaves vertical travel to the page's scroll);
 * a mouse or pen may also pull the corner along the fold.
 */
export function dragIntent(
  size: Size,
  start: Point,
  point: Point,
  pointerType: string,
  index: number,
  count = PAGE_COUNT,
): Direction | null {
  const dx = point.x - start.x
  const dy = point.y - start.y
  const { nx, ny } = axis(size)
  // Travel toward the upper left, along the fold normal.
  const pull = -(dx * nx + dy * ny)
  const touch = pointerType === 'touch'
  const sideways = Math.abs(dx) > Math.abs(dy)
  if (start.x >= (size.w * 2) / 3 && canTurn(index, 1, count)) {
    if (touch ? sideways && -dx >= SLOP : pull >= SLOP && dx <= 0) return 1
  }
  if (start.x <= size.w / 3 && canTurn(index, -1, count)) {
    if (touch ? sideways && dx >= SLOP : -pull >= SLOP && dx >= 0) return -1
  }
  return null
}

/**
 * The fold depth under a dragging pointer. The crease lies under the finger, 1:1. A drag that
 * starts away from the corner would have to jump there, so over the first `CATCH` px of travel
 * the crease comes to the finger from where the page lay (flat going earlier, turned coming back).
 */
export function dragDepth(size: Size, start: Point, point: Point, direction: Direction): number {
  const { span } = axis(size)
  const under = reachAt(size, point) / span
  const travel = (reachAt(size, point) - reachAt(size, start)) * direction
  const caught = smooth(travel / CATCH)
  if (direction === 1) {
    const grabbed = reachAt(size, start) / span
    return clamp(under - grabbed * (1 - caught), 0, TURNED)
  }
  return clamp(TURNED + (under - TURNED) * caught, 0, TURNED)
}

/**
 * Whether a released drag completes its turn. `velocity` is the pointer's speed along the fold
 * normal toward the turn it began, in px/s (negative when it is moving back).
 */
export function completesTurn(depth: number, direction: Direction, velocity: number): boolean {
  if (velocity > FLICK) return true
  if (velocity < -FLICK) return false
  const progress = direction === 1 ? depth : TURNED - depth
  return progress > COMPLETE_DEPTH
}

/**
 * The crease's lean while the sheet moves: the free edge lags, so a page turning away creases
 * steeper and a page coming back shallower. `depthVelocity` is in depths per second.
 */
export function leanFor(depthVelocity: number): number {
  return FOLD_ANGLE - clamp(depthVelocity * 2.6, -ANGLE_SWING, ANGLE_SWING)
}

/** A pointer's velocity from its recent samples (`t` in ms), in px/s. */
export function pointerVelocity(samples: readonly (Point & { t: number })[], windowMs = 90): Point {
  const last = samples[samples.length - 1]
  if (!last) return { x: 0, y: 0 }
  const first = samples.find((sample) => last.t - sample.t <= windowMs) ?? last
  const dt = (last.t - first.t) / 1000
  if (dt <= 0) return { x: 0, y: 0 }
  return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt }
}

/** Speed along the fold normal toward the turn `direction`, in px/s. */
export function turnSpeed(size: Size, velocity: Point, direction: Direction): number {
  const { nx, ny } = axis(size)
  return -(velocity.x * nx + velocity.y * ny) * direction
}
