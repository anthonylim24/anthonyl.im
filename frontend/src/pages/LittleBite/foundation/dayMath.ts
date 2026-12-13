import { FOODS } from './content'
import { formatFigure } from './figures'
import { STICKERS, stickerSide, type FoodId } from './stickers'

/** The sum of the foods on the page. */
export function dayTotals(landed: readonly FoodId[]): { kcal: number; protein: number; carbs: number; fat: number } {
  const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  for (const id of new Set(landed)) {
    const food = FOODS[id]
    if (!food) continue
    totals.kcal += food.kcal
    totals.protein += food.protein
    totals.carbs += food.carbs
    totals.fat += food.fat
  }
  // The journal rounds after summing. Rounding each food loses two grams of protein in the pictured day.
  return {
    kcal: totals.kcal,
    protein: Math.round(totals.protein),
    carbs: Math.round(totals.carbs),
    fat: Math.round(totals.fat),
  }
}

/**
 * The line under the figure. Nothing eaten: `of 2,000 kcal`. Under or at the goal:
 * `1,483 left of 2,000`. Past it: `369 over` (set in black weight) + `the 2,000 kcal goal`.
 */
export function goalLine(kcal: number, goal: number): { strong?: string; rest: string } {
  const eaten = Math.round(kcal)
  const target = Math.round(goal)
  if (eaten <= 0) return { rest: `of ${formatFigure(target)} kcal` }
  if (eaten > target) return { strong: `${formatFigure(eaten - target)} over`, rest: `the ${formatFigure(target)} kcal goal` }
  return { rest: `${formatFigure(target - eaten)} left of ${formatFigure(target)}` }
}

/** `goalLine` as one string, for labels and live regions. */
export function goalLineText(kcal: number, goal: number): string {
  const line = goalLine(kcal, goal)
  return line.strong ? `${line.strong} ${line.rest}` : line.rest
}

/** A meal's rows: the fewest that hold it at three a row, filled evenly, longer rows first. */
export function mealRows<T>(items: readonly T[], perRow = 3): T[][] {
  const rowCount = Math.ceil(items.length / perRow)
  const rows: T[][] = []
  let at = 0
  for (let row = 0; row < rowCount; row += 1) {
    const size = Math.ceil((items.length - at) / (rowCount - row))
    rows.push(items.slice(at, at + size))
    at += size
  }
  return rows
}

/** No sticker on a meal's row is taller than this many base units (the app's ceiling on a tall food). */
const ROW_CEILING = 1.2

/** A food's width on a meal's row, in base units: its area follows its kilocalories, in its own aspect. */
export function cellScale(id: FoodId): number {
  const meta = STICKERS[id]
  const aspect = meta.w / meta.h
  const side = stickerSide(FOODS[id].kcal, 1)
  const width = Math.min(side * Math.sqrt(aspect), ROW_CEILING * aspect)
  return Math.round(width * 1000) / 1000
}
