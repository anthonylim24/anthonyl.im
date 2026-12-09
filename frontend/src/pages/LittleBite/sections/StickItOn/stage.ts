import { WALL } from '../../foundation/content'
import { cellScale } from '../../foundation/dayMath'
import { STICKERS, type FoodId } from '../../foundation/stickers'
import type { Point } from './stickState'

/*
 * Where everything in Stick it on lies, as a pure function of the stage's size. The stage is one
 * small viewport tall (taller only where the least of everything still does not fit), and the top
 * bar covers its first 56px. On it: the tomato field from the top down to `edge`, holding the
 * day's words (eyebrow, the giant figure, the goal line and the macros); the wall, which the
 * field's edge crosses; and the backing sheet at the foot.
 *
 * Two arrangements:
 *   side     (from 900px wide) the words over the sheet on the left, the wall down the right.
 *   stacked  (narrower) the words, then the wall across the field's edge, then the sheet.
 *
 * Each size is spent between its least and its most by one share `s`, the largest the height
 * allows. On a phone the wall takes its share first, so a full page is a sheet of stickers.
 * StickItOn.tsx prints exactly these boxes.
 */

/** The fixed top bar, which lies over the stage's first pixels. */
export const BAR = 56

export type StageMode = 'side' | 'stacked'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The backing sheet's insides, relative to its own box. */
export interface SheetLayout {
  /** The sheet's line ("Tap a sticker to stick it on."). */
  line: Box
  /** The cells: `across` to a row, four over three or seven in one row. */
  cells: Box
  cell: number
  across: number
  columnGap: number
  rowGap: number
  /** The kilocalories under a cell: the gap above them, then their line. */
  caption: number
  /** "Start the day over": in the eighth place beside the wall's foot, else at the end of the line's row. */
  reset: Box
  resetAlign: 'start' | 'end'
}

export interface StageLayout {
  mode: StageMode
  /** The stage's height; more than the viewport only when the least of everything needs it. */
  height: number
  /** The field's lower edge, from the stage's top. */
  edge: number
  /** Font size of the giant figure. */
  figure: number
  /** The day's words on the field: the eyebrow at its top, the figure, line and macros at its foot. */
  words: Box
  /** Height of the eyebrow's row at the top of `words`. */
  eyebrow: number
  /** The wall's box. Spots are fractions of it (`WALL_SPOTS`). */
  wall: Box
  /** A food's die-cut width on the wall is `base × cellScale(id)`. */
  base: number
  /** The backing sheet. */
  tray: Box
  sheet: SheetLayout
}

/** The widest figure the day reaches ("2,369"), in ems of the figure. */
const FIGURE_EM = 2.2
/** Heights under the figure: the goal line (plus a tenth of the figure) and the three macros. */
const GOAL = 24
const MACROS = 66
/** A control's height, for the reset when it shares the line's row, and the width kept for it there. */
const CONTROL = 44
const RESET_WIDTH = 184
const CONTENT_MAX = 1312
export const SIDE_FROM = 900

interface Range {
  min: number
  max: number
}

interface Metrics {
  /** The words: room under the bar, the eyebrow's row, the least gap above the figure, room under the macros. */
  wordsTop: number
  eyebrow: number
  wordsGap: number
  wordsFoot: number
  figure: Range
  cell: Range
  /** The sheet: room above, the line's row, the gap under it, a caption, gaps between cells, room below. */
  tray: { top: number; line: number; lineGap: number; caption: number; rowGap: number; columnGap: number; bottom: number }
  /** Whether the reset takes the eighth place under four over three (else it shares the line's row). */
  eighth: boolean
}

const SIDE: Metrics & {
  gutter: number
  wallTop: number
  wallBottom: number
  /** Where the field's edge crosses the wall, as a share of the wall's height from its top. */
  cross: { min: number; ideal: number; max: number }
} = {
  wordsTop: 16,
  eyebrow: 28,
  wordsGap: 12,
  wordsFoot: 28,
  figure: { min: 168, max: 320 },
  cell: { min: 64, max: 120 },
  tray: { top: 20, line: 24, lineGap: 12, caption: 22, rowGap: 12, columnGap: 16, bottom: 24 },
  eighth: true,
  gutter: 24,
  wallTop: 16,
  wallBottom: 20,
  cross: { min: 0.35, ideal: 0.45, max: 0.62 },
}

const STACKED: Metrics & {
  /** The wall's least height, as a share of its height at its full width. */
  wallMin: number
  /** The share at which the wall has grown to its full size; the figure and the cells grow on to 1. */
  wallFirst: number
  /** Under 600px wide the wall runs out to this far from the screen's sides, past the page margin. */
  wallEdge: number
  /** Between the wall's foot and the sheet. */
  trayGap: number
} = {
  wordsTop: 10,
  eyebrow: 24,
  wordsGap: 8,
  wordsFoot: 10,
  figure: { min: 88, max: 320 },
  cell: { min: 60, max: 104 },
  // No kilocalories under the cells on a phone: the room goes to the wall.
  tray: { top: 8, line: 44, lineGap: 8, caption: 0, rowGap: 8, columnGap: 8, bottom: 12 },
  eighth: false,
  wallMin: 0.5,
  wallFirst: 0.55,
  wallEdge: 6,
  trayGap: 8,
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const lerp = (from: number, to: number, t: number) => from + (to - from) * t

/** Page margins, as the rest of the page has them. */
function pageMargin(width: number): number {
  return width >= 1100 ? 64 : width >= 600 ? 32 : 20
}

/** The largest share in [0, 1] whose need fits `room`. Every need here grows with the share. */
function share(need: (s: number) => number, room: number): number {
  if (need(1) <= room) return 1
  if (need(0) >= room) return 0
  let low = 0
  let high = 1
  for (let step = 0; step < 32; step += 1) {
    const mid = (low + high) / 2
    if (need(mid) <= room) low = mid
    else high = mid
  }
  return low
}

/** Height of the words from the stage's top to the macros' foot, for a figure of `figure` px. */
function wordsNeed(m: Metrics, figure: number): number {
  return BAR + m.wordsTop + m.eyebrow + m.wordsGap + 0.9 * figure + GOAL + MACROS + m.wordsFoot
}

/**
 * Where the reset shares the line's row, the row is a control's height. It takes the eighth place
 * only where that place is as wide as the reset, so its label never wraps.
 */
function resetInLine(m: Metrics, across: number, width: number, cell: number): boolean {
  return across === 7 || !m.eighth || width - 3 * (cell + m.tray.columnGap) < RESET_WIDTH
}

function lineRow(m: Metrics, across: number, width: number, cell: number): number {
  return resetInLine(m, across, width, cell) ? Math.max(CONTROL, m.tray.line) : m.tray.line
}

function trayNeed(m: Metrics, across: number, width: number, cell: number): number {
  const t = m.tray
  const rows = Math.ceil(7 / across)
  return t.top + lineRow(m, across, width, cell) + t.lineGap + rows * (cell + t.caption) + (rows - 1) * t.rowGap + t.bottom
}

/** The widest cell that `across` to a row allows in `width`. */
function widest(m: Metrics, width: number, across: number): number {
  return (width - (across - 1) * m.tray.columnGap) / across
}

function sheetLayout(m: Metrics, mode: StageMode, width: number, across: number, cell: number): SheetLayout {
  const t = m.tray
  const line = lineRow(m, across, width, cell)
  const inLine = resetInLine(m, across, width, cell)
  // Stacked, the cells spread to the sheet's full width; beside the wall they keep their gap.
  const columnGap = mode === 'stacked' && across > 1 ? Math.floor((width - across * cell) / (across - 1)) : t.columnGap
  const rows = Math.ceil(7 / across)
  const cellsWidth = mode === 'stacked' ? width : across * cell + (across - 1) * columnGap
  const cells = { x: 0, y: t.top + line + t.lineGap, width: cellsWidth, height: rows * (cell + t.caption) + (rows - 1) * t.rowGap }
  const eighth = 3 * (cell + columnGap)
  const reset: Box = inLine
    ? { x: width - RESET_WIDTH, y: t.top, width: RESET_WIDTH, height: line }
    : { x: eighth, y: cells.y + cell + t.caption + t.rowGap, width: width - eighth, height: cell }
  return {
    line: { x: 0, y: t.top, width: inLine ? width - RESET_WIDTH - 12 : width, height: line },
    cells,
    cell,
    across,
    columnGap,
    rowGap: t.rowGap,
    caption: t.caption,
    reset,
    resetAlign: inLine ? 'end' : 'start',
  }
}

interface Plan {
  across: number
  figure: number
  cell: number
  /** The wall's height, where it stands under the words. */
  wall: number
  /** Height the plan needs as grown, and at its least. */
  need: number
  floor: number
  score: number
}

/**
 * The better way to hold seven cells (one row, or four over three), each grown as far as the
 * height allows: one that fits beats one that does not, then the one whose sizes are nearer their
 * most. One row is a plan only where its cells are still a good size.
 */
function bestPlan(plans: (Plan | null)[], height: number): Plan {
  const usable = plans.filter((plan): plan is Plan => plan !== null)
  return usable.sort((a, b) => Number(b.need <= height) - Number(a.need <= height) || b.score - a.score)[0]
}

function sideLayout(width: number, height: number): StageLayout {
  const m = SIDE
  const margin = pageMargin(width)
  const content = Math.min(CONTENT_MAX, width - 2 * margin)
  const left = (width - content) / 2
  // Six of twelve columns for the words and the sheet; the other six and the gutter for the wall.
  const column = (content - m.gutter) / 2
  const figureMax = Math.min(m.figure.max, column / FIGURE_EM)
  const figureMin = Math.min(m.figure.min, figureMax)

  const plans = [7, 4].map((across): Plan | null => {
    const cellMax = Math.min(m.cell.max, widest(m, column, across))
    if (across === 7 && cellMax < m.cell.min) return null
    const cellMin = Math.min(m.cell.min, cellMax)
    const need = (s: number) => wordsNeed(m, lerp(figureMin, figureMax, s)) + trayNeed(m, across, column, lerp(cellMin, cellMax, s))
    const s = share(need, height)
    const figure = lerp(figureMin, figureMax, s)
    const cell = lerp(cellMin, cellMax, s)
    return { across, figure, cell, wall: 0, need: need(s), floor: need(0), score: figure / figureMax + 1.5 * (cell / m.cell.max) }
  })
  const plan = bestPlan(plans, height)
  const stage = Math.max(height, plan.floor)
  const tray = trayNeed(m, plan.across, column, plan.cell)
  // Once the figure and the cells are at their largest, what the height has to spare opens half
  // above the eyebrow and half under the sheet, so the page stays in the middle of a tall screen.
  const spare = Math.max(0, stage - plan.need) / 2
  const edge = stage - tray - spare

  // The wall: the right half at its aspect, crossed by the edge between `cross.min` and
  // `cross.max` of its height, never under the bar and never off the stage's foot.
  const below = stage - m.wallBottom - edge
  const above = edge - BAR - m.wallTop
  const wallHeight = Math.min((column + m.gutter) / WALL.large.aspect, below / (1 - m.cross.max), above / m.cross.min)
  const wallWidth = wallHeight * WALL.large.aspect
  const cross = clamp(m.cross.ideal, 1 - below / wallHeight, above / wallHeight)

  const wordsTop = BAR + m.wordsTop + spare
  return {
    mode: 'side',
    height: stage,
    edge,
    figure: plan.figure,
    words: { x: left, y: wordsTop, width: column, height: edge - m.wordsFoot - wordsTop },
    eyebrow: m.eyebrow,
    wall: { x: left + content - wallWidth, y: edge - cross * wallHeight, width: wallWidth, height: wallHeight },
    base: wallWidth * WALL.large.base,
    tray: { x: left, y: edge, width: column, height: tray },
    sheet: sheetLayout(m, 'side', column, plan.across, plan.cell),
  }
}

function stackedLayout(width: number, height: number): StageLayout {
  const m = STACKED
  const margin = pageMargin(width)
  const content = Math.min(CONTENT_MAX, width - 2 * margin)
  const left = (width - content) / 2
  const figureMax = Math.min(m.figure.max, content / FIGURE_EM, content * 0.36)
  const figureMin = Math.min(m.figure.min, figureMax)
  const span = width < 600 ? width - 2 * m.wallEdge : content
  const wallMax = span / WALL.small.aspect
  const wallMin = wallMax * m.wallMin
  const wallAt = (s: number) => lerp(wallMin, wallMax, Math.min(1, s / m.wallFirst))

  const plans = [7, 4].map((across): Plan | null => {
    const cellMax = Math.min(m.cell.max, widest(m, content, across))
    if (across === 7 && cellMax < m.cell.min) return null
    const cellMin = Math.min(m.cell.min, cellMax)
    const need = (s: number) =>
      wordsNeed(m, lerp(figureMin, figureMax, s)) + wallAt(s) + m.trayGap + trayNeed(m, across, content, lerp(cellMin, cellMax, s))
    const s = share(need, height)
    const cell = lerp(cellMin, cellMax, s)
    return {
      across,
      figure: lerp(figureMin, figureMax, s),
      cell,
      wall: wallAt(s),
      need: need(s),
      floor: need(0),
      score: 2 * s + cell / m.cell.max,
    }
  })
  const plan = bestPlan(plans, height)
  const stage = Math.max(height, plan.floor)
  const wallWidth = plan.wall * WALL.small.aspect
  const tray = trayNeed(m, plan.across, content, plan.cell)
  // What the height has to spare goes above the eyebrow and between the wall and the sheet.
  const spare = Math.max(0, stage - plan.need) / 2
  const wordsTop = BAR + m.wordsTop + spare
  const wallTop = wordsNeed(m, plan.figure) + spare

  return {
    mode: 'stacked',
    height: stage,
    edge: wallTop + plan.wall / 2,
    figure: plan.figure,
    words: { x: left, y: wordsTop, width: content, height: wallTop - m.wordsFoot - wordsTop },
    eyebrow: m.eyebrow,
    wall: { x: (width - wallWidth) / 2, y: wallTop, width: wallWidth, height: plan.wall },
    base: wallWidth * WALL.small.base,
    tray: { x: left, y: stage - tray, width: content, height: tray },
    sheet: sheetLayout(m, 'stacked', content, plan.across, plan.cell),
  }
}

/** The whole stage for a box `width × height` (the stage's own size: the page's width, 100svh). */
export function stageLayout(width: number, height: number): StageLayout {
  return width >= SIDE_FROM ? sideLayout(width, height) : stackedLayout(width, height)
}

/** A food's die-cut on the wall, px. */
export function wallSize(layout: StageLayout, id: FoodId): { width: number; height: number } {
  const width = layout.base * cellScale(id)
  return { width, height: (width * STICKERS[id].h) / STICKERS[id].w }
}

/**
 * The nearest point to `at` (fractions of the wall box) at which a food's die-cut, turned by
 * `tilt` degrees, lies wholly inside the wall box: on the stage, under the bar, off the words.
 */
export function clampToWall(layout: StageLayout, id: FoodId, tilt: number, at: Point): Point {
  const { width, height } = wallSize(layout, id)
  const turn = (Math.abs(tilt) * Math.PI) / 180
  const halfX = (width * Math.cos(turn) + height * Math.sin(turn)) / 2 / layout.wall.width
  const halfY = (width * Math.sin(turn) + height * Math.cos(turn)) / 2 / layout.wall.height
  const inside = (value: number, half: number) => (half >= 0.5 ? 0.5 : clamp(value, half, 1 - half))
  return { x: inside(at.x, halfX), y: inside(at.y, halfY) }
}

/** The least height the stage takes at this width. */
export function stageFloor(width: number): number {
  return stageLayout(width, 0).height
}
