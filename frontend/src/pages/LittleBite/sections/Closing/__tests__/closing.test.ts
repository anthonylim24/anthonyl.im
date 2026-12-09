import { describe, expect, it, vi } from 'vitest'
import { foldShape, polygonArea } from '../../../foundation/foldGeometry'
import { FOOD_ORDER } from '../../../foundation/content'
import { STICKERS } from '../../../foundation/stickers'
import {
  BITES,
  DISC,
  HEAP_MAX,
  MARK_BOX,
  PEEL_HOT,
  PEEL_PULL,
  PEEL_REST,
  heapSpots,
  markFoldDepth,
  markPeel,
  markSilhouette,
  pulledPeel,
  stampCorner,
  stampUncovered,
  type HeapSpot,
} from '../markGeometry'
import { pageAddress, sharePage } from '../share'

describe('markFoldDepth', () => {
  it('is flat at no peel', () => {
    expect(markFoldDepth(0)).toBe(0)
    expect(markFoldDepth(-1)).toBe(0)
    expect(markFoldDepth(Number.NaN)).toBe(0)
  })

  it('puts the fold line the asked fraction of the way across the disc', () => {
    for (const peel of [PEEL_REST, PEEL_HOT, 0.5, 1]) {
      const shape = foldShape(MARK_BOX, MARK_BOX, 'br', 45, markFoldDepth(peel))
      // Signed distance from the disc's centre to the fold line, along the normal.
      const toLine = (shape.p[0] - DISC.cx) * shape.n[0] + (shape.p[1] - DISC.cy) * shape.n[1]
      expect((DISC.r - toLine) / (2 * DISC.r)).toBeCloseTo(peel, 6)
    }
  })

  it('lifts a real piece of the disc at the resting pose, and more when hot', () => {
    const rest = markFoldDepth(PEEL_REST)
    const hot = markFoldDepth(PEEL_HOT)
    expect(rest).toBeGreaterThan(0.2)
    expect(hot).toBeGreaterThan(rest)
    expect(hot).toBeLessThan(0.5)
    const area = (depth: number) => polygonArea(foldShape(MARK_BOX, MARK_BOX, 'br', 45, depth).flap)
    expect(area(hot)).toBeGreaterThan(area(rest))
  })

  it('works at other fold angles', () => {
    const shape = foldShape(MARK_BOX, MARK_BOX, 'br', 30, markFoldDepth(0.3, 30))
    const toLine = (shape.p[0] - DISC.cx) * shape.n[0] + (shape.p[1] - DISC.cy) * shape.n[1]
    expect((DISC.r - toLine) / (2 * DISC.r)).toBeCloseTo(0.3, 6)
  })
})

describe('the pulled corner', () => {
  it('starts a drag from the peel the corner is at', () => {
    for (const peel of [PEEL_REST, PEEL_HOT, 0.4]) expect(markPeel(markFoldDepth(peel))).toBeCloseTo(peel, 6)
    expect(markPeel(0)).toBe(0)
  })

  it('moves the fold half as far as the hand, so the lifted piece stays under the finger', () => {
    const travel = 40
    const fold = (markFoldDepth(pulledPeel(PEEL_REST, travel)) - markFoldDepth(PEEL_REST)) * MARK_BOX * Math.SQRT2
    expect(fold).toBeCloseTo(travel / 2, 6)
  })

  it('lays flat when pushed back, and never passes the furthest pull', () => {
    expect(pulledPeel(PEEL_REST, -10_000)).toBe(0)
    expect(pulledPeel(PEEL_REST, 10_000)).toBeLessThanOrEqual(PEEL_PULL)
    expect(pulledPeel(PEEL_REST, 300)).toBeGreaterThan(pulledPeel(PEEL_REST, 200))
  })

  it('keeps the lifted piece inside the mark’s box at the furthest pull', () => {
    const shape = foldShape(MARK_BOX, MARK_BOX, 'br', 45, markFoldDepth(PEEL_PULL))
    // The lifted part of the disc, mirrored across the fold: sample the rim beyond the line.
    const [nx, ny] = shape.n
    const line = shape.p[0] * nx + shape.p[1] * ny
    for (let a = 0; a < 360; a += 2) {
      const x = DISC.cx + DISC.r * Math.cos((a * Math.PI) / 180)
      const y = DISC.cy + DISC.r * Math.sin((a * Math.PI) / 180)
      const past = x * nx + y * ny - line
      if (past <= 0) continue
      const [mx, my] = [x - 2 * past * nx, y - 2 * past * ny]
      expect(Math.min(mx, my)).toBeGreaterThanOrEqual(0)
      expect(Math.max(mx, my)).toBeLessThanOrEqual(MARK_BOX)
    }
  })
})

describe('the stamp under the corner', () => {
  // The stamp as the page prints it, in the box's px: about 74 by 48 at 1440, and 99 by 62 on a
  // phone, where its type is set larger against the mark's smaller scale.
  const sizes = [
    { w: 74, h: 48 },
    { w: 99, h: 62 },
  ]

  it('is hidden at the resting peel, whatever its size', () => {
    for (const { w, h } of [...sizes, { w: 140, h: 90 }]) expect(stampUncovered(PEEL_REST, w, h)).toBe(0)
  })

  it('is uncovered from its corner as the corner is pulled, and whole before the furthest pull', () => {
    for (const { w, h } of sizes) {
      expect(stampUncovered(PEEL_HOT, w, h)).toBeLessThan(0.5)
      expect(stampUncovered(0.3, w, h)).toBeGreaterThan(stampUncovered(PEEL_HOT, w, h))
      expect(stampUncovered(pulledPeel(PEEL_REST, 10_000) - 0.02, w, h)).toBe(1)
    }
    // At 1440, most of it by a third of the disc, all of it soon after.
    expect(stampUncovered(1 / 3, 74, 48)).toBeGreaterThan(0.75)
    expect(stampUncovered(0.38, 74, 48)).toBe(1)
  })

  it('lies on the disc, clear of the bites, so none of it shows through them', () => {
    const { x, y } = stampCorner()
    for (const { w, h } of sizes) {
      for (const [px, py] of [[x, y], [x - w, y], [x, y - h], [x - w, y - h]]) {
        expect(Math.hypot(px - DISC.cx, py - DISC.cy)).toBeLessThan(DISC.r)
        for (const bite of BITES) expect(Math.hypot(px - bite.cx, py - bite.cy)).toBeGreaterThan(bite.r)
      }
    }
  })
})

describe('markSilhouette', () => {
  it('is a data URL of the padded box', () => {
    const url = markSilhouette()
    expect(url.startsWith('url("data:image/svg+xml,')).toBe(true)
    const svg = decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2))
    expect(svg).toContain(`viewBox='0 0 ${MARK_BOX} ${MARK_BOX}'`)
    expect(svg.match(/<circle/g)).toHaveLength(4)
  })
})

/** A sticker's die-cut outline on the mark, as points in the padded box's px (the path's own points). */
function silhouette(spot: HeapSpot): [number, number][] {
  const { w, h, outline } = STICKERS[spot.id]
  const numbers = (outline.match(/-?\d*\.?\d+/g) ?? []).map(Number)
  const scale = spot.width
  const height = (spot.width * h) / w
  const rad = (spot.tilt * Math.PI) / 180
  const points: [number, number][] = []
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    // The path is in fractions of the width, y down from the box's top.
    const x = numbers[i] * scale - spot.width / 2
    const y = numbers[i + 1] * scale - height / 2
    points.push([spot.cx + x * Math.cos(rad) - y * Math.sin(rad), spot.cy + x * Math.sin(rad) + y * Math.cos(rad)])
  }
  return points
}

describe('heapSpots', () => {
  it('prints the latest five landed, in landing order, once each', () => {
    expect(heapSpots([]).length).toBe(0)
    expect(heapSpots(['croissant', 'latte']).map((spot) => spot.id)).toEqual(['croissant', 'latte'])
    expect(heapSpots(['latte', 'latte', 'rice']).map((spot) => spot.id)).toEqual(['latte', 'rice'])
    expect(heapSpots(FOOD_ORDER).map((spot) => spot.id)).toEqual(FOOD_ORDER.slice(-HEAP_MAX))
    expect(HEAP_MAX).toBe(5)
  })

  it('keeps every sticker, whatever the food, on the disc and out of the bites', () => {
    // Every food in every place of every heap: a place holds whichever food landed in that turn.
    for (let count = 1; count <= HEAP_MAX; count++) {
      for (const food of FOOD_ORDER) {
        const others = FOOD_ORDER.filter((id) => id !== food)
        for (let place = 0; place < count; place++) {
          const day = [...others.slice(0, place), food, ...others.slice(place, count - 1)]
          const spot = heapSpots(day)[place]
          expect(spot.id).toBe(food)
          for (const [x, y] of silhouette(spot)) {
            const where = `${food} in place ${place + 1} of ${count}`
            expect(Math.hypot(x - DISC.cx, y - DISC.cy), where).toBeLessThan(DISC.r)
            for (const bite of BITES) expect(Math.hypot(x - bite.cx, y - bite.cy), where).toBeGreaterThan(bite.r + 4)
          }
        }
      }
    }
  })

  it('sizes by kilocalories, so the latte is smaller than the croissant', () => {
    const [croissant, latte] = heapSpots(['croissant', 'latte'])
    expect(latte.width).toBeLessThan(croissant.width)
    expect(latte.width).toBeGreaterThan(croissant.width / 2)
  })
})

describe('sharePage', () => {
  const data = { title: 'Little Bite', url: 'https://example.test/littlebite' }

  it('uses the share sheet where there is one, and copies nothing', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('shared')
    expect(share).toHaveBeenCalledWith(data)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('does nothing more when the visitor closes the sheet', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('dismissed')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the address when the sheet refuses', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('copied')
    expect(writeText).toHaveBeenCalledWith(data.url)
  })

  it('copies the address where there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ writeText }, data)).toBe('copied')
  })

  it('falls back to the old copy, and says so when nothing worked', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('blocked'))
    expect(await sharePage({ writeText, legacyCopy: () => true }, data)).toBe('copied')
    expect(await sharePage({ writeText, legacyCopy: () => false }, data)).toBe('failed')
    expect(await sharePage({}, data)).toBe('failed')
  })
})

describe('pageAddress', () => {
  it('drops the hash and the query', () => {
    expect(pageAddress({ origin: 'https://example.test', pathname: '/preview/pr/7/littlebite' })).toBe(
      'https://example.test/preview/pr/7/littlebite',
    )
  })
})
