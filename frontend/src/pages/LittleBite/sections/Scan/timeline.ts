/*
 * The Scan sequence as data (direction 3.2), and the pure functions that read it.
 *
 * `p` is the track's progress: 0 where the stage pins, 1 where it lets go. Everything the scene
 * shows is a function of `p` alone: the continuous values below are bound straight to styles, and
 * the discrete ones (`stageAt`) are the only thing React renders from. Nothing accumulates events,
 * so scrubbing either way always gives the same picture for the same `p`.
 */

export type ScanFood = 'croissant' | 'latte'
export const SCAN_FOODS: readonly ScanFood[] = ['croissant', 'latte']

export interface FoodKeys {
  /** The outline draws over this range. */
  trace: readonly [number, number]
  /** Its name is printed beside the outline. */
  label: number
  /** The lit cutout becomes the baked sticker, and lifts. */
  cut: number
  /** The corner folds back over this range. */
  peel: readonly [number, number]
  /** It flies to its slot over this range; the range's end is the touchdown. */
  flight: readonly [number, number]
}

/** The keyframe table. */
export const TIMELINE = {
  /** The photo dims over this range. */
  dim: [0.08, 0.14] as const,
  /** How dark the dim gets. */
  dimDepth: 0.55,
  /** Where each step becomes the active one. */
  steps: [0, 0.14, 0.5] as const,
  status: { looking: 0.08, found: 0.42 },
  /** How far a corner folds back, as a fraction of the sticker's span. */
  peelDepth: 0.42,
  /** The fold lies back down over this share of the flight. */
  peelRelax: 0.25,
  foods: {
    croissant: { trace: [0.14, 0.28], label: 0.28, cut: 0.44, peel: [0.5, 0.56], flight: [0.56, 0.68] },
    latte: { trace: [0.28, 0.42], label: 0.42, cut: 0.47, peel: [0.7, 0.74], flight: [0.74, 0.86] },
  } satisfies Record<ScanFood, FoodKeys>,
} as const

const KCAL: Record<ScanFood, number> = { croissant: 457, latte: 60 }

/** Where a food is in its journey. */
export type FoodPhase = 'photo' | 'cut' | 'peel' | 'flight' | 'down'

export interface ScanStage {
  /** Position in `STAGES`: how many thresholds lie at or under `p`. */
  index: number
  /** Where this stage starts. */
  from: number
  /** The active step, 0 to 2. */
  step: 0 | 1 | 2
  status: 'none' | 'looking' | 'found'
  /** Foods whose name is printed on the photo. */
  labelled: readonly ScanFood[]
  phase: Record<ScanFood, FoodPhase>
  /** Foods on the page, in landing order. */
  landed: readonly ScanFood[]
  /** What the giant figure reads. */
  kcal: number
}

function phaseAt(p: number, keys: FoodKeys): FoodPhase {
  if (p >= keys.flight[1]) return 'down'
  if (p >= keys.flight[0]) return 'flight'
  if (p >= keys.peel[0]) return 'peel'
  if (p >= keys.cut) return 'cut'
  return 'photo'
}

function describe(p: number, index: number): ScanStage {
  const { steps, status, foods } = TIMELINE
  const phase = { croissant: phaseAt(p, foods.croissant), latte: phaseAt(p, foods.latte) }
  const landed = SCAN_FOODS.filter((id) => phase[id] === 'down').sort((a, b) => foods[a].flight[1] - foods[b].flight[1])
  return {
    index,
    from: p,
    step: p >= steps[2] ? 2 : p >= steps[1] ? 1 : 0,
    status: p >= status.found ? 'found' : p >= status.looking ? 'looking' : 'none',
    labelled: SCAN_FOODS.filter((id) => p >= foods[id].label),
    phase,
    landed,
    kcal: landed.reduce((sum, id) => sum + KCAL[id], 0),
  }
}

/** Every `p` at which something discrete happens, ascending, without repeats. */
export const THRESHOLDS: readonly number[] = [
  ...new Set([
    TIMELINE.dim[0],
    ...TIMELINE.steps.slice(1),
    TIMELINE.status.looking,
    TIMELINE.status.found,
    ...SCAN_FOODS.flatMap((id) => {
      const keys = TIMELINE.foods[id]
      return [keys.label, keys.cut, keys.peel[0], keys.flight[0], keys.flight[1]]
    }),
  ]),
].sort((a, b) => a - b)

/** The stages in order: `STAGES[0]` is the rest before anything happens, the last is the rest after. */
export const STAGES: readonly ScanStage[] = [0, ...THRESHOLDS].map((from, index) => describe(from, index))

/** How many thresholds lie at or under `p`. A threshold belongs to the stage it starts. */
export function stageIndexAt(p: number): number {
  if (!(p > 0)) return 0
  let index = 0
  while (index < THRESHOLDS.length && p >= THRESHOLDS[index]) index += 1
  return index
}

/** The discrete state of the scene at `p`. The same object for every `p` in a stage. */
export function stageAt(p: number): ScanStage {
  return STAGES[stageIndexAt(p)]
}

/* ── Continuous values ───────────────────────────────────────── */

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** Progress of `p` through `[from, to]`, held at 0 and 1 outside it. */
export function span(p: number, range: readonly [number, number]): number {
  return clamp01((p - range[0]) / (range[1] - range[0]))
}

const easeOut = (u: number) => 1 - (1 - u) ** 3
const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2)

/** Opacity of the dim laid over the photo. */
export function dimAt(p: number): number {
  return span(p, TIMELINE.dim) * TIMELINE.dimDepth
}

/** How much of a food's outline is drawn, 0 to 1. */
export function traceAt(p: number, id: ScanFood): number {
  return span(p, TIMELINE.foods[id].trace)
}

/**
 * Fold depth of a food's sticker. It opens fast and slows into the peel (so the corner is well
 * back by the middle of its range), then lies back down over the first quarter of the flight.
 */
export function peelAt(p: number, id: ScanFood): number {
  const { peel, flight } = TIMELINE.foods[id]
  if (p <= peel[0] || p >= flight[1]) return 0
  if (p < flight[0]) return TIMELINE.peelDepth * easeOut(span(p, peel))
  const relax = span(p, [flight[0], flight[0] + (flight[1] - flight[0]) * TIMELINE.peelRelax])
  return relax > 1 - 1e-9 ? 0 : TIMELINE.peelDepth * (1 - relax)
}

/** How far a food is along its flight, 0 (on the photo) to 1 (on its slot). Linear in `p`. */
export function flightAt(p: number, id: ScanFood): number {
  return span(p, TIMELINE.foods[id].flight)
}

/** A level box: its centre and its size. */
export interface Box {
  cx: number
  cy: number
  w: number
  h: number
}

export interface Pose {
  /** Centre. */
  x: number
  y: number
  /** Relative to the box it left from. */
  scale: number
  /** Degrees. */
  rotate: number
}

/** How far a sticker leans into its travel at the middle of a flight, in degrees. */
export const BANK = 5

/**
 * The flight's ease: in and out, cut at this share and stretched over the whole flight, so a
 * sticker comes down onto its slot with some speed left. It lands in the frame the figure starts
 * to count instead of hanging over the slot first.
 */
const LAND = 0.8
const easeLand = (u: number) => easeInOut(u * LAND) / easeInOut(LAND)

/**
 * Where a sticker is `t` of the way from `from` to `to`: on the quadratic arc whose control point
 * is the middle of the straight line lifted `lift` px toward the top of the screen, its size going
 * from one box's to the other's, turning to `tilt` and leaning into its travel on the way.
 * Exactly `from` at 0 and exactly `to` (at `tilt`) at 1.
 */
export function flightPose(from: Box, to: Box, tilt: number, lift: number, t: number): Pose {
  const u = easeLand(clamp01(t))
  const v = 1 - u
  const mx = (from.cx + to.cx) / 2
  const my = (from.cy + to.cy) / 2 - lift
  const dx = to.cx - from.cx
  const lean = Math.sin(Math.PI * u) * BANK * (dx === 0 ? Math.sign(tilt) || 1 : Math.sign(dx))
  return {
    x: v * v * from.cx + 2 * v * u * mx + u * u * to.cx,
    y: v * v * from.cy + 2 * v * u * my + u * u * to.cy,
    scale: 1 + (to.w / from.w - 1) * u,
    rotate: tilt * u + lean,
  }
}

/* ── Registration ────────────────────────────────────────────── */

/**
 * How wide each food's recorded bounds are beside its baked sticker's die-cut box, and where the
 * bounds' centre falls from the box's (as shares of the box's width). Fitted against the baked
 * files, so the sticker's food lies on the studio layer laid over the print (outlines.py).
 */
export const REGISTER: Record<ScanFood, { fit: number; dx: number; dy: number }> = {
  croissant: { fit: 0.9668, dx: -0.0008, dy: -0.0005 },
  latte: { fit: 0.9438, dx: 0, dy: 0.0076 },
}

/**
 * The baked sticker's die-cut box over a food in the photo, in the units of `bounds`, in the
 * sticker's aspect. At this box the sticker's food lies exactly on the photo's.
 */
export function registeredBox(id: ScanFood, bounds: { x: number; y: number; w: number; h: number }, aspect: number): Box {
  const { fit, dx, dy } = REGISTER[id]
  const w = bounds.w / fit
  return { cx: bounds.x + bounds.w / 2 - dx * w, cy: bounds.y + bounds.h / 2 - dy * w, w, h: w / aspect }
}

/* ── The narrow layout's lift ────────────────────────────────── */

/** The range over which a short stage brings the page up under the photo (the croissant's flight). */
export const RAISE: readonly [number, number] = [0.56, 0.66]

/** How far the page has been brought up, 0 to 1. */
export function raiseAt(p: number): number {
  return easeInOut(span(p, RAISE))
}
