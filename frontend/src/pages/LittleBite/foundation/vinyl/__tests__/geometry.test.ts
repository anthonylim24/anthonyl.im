import { describe, expect, it } from 'vitest'
import { STICKERS } from '../../stickers'
import {
  contains,
  curlFor,
  curlPoint,
  hitTest,
  lobeMargin,
  outlineShape,
  peelFor,
  peeledFraction,
  reachFor,
  shapeArea,
  support,
  MAX_TURN,
  type Curl,
  type Peel,
  type Shape,
} from '../geometry'

/** A 200 × 100 rectangle about the origin, as the outline path the manifest would hold. */
const RECT = 'M0 0L1 0L1 0.5L0 0.5Z'
const rect = outlineShape(RECT, 200, 100)

const near = (a: number, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits)

describe('outlineShape', () => {
  it('lays the outline over the die-cut box, centered on the origin', () => {
    expect(rect).toHaveLength(1)
    const xs = rect[0].map((p) => p.x)
    const ys = rect[0].map((p) => p.y)
    expect(Math.min(...xs)).toBe(-100)
    expect(Math.max(...xs)).toBe(100)
    expect(Math.min(...ys)).toBe(-50)
    expect(Math.max(...ys)).toBe(50)
    near(shapeArea(rect), 200 * 100)
  })

  it('reads every food in the manifest into a shape that fills most of its box', () => {
    for (const id of ['croissant', 'latte', 'bacon', 'cupcake'] as const) {
      const meta = STICKERS[id]
      const shape = outlineShape(meta.outline, meta.w, meta.h)
      const fill = shapeArea(shape) / (meta.w * meta.h)
      expect(fill).toBeGreaterThan(0.5)
      expect(fill).toBeLessThanOrEqual(1.01)
      expect(contains(shape, { x: 0, y: 0 })).toBe(true)
    }
  })
})

describe('hit testing', () => {
  const at = (cx: number, angle = 0) => ({ shape: rect, placed: { cx, cy: 0, angle, scale: 1 } })

  it('finds the topmost sticker under the point', () => {
    const bottom = { ...at(0), name: 'bottom' }
    const top = { ...at(150), name: 'top' }
    expect(hitTest([bottom, top], { x: 60, y: 0 })?.name).toBe('top')
    expect(hitTest([bottom, top], { x: -60, y: 0 })?.name).toBe('bottom')
    expect(hitTest([bottom, top], { x: 0, y: 80 })).toBeNull()
  })

  it('follows the sticker’s tilt', () => {
    const turned = at(0, Math.PI / 2)
    // Turned a quarter, the 200-wide sticker is 200 tall.
    expect(hitTest([turned], { x: 0, y: 90 })).not.toBeNull()
    expect(hitTest([turned], { x: 90, y: 0 })).toBeNull()
  })
})

describe('reachFor', () => {
  it('is zero until something is pulled', () => {
    expect(reachFor(0, 20)).toBe(0)
    expect(reachFor(-5, 20)).toBe(0)
  })

  it('moves the lifted edge exactly as far as the pull, on the cylinder and past it', () => {
    const R = 20
    for (const pulled of [1, 10, 40, Math.PI * R, 150]) {
      const reach = reachFor(pulled, R)
      const edge = { x: 100, y: 0 }
      const curl: Curl = { n: { x: 1, y: 0 }, d: 100 - reach, reach, radius: R }
      near(edge.x - curlPoint(edge, curl).x, pulled, 4)
    }
  })

  it('folds flat (half the pull) with no radius', () => {
    expect(reachFor(40, 0)).toBe(20)
  })
})

describe('curlPoint', () => {
  const curl: Curl = { n: { x: 1, y: 0 }, d: 50, reach: 50, radius: 10 }

  it('leaves what is still stuck where it is', () => {
    expect(curlPoint({ x: 20, y: 30 }, curl)).toEqual({ x: 20, y: 30, z: 0, theta: 0 })
  })

  it('wraps the sheet over a cylinder standing on the fold line', () => {
    const quarter = curlPoint({ x: 50 + (Math.PI * 10) / 2, y: 7 }, curl)
    near(quarter.x, 60)
    near(quarter.y, 7)
    near(quarter.z, 10)
    near(quarter.theta, Math.PI / 2)
  })

  it('lays what is past half the cylinder flat on its back, back over the sticker', () => {
    const tip = curlPoint({ x: 100, y: 0 }, curl)
    near(tip.z, 20)
    expect(tip.theta).toBe(Math.PI)
    // 50 px past the fold: 31.4 of them around the cylinder, the rest back over the page.
    near(tip.x, 50 - (50 - Math.PI * 10))
  })

  it('never lifts anything higher than the cylinder’s top', () => {
    for (let x = -100; x <= 100; x += 7) expect(curlPoint({ x, y: 0 }, curl).z).toBeLessThanOrEqual(20 + 1e-9)
  })
})

describe('peelFor', () => {
  const croissant = (() => {
    const meta = STICKERS.croissant
    const w = 427
    return outlineShape(meta.outline, w, (w * meta.h) / meta.w)
  })()
  const points = croissant.flat()
  const leftmost = points.reduce((a, b) => (b.x < a.x ? b : a))
  const rightmost = points.reduce((a, b) => (b.x > a.x ? b : a))

  /** A disc 200 across, as an outline of 72 points. */
  const disc = outlineShape(
    `M${Array.from({ length: 72 }, (_, i) => `${0.5 + 0.5 * Math.cos((i * Math.PI) / 36)} ${0.5 + 0.5 * Math.sin((i * Math.PI) / 36)}`).join('L')}Z`,
    200,
    200,
  )
  const angleTo = (n: { x: number; y: number }, x: number, y: number) => Math.acos(Math.min(1, (n.x * x + n.y * y) / Math.hypot(x, y)))

  it('peels the edge nearest the grab, whichever way the pull starts', () => {
    for (const hint of [
      { x: -6, y: 0 },
      { x: 6, y: 0 },
      { x: 0, y: 6 },
    ]) {
      expect(angleTo(peelFor(disc, { x: 90, y: 0 }, hint, 20).n, 1, 0)).toBeLessThan(0.3)
      expect(angleTo(peelFor(disc, { x: -60, y: -60 }, hint, 20).n, -1, -1)).toBeLessThan(0.3)
    }
  })

  it('peels a thin tip along its length, so only the tip comes up at first', () => {
    for (const [tip, other] of [
      [leftmost, rightmost],
      [rightmost, leftmost],
    ]) {
      const grab = { x: tip.x + Math.sign(other.x - tip.x) * 18, y: tip.y }
      for (const hint of [
        { x: 8, y: 0 },
        { x: -8, y: 0 },
        { x: 0, y: -8 },
        { x: 0, y: 8 },
      ]) {
        const peel = peelFor(croissant, grab, hint, 22)
        const curl = curlFor(croissant, peel, { x: -peel.n.x * 12 + hint.x, y: -peel.n.y * 12 + hint.y })
        const lifted = points.filter((p) => p.x * curl.n.x + p.y * curl.n.y > curl.d)
        expect(lifted.length).toBeGreaterThan(0)
        // A tip peel stays at the tip: within a quarter of the croissant's width of the finger.
        for (const p of lifted) expect(Math.hypot(p.x - grab.x, p.y - grab.y)).toBeLessThan(0.3 * 427)
      }
    }
  })

  it('lifts the edge behind a pull that starts in the middle', () => {
    expect(angleTo(peelFor(disc, { x: 0, y: 0 }, { x: 0, y: 8 }, 20).n, 0, -1)).toBeLessThan(0.1)
    expect(angleTo(peelFor(disc, { x: 0, y: 0 }, { x: -8, y: 0 }, 20).n, 1, 0)).toBeLessThan(0.1)
  })

  it('fits the radius to the sticker and to the width of what lifts', () => {
    const strip = outlineShape('M0 0L1 0L1 0.1L0 0.1Z', 200, 20)
    expect(peelFor(strip, { x: 95, y: 0 }, { x: -6, y: 0 }, 20).radius).toBeLessThan(8)
    expect(peelFor(disc, { x: 95, y: 0 }, { x: -6, y: 0 }, 20).radius).toBe(20)
  })

  it('carries on from an edge already lifted', () => {
    const start = { n: { x: 0, y: 1 }, reach: 14, radius: 8 }
    const peel = peelFor(rect, { x: 10, y: 30 }, { x: 0, y: -6 }, 20, start)
    const curl = curlFor(rect, peel, { x: 0, y: 0 })
    expect(curl.n).toEqual(start.n)
    expect(curl.reach).toBe(14)
    expect(curl.radius).toBe(8)
  })
})

describe('lobeMargin', () => {
  it('is unbounded for a convex shape', () => {
    expect(lobeMargin(rect, { x: 0.6, y: 0.8 }, 2)).toBe(Number.POSITIVE_INFINITY)
  })

  it('is the drop to the second of two teeth', () => {
    // Two teeth pointing down, one 10 px shorter than the other.
    const teeth = outlineShape('M0 0L1 0L1 0.5L0.8 0.5L0.6 0.1L0.4 0.1L0.2 0.45L0 0.45Z', 200, 100)
    expect(lobeMargin(teeth, { x: 0, y: 1 }, 2)).toBeCloseTo(10, 6)
  })
})

describe('curlFor and peeledFraction', () => {
  const R = 10
  /** The right edge of the rectangle, peeled. */
  const peel: Peel = { n: { x: 1, y: 0 }, turn: [MAX_TURN, MAX_TURN], radius: R, radius0: 0.3 * R, reach0: 0 }
  const edge = (pull: { x: number; y: number }) => curlFor(rect, peel, pull)

  it('lifts nothing until the pointer moves', () => {
    const curl = edge({ x: 0, y: 0 })
    expect(curl.reach).toBe(0)
    expect(peeledFraction(rect, curl)).toBe(0)
  })

  it('peels the grabbed edge back as far as it is pulled', () => {
    const curl = edge({ x: -60, y: 0 })
    expect(curl.n).toEqual({ x: 1, y: 0 })
    near(100 - curlPoint({ x: 100, y: 0 }, curl).x, 60, 4)
  })

  it('peels the grabbed edge whichever way it is pulled', () => {
    const inward = edge({ x: -60, y: 0 })
    const outward = edge({ x: 60, y: 0 })
    expect(outward.n.x).toBeCloseTo(inward.n.x, 9)
    expect(outward.n.y).toBeCloseTo(inward.n.y, 9)
    expect(outward.reach).toBeCloseTo(inward.reach, 9)
  })

  it('starts as a small lip and eases to its full radius', () => {
    const first = edge({ x: -4, y: 0 })
    expect(first.radius).toBeLessThan(0.5 * R)
    expect(first.reach).toBeLessThan(8)
    expect(edge({ x: -60, y: 0 }).radius).toBe(R)
  })

  it('turns the fold with a sideways pull, but never far from the edge', () => {
    const slanted = edge({ x: -60, y: -40 })
    expect(slanted.n.x).toBeGreaterThan(0)
    expect(slanted.n.y).toBeGreaterThan(0)
    const sideways = edge({ x: 0, y: -300 })
    expect(Math.acos(sideways.n.x)).toBeLessThanOrEqual((60 * Math.PI) / 180 + 1e-9)
  })

  it('grows the peeled area with the pull, to all of it', () => {
    let previous = 0
    for (const pull of [20, 60, 120, 200, 300, 500]) {
      const peeled = peeledFraction(rect, edge({ x: -pull, y: 0 }))
      expect(peeled).toBeGreaterThan(previous)
      previous = peeled
    }
    expect(previous).toBe(1)
  })

  it('has peeled half the rectangle when the fold reaches its middle', () => {
    const curl: Curl = { n: { x: 1, y: 0 }, d: 0, reach: 100, radius: R }
    near(peeledFraction(rect, curl), 0.5)
    const shape: Shape = rect
    expect(support(shape, { x: 1, y: 0 })).toBe(100)
  })
})
