import outlines from '../../foundation/scanOutlines.json'
import type { ScanFood } from './timeline'

/* The photo's size and each food's outline, bounds and label point, in photo pixels. */

export const PHOTO = { width: outlines.width, height: outlines.height } as const

interface OutlineFood {
  id: string
  d: string
  bounds: { x: number; y: number; w: number; h: number }
  labelAt: { x: number; y: number }
}

export const OUTLINES = Object.fromEntries((outlines.foods as OutlineFood[]).map((food) => [food.id, food])) as Record<
  ScanFood,
  OutlineFood
>
