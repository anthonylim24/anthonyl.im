import { describe, expect, it } from 'vitest'
import { FOOD_ORDER, FOODS, sampleDays } from '../../../foundation/content'
import { CAPTION, CLEAR, MIN_STICKER, fitPage, layoutHeap, smallestSticker, type Heap, type Point } from '../../../foundation/heap'
import type { FoodId } from '../../../foundation/stickers'
import { inviteCorner, sheetSize } from '../turn'

/*
 * The page turn's pages print their day's food as one heap sized to the paper. These are the
 * sheets the named screens get, with the field's words as tall as DayPage measures them there
 * (figure excluded, a few px to spare), and the figure PageTurn allows.
 */

interface Sheet {
  name: string
  w: number
  h: number
  words: number
  dense: boolean
}

const SCREENS: [string, number, number][] = [
  ['1440 × 900', 1440, 900],
  ['1280 × 720', 1280, 720],
  ['390 × 800', 390, 800],
  ['390 × 664', 390, 664],
  ['393 × 659', 393, 659],
  ['360 × 640', 360, 640],
]

const SHEETS: Sheet[] = SCREENS.map(([name, width, height]) => {
  const { w, h } = sheetSize(width, height)
  const dense = h < 560
  return { name, w, h, words: dense ? 274 : 314, dense }
})

const pad = (w: number) => Math.min(22, Math.max(16, 0.054 * w))

/** Today keeps clear of the resting corner's flap and crease, yesterday of where it shows under it. */
function lay(sheet: Sheet, foods: readonly FoodId[], page: 'today' | 'yesterday' = 'today') {
  const { flap, under } = inviteCorner(sheet)
  const room = {
    left: pad(sheet.w),
    right: sheet.w - pad(sheet.w),
    bottom: sheet.h - 14,
    avoid: page === 'today' ? [flap, under] : [under],
    more: 10,
    top: (figure: number) => sheet.words + 0.9 * figure + (sheet.dense ? 8 : 12),
  }
  const figure = { min: 56, base: Math.min(136, Math.round(sheet.w * 0.32)), max: Math.min(240, Math.round(sheet.w * 0.62)) }
  const fitted = fitPage(foods, room, figure)
  return { ...fitted, room, corner: room.avoid, limits: figure }
}

/** What a placed sticker covers, turned. */
function cover(sticker: Heap['stickers'][number]) {
  const rad = (sticker.tilt * Math.PI) / 180
  const c = Math.abs(Math.cos(rad))
  const s = Math.abs(Math.sin(rad))
  const x = (sticker.w * c + sticker.h * s) / 2
  const y = (sticker.w * s + sticker.h * c) / 2
  return { left: sticker.x - x, top: sticker.y - y, right: sticker.x + x, bottom: sticker.y + y }
}

type Box = ReturnType<typeof cover>

function captionBox(sticker: Heap['stickers'][number]): Box | null {
  if (sticker.captionY === undefined) return null
  const half = (FOODS[sticker.id].name.length * 7) / 2
  return { left: sticker.x - half, top: sticker.captionY, right: sticker.x + half, bottom: sticker.captionY + CAPTION.height }
}

/** Whether a box and a triangle overlap: no side of either separates them. */
function meets(box: Box, triangle: readonly Point[]): boolean {
  const xs = triangle.map((p) => p.x)
  const ys = triangle.map((p) => p.y)
  if (Math.max(...xs) <= box.left || Math.min(...xs) >= box.right || Math.max(...ys) <= box.top || Math.min(...ys) >= box.bottom) {
    return false
  }
  const corners = [
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
    { x: box.right, y: box.bottom },
    { x: box.left, y: box.bottom },
  ]
  return triangle.every((a, i) => {
    const b = triangle[(i + 1) % 3]
    const c = triangle[(i + 2) % 3]
    const side = (p: Point) => (p.x - a.x) * (a.y - b.y) + (p.y - a.y) * (b.x - a.x)
    const inward = Math.sign(side(c))
    return corners.some((p) => side(p) * inward > 0)
  })
}

const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const grow = (box: Box, by: number): Box => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by })

const days = sampleDays(new Date(2026, 11, 9))
const DAYS: [string, FoodId[], 'today' | 'yesterday'][] = [
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((count): [string, FoodId[], 'today'] => [`today with ${count}`, FOOD_ORDER.slice(0, count), 'today']),
  ['Tuesday', days.yesterday.meals.flatMap((meal) => meal.foods), 'yesterday'],
  ['Monday', days.twoDaysAgo.meals.flatMap((meal) => meal.foods), 'today'],
]

describe('a day page’s heap, at every named screen', () => {
  for (const sheet of SHEETS) {
    for (const [day, foods, page] of DAYS) {
      it(`prints every food of ${day} at ${sheet.name}, on the paper and clear of the corner`, () => {
        const { heap, figure, room, corner, limits } = lay(sheet, foods, page)
        expect(heap.rest).toEqual([])
        expect(heap.stickers.map((sticker) => sticker.id)).toEqual(foods)
        expect(smallestSticker(heap)).toBeGreaterThanOrEqual(MIN_STICKER - 0.5)
        expect(figure).toBeGreaterThanOrEqual(limits.min)
        expect(figure).toBeLessThanOrEqual(limits.max)
        const top = room.top(figure)
        for (const sticker of heap.stickers) {
          for (const box of [cover(sticker), captionBox(sticker)]) {
            if (!box) continue
            expect(box.left).toBeGreaterThanOrEqual(room.left - 0.5)
            expect(box.right).toBeLessThanOrEqual(room.right + 0.5)
            expect(box.top).toBeGreaterThanOrEqual(top - 0.5)
            expect(box.bottom).toBeLessThanOrEqual(room.bottom + 0.5)
            for (const triangle of corner) expect(meets(grow(box, CLEAR - 1), triangle)).toBe(false)
          }
        }
        // The field comes down no further than the corner, so the corner only ever lifts paper.
        expect(heap.edge).toBeLessThan(Math.min(...corner.flat().map((p) => p.y)))
      })
    }
  }
})

describe('the heap', () => {
  const desk = SHEETS[0]
  const phone = SHEETS[3]

  it('lays its first row across the field’s lower edge', () => {
    for (const sheet of [desk, phone]) {
      const { heap } = lay(sheet, FOOD_ORDER)
      const first = cover(heap.stickers[0])
      expect(first.top).toBeLessThan(heap.edge)
      expect(first.bottom).toBeGreaterThan(heap.edge)
      expect(heap.top).toBeLessThanOrEqual(first.top + 0.01)
    }
  })

  it('gives larger foods more paper, within the clamp', () => {
    const { heap } = lay(desk, FOOD_ORDER)
    const area = (id: FoodId) => {
      const sticker = heap.stickers.find((placed) => placed.id === id)
      return sticker ? sticker.w * sticker.h : 0
    }
    expect(area('croissant')).toBeGreaterThan(area('pancake'))
    expect(area('pancake')).toBeGreaterThan(area('latte'))
    const areas = heap.stickers.map((sticker) => sticker.w * sticker.h)
    expect(Math.max(...areas) / Math.min(...areas)).toBeLessThanOrEqual((1.25 / 0.8) ** 2 + 0.01)
  })

  it('tilts each sticker the other way from the one before it', () => {
    const { heap } = lay(desk, FOOD_ORDER)
    heap.stickers.slice(1).forEach((sticker, index) => expect(Math.sign(sticker.tilt)).toBe(-Math.sign(heap.stickers[index].tilt)))
  })

  it('is a heap, not a grid: without captions every sticker laps another', () => {
    const { heap } = lay(phone, FOOD_ORDER)
    expect(heap.captioned).toBe(false)
    const boxes = heap.stickers.map(cover)
    boxes.forEach((box, index) => expect(boxes.some((other, at) => at !== index && overlap(box, other))).toBe(true))
  })

  it('prints a name and kilocalories under each sticker only where they fit clear of every sticker', () => {
    const { heap } = lay(desk, FOOD_ORDER.slice(0, 2))
    expect(heap.captioned).toBe(true)
    const stickers = heap.stickers.map(cover)
    const captions = heap.stickers.map(captionBox).filter((box): box is Box => box !== null)
    expect(captions).toHaveLength(2)
    for (const caption of captions) {
      for (const sticker of stickers) expect(overlap(caption, sticker)).toBe(false)
    }
    expect(overlap(captions[0], captions[1])).toBe(false)
    expect(lay(phone, FOOD_ORDER).heap.captioned).toBe(false)
  })

  it('keeps the captions on one line well clear of each other, so two names never read as one', () => {
    // Printed widths at most: a name 7.9px a character (13.5px semibold), its kilocalories 6.5px (12.5px bold).
    const printed = (id: FoodId) => Math.max(FOODS[id].name.length * 7.9, `${FOODS[id].kcal} kcal`.length * 6.5)
    let pairs = 0
    for (const sheet of SHEETS) {
      for (const [, foods, page] of DAYS) {
        const { heap } = lay(sheet, foods, page)
        if (!heap.captioned) continue
        const lines = new Map<number, Heap['stickers']>()
        for (const sticker of heap.stickers) {
          const line = Math.round(sticker.captionY ?? 0)
          lines.set(line, [...(lines.get(line) ?? []), sticker])
        }
        for (const row of lines.values()) {
          const sorted = [...row].sort((a, b) => a.x - b.x)
          sorted.slice(1).forEach((sticker, index) => {
            const before = sorted[index]
            pairs += 1
            expect(sticker.x - printed(sticker.id) / 2 - (before.x + printed(before.id) / 2)).toBeGreaterThanOrEqual(16)
          })
        }
      }
    }
    expect(pairs).toBeGreaterThan(0)
  })

  it('shrinks the figure before the food on a short sheet, and gives a light day’s spare room to the figure', () => {
    const short = lay(phone, FOOD_ORDER)
    expect(short.figure).toBeLessThan(short.limits.base)
    expect(lay(desk, FOOD_ORDER).figure).toBeGreaterThanOrEqual(lay(desk, FOOD_ORDER).limits.base)
    const light = lay(desk, FOOD_ORDER.slice(0, 2))
    expect(light.figure).toBeGreaterThan(light.limits.base)
  })

  it('is the same heap for the same day and room', () => {
    const once = lay(phone, FOOD_ORDER)
    const again = lay(phone, FOOD_ORDER)
    expect(again.heap).toEqual(once.heap)
    expect(again.figure).toBe(once.figure)
  })

  it('leaves foods off only where the paper truly cannot hold them, and never all of them', () => {
    const narrow: Sheet = { name: '300 × 480', w: 300, h: 480, words: 270, dense: true }
    for (let count = 2; count <= 6; count += 1) expect(lay(narrow, FOOD_ORDER.slice(0, count)).heap.rest).toEqual([])
    const full = lay(narrow, FOOD_ORDER).heap
    expect(full.stickers.length).toBeGreaterThan(4)
    expect(full.stickers.length + full.rest.length).toBe(9)
    expect(smallestSticker(full)).toBeGreaterThanOrEqual(MIN_STICKER - 0.5)
    // A room with space for nothing still shows one food.
    const tiny = layoutHeap(FOOD_ORDER, { left: 0, right: 60, top: 0, bottom: 40 })
    expect(tiny.stickers).toHaveLength(1)
    expect(tiny.rest).toHaveLength(8)
  })
})
