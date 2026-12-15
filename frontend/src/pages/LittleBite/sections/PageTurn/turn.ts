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
export const ANGLE_SWING = 12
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
/** Until the sheet is first used, the top page's corner rests lifted this far: the one invitation. */
export const INVITE_DEPTH = 0.075
/** Seconds a page takes to cross the whole sheet in a turn by a button, a key or the week strip. */
export const SWEEP_S = 0.88
/** Seconds over which a page past the far corner is let go (or, coming back, taken up). */
export const LET_GO_S = 0.12

type Bezier = [number, number, number, number]
/**
 * Nearly even: the fold's own geometry already starts and ends the sweep slowly (the corner is a
 * small triangle at both ends), so the eye reads the crease crossing at one pace. Going away it
 * eases off the page; coming back it lays down softly.
 */
const AWAY_EASE: Bezier = [0.32, 0, 0.67, 1]
const LAND_EASE: Bezier = [0.25, 0.1, 0.25, 1]
const LINEAR: Bezier = [0, 0, 1, 1]

/**
 * The keyframes of a turn by a button, a key or the week strip, from the depth the page is at.
 * The sweep across the sheet (depth 0 to 1) is timed on its own, so its pace does not depend on
 * how far past the corner a turned page rests: a full turn crosses in `SWEEP_S`, part of one in
 * its share of that.
 */
export function sweep(from: number, target: number): { keyframes: number[]; times: number[]; ease: Bezier[]; duration: number } {
  const onSheet = (depth: number) => clamp(depth, 0, 1)
  const across = SWEEP_S * Math.abs(onSheet(target) - onSheet(from))
  const beyond = LET_GO_S * (Math.abs(Math.max(target, 1) - Math.max(from, 1)) / (TURNED - 1))
  const duration = across + beyond
  if (duration <= 0) return { keyframes: [from, target], times: [0, 1], ease: [LINEAR], duration: 0 }
  const away = target > from
  const ease = away ? AWAY_EASE : LAND_EASE
  if (across === 0 || beyond === 0) return { keyframes: [from, target], times: [0, 1], ease: [across ? ease : LINEAR], duration }
  // Across the sheet, then past its corner (going away); or the other way around (coming back).
  const split = (away ? across : beyond) / duration
  return { keyframes: [from, 1, target], times: [0, split, 1], ease: away ? [ease, LINEAR] : [LINEAR, ease], duration }
}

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

/** Under 900px, the viewport height the sheet leaves for the top bar (56), its buttons (44) and a gap over and under them. */
export const PHONE_RESERVE = 124
/** Under 900px, the viewport width the sheet leaves for the page's margins. */
export const PHONE_MARGINS = 30
/** From 900px, the viewport height the sheet leaves for the top bar and a margin above and below. */
export const WIDE_RESERVE = 100
/** From 900px, the sheet is never narrower than this, though four columns may be. */
export const WIDE_LEAST = 340
/** From 900px, the sheet's height over its width: Scan's page, at the same width. */
export const WIDE_ASPECT = 33 / 20

/** The page frame from 900px (tokens.stylex.ts): its margin, gutter and widest content box. */
const wideMargin = (viewportWidth: number) => (viewportWidth >= 1100 ? 64 : 32)
const WIDE_GUTTER = 24
const WIDE_CONTENT = 1312

/**
 * The sheet's box, as pageTurn.stylex.ts lays it out. Under 900px: up to 350 wide, 15px clear of
 * the screen's sides, and 480 to 620 tall, held short enough that the sheet and its buttons share
 * one screen. From 900px: as wide as columns 9 to 12, as Scan's page is, and at least `WIDE_LEAST`;
 * `WIDE_ASPECT` as tall, held clear of the top bar in a shorter viewport (its buttons stand beside it).
 */
export function sheetSize(viewportWidth: number, viewportHeight: number): Size {
  if (viewportWidth < 900) {
    return { w: Math.min(350, viewportWidth - PHONE_MARGINS), h: clamp(viewportHeight - PHONE_RESERVE, 480, 620) }
  }
  const content = Math.min(viewportWidth - 2 * wideMargin(viewportWidth), WIDE_CONTENT)
  const w = Math.max((content - 11 * WIDE_GUTTER) / 3 + 3 * WIDE_GUTTER, WIDE_LEAST)
  const h = Math.min(w * WIDE_ASPECT, clamp(viewportHeight - WIDE_RESERVE, 520, 800))
  return { w: Math.round(w), h: Math.round(h) }
}

/**
 * Where the resting corner (`INVITE_DEPTH`) marks the stack, as triangles in sheet px: `under`,
 * where the page beneath shows; `flap`, the lifted corner mirrored over the crease onto today.
 */
export function inviteCorner(size: Size): { under: Point[]; flap: Point[] } {
  const { nx, ny, span } = axis(size)
  const reach = INVITE_DEPTH * span
  const onRight = { x: size.w, y: size.h - reach / ny }
  const onBottom = { x: size.w - reach / nx, y: size.h }
  return {
    under: [{ x: size.w, y: size.h }, onRight, onBottom],
    flap: [onRight, onBottom, { x: size.w - 2 * reach * nx, y: size.h - 2 * reach * ny }],
  }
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

/** A fold in motion: the page that moves and the flat page that lies under it. */
export interface Fold {
  page: number
  under: number
}

/** The fold a drag from `index` moves: going earlier the page on show over the next, coming back the page above over it. */
export function dragFold(index: number, direction: Direction): Fold {
  return direction === 1 ? { page: index, under: index + 1 } : { page: index - 1, under: index }
}

/**
 * How the stack goes from the day `from` to the day `to`, however far apart: one page moves and
 * every other page is already where it will rest. Going earlier the page on show folds away over
 * `to` (the days between are gone already); coming back the page of `to` un-folds over `from`.
 */
export function turnPlan(from: number, to: number): Fold & { target: number } {
  return to > from ? { page: from, under: to, target: TURNED } : { page: to, under: from, target: 0 }
}

/**
 * Where every page's fold rests when `index` is the day on show. `invite`: today's corner rests
 * lifted, until the sheet is first used.
 */
export function restDepths(index: number, invite = false, count = PAGE_COUNT): number[] {
  return Array.from({ length: count }, (_, page) => (page < index ? TURNED : invite && page === index && index === 0 ? INVITE_DEPTH : 0))
}

/** Under reduced motion the stack is the same, in opacity: the pages above the day on show are clear. */
export function restOpacities(index: number, count = PAGE_COUNT): number[] {
  return Array.from({ length: count }, (_, page) => (page < index ? 0 : 1))
}

/**
 * Which pages are drawn. At rest: the page on show and the one a turn would reveal. While a page
 * moves: that page and the one under it, and nothing else (a day passed over is not seen).
 */
export function isPageShown(page: number, index: number, fold: Fold | null): boolean {
  if (fold) return page === fold.page || page === fold.under
  return page === index || page === index + 1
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
 * Whether a press at `start` that has moved to `point` begins a turn, and which. A sideways drag
 * anywhere on the sheet turns it: toward the left to an earlier day, toward the right back to a
 * later one. A drag that is mostly up or down is the page's scroll. A mouse or pen may also pull
 * the lower right corner up along the fold, or the left third back down.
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
  const sideways = Math.abs(dx) > Math.abs(dy)
  if (sideways && -dx >= SLOP && canTurn(index, 1, count)) return 1
  if (sideways && dx >= SLOP && canTurn(index, -1, count)) return -1
  if (pointerType === 'touch') return null
  const { nx, ny } = axis(size)
  // Travel toward the upper left, along the fold normal.
  const pull = -(dx * nx + dy * ny)
  if (start.x >= (size.w * 2) / 3 && pull >= SLOP && dx <= 0 && canTurn(index, 1, count)) return 1
  if (start.x <= size.w / 3 && -pull >= SLOP && dx >= 0 && canTurn(index, -1, count)) return -1
  return null
}

/** The share of the sheet's width a drag has crossed toward its turn, 0 to 1. */
export function swipeShare(size: Size, start: Point, point: Point, direction: Direction): number {
  return clamp(((start.x - point.x) * direction) / size.w, 0, 1)
}

/**
 * The fold depth under a dragging pointer. The crease lies under the finger, 1:1. A drag that
 * starts away from the corner would have to jump there, so over the first `CATCH` px of travel
 * the crease comes to the finger from where the page lay (flat going earlier, turned coming back).
 * `rest` is where the page lay going earlier (its corner may rest lifted); the drag starts there.
 */
export function dragDepth(size: Size, start: Point, point: Point, direction: Direction, rest = 0): number {
  const { span } = axis(size)
  const under = reachAt(size, point) / span
  const travel = (reachAt(size, point) - reachAt(size, start)) * direction
  const caught = smooth(travel / CATCH)
  if (direction === 1) {
    const grabbed = reachAt(size, start) / span
    const depth = clamp(under - grabbed * (1 - caught), 0, TURNED)
    return rest + depth * (1 - rest / TURNED)
  }
  return clamp(TURNED + (under - TURNED) * caught, 0, TURNED)
}

/**
 * Whether a released drag completes its turn: when it is let go moving fast toward the turn, or
 * past `COMPLETE_DEPTH` of it, by the fold's depth or by the share of the sheet it crossed (a swipe
 * low on the page creases little but has gone as far). `velocity` is the pointer's speed toward
 * the turn it began, in px/s (negative when it is moving back).
 */
export function completesTurn(depth: number, direction: Direction, velocity: number, share = 0): boolean {
  if (velocity > FLICK) return true
  if (velocity < -FLICK) return false
  const progress = direction === 1 ? depth : TURNED - depth
  return Math.max(progress, share) > COMPLETE_DEPTH
}

/**
 * The crease's lean while the sheet moves: the free edge lags, so a page turning away creases
 * steeper and a page coming back shallower. `depthVelocity` is in depths per second.
 */
export function leanFor(depthVelocity: number): number {
  return FOLD_ANGLE - clamp(depthVelocity * 4, -ANGLE_SWING, ANGLE_SWING)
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

/**
 * Speed toward the turn `direction`, in px/s: along the fold normal or straight sideways,
 * whichever is the greater, so a level flick counts in full.
 */
export function turnSpeed(size: Size, velocity: Point, direction: Direction): number {
  const { nx, ny } = axis(size)
  const along = -(velocity.x * nx + velocity.y * ny) * direction
  const sideways = -velocity.x * direction
  return Math.abs(sideways) > Math.abs(along) ? sideways : along
}
