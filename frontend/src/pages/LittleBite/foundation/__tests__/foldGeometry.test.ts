import { describe, expect, it } from 'vitest'

import {
  cssAngle,
  foldGeometry,
  foldMatrix,
  foldShape,
  polygonArea,
  reflectPoint,
  roundedRectMask,
  type Corner,
  type Pt,
} from '../foldGeometry'

const CORNERS: Corner[] = ['br', 'bl', 'tr', 'tl']
const W = 300
const H = 620

const points = (polygon: string): Pt[] =>
  [...polygon.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => [Number(m[1]), Number(m[2])] as const)

const applyMatrix = (matrix: string, q: Pt): Pt => {
  const [a, b, c, d, e, f] = matrix.slice(7, -1).split(',').map(Number)
  return [a * q[0] + c * q[1] + e, b * q[0] + d * q[1] + f]
}

describe('foldGeometry', () => {
  it.each(CORNERS)('depth 0 gives the full box and an empty flap (%s)', (corner) => {
    const shape = foldShape(W, H, corner, 45, 0)
    expect(polygonArea(shape.front)).toBeCloseTo(W * H, 6)
    expect(shape.flap).toEqual([])

    const css = foldGeometry(W, H, corner, 45, 0)
    expect(css.front).toBe('polygon(0px 0px, 300px 0px, 300px 620px, 0px 620px)')
    expect(polygonArea(points(css.flap))).toBe(0)
    expect(css.shadeLength).toBe(0)
  })

  it('treats a negative or non-finite depth as rest', () => {
    expect(foldShape(W, H, 'br', 45, -0.3).flap).toEqual([])
    expect(foldShape(W, H, 'br', 45, Number.NaN).flap).toEqual([])
  })

  it.each(CORNERS)('the matrix maps the lifted corner to its mirror across the line (%s)', (corner) => {
    for (const angle of [20, 45, 55, 70]) {
      for (const depth of [0.1, 0.42, 1, 1.15]) {
        const shape = foldShape(W, H, corner, angle, depth)
        const image = applyMatrix(foldGeometry(W, H, corner, angle, depth).matrix, shape.corner)
        // The mirror of the corner lies 2 × reach back along the normal.
        expect(image[0]).toBeCloseTo(shape.corner[0] - 2 * shape.reach * shape.n[0], 1)
        expect(image[1]).toBeCloseTo(shape.corner[1] - 2 * shape.reach * shape.n[1], 1)
        const mirror = reflectPoint(shape.corner, shape)
        expect(image[0]).toBeCloseTo(mirror[0], 1)
        expect(image[1]).toBeCloseTo(mirror[1], 1)
        // A point on the fold line does not move.
        const fixed = applyMatrix(foldMatrix(shape), shape.p)
        expect(fixed[0]).toBeCloseTo(shape.p[0], 1)
        expect(fixed[1]).toBeCloseTo(shape.p[1], 1)
      }
    }
  })

  it('the normal points toward the lifted corner', () => {
    const centre: Pt = [W / 2, H / 2]
    for (const corner of CORNERS) {
      const { n, corner: c } = foldShape(W, H, corner, 35, 0.2)
      expect((c[0] - centre[0]) * n[0] + (c[1] - centre[1]) * n[1]).toBeGreaterThan(0)
      expect(Math.hypot(n[0], n[1])).toBeCloseTo(1, 9)
    }
  })

  it('polygons stay inside the box and partition it, for depth 0..1.2 and angle 20..70', () => {
    for (const corner of CORNERS) {
      for (let angle = 20; angle <= 70; angle += 5) {
        for (let depth = 0; depth <= 1.2001; depth += 0.05) {
          const shape = foldShape(W, H, corner, angle, depth)
          for (const [x, y] of [...shape.front, ...shape.flap]) {
            expect(x).toBeGreaterThanOrEqual(-1e-9)
            expect(x).toBeLessThanOrEqual(W + 1e-9)
            expect(y).toBeGreaterThanOrEqual(-1e-9)
            expect(y).toBeLessThanOrEqual(H + 1e-9)
          }
          expect(shape.front.length).toBeLessThanOrEqual(5)
          expect(shape.flap.length).toBeLessThanOrEqual(5)
          expect(polygonArea(shape.front) + polygonArea(shape.flap)).toBeCloseTo(W * H, 5)

          const css = foldGeometry(W, H, corner, angle, depth)
          for (const [x, y] of [...points(css.front), ...points(css.flap)]) {
            expect(x >= 0 && x <= W && y >= 0 && y <= H).toBe(true)
          }
        }
      }
    }
  })

  it('the flap grows with depth and takes the whole box from depth 1', () => {
    let last = 0
    for (let depth = 0; depth <= 1.0001; depth += 0.1) {
      const area = polygonArea(foldShape(W, H, 'br', 55, depth).flap)
      expect(area).toBeGreaterThanOrEqual(last)
      last = area
    }
    for (const depth of [1, 1.15, 1.2]) {
      const shape = foldShape(W, H, 'br', 55, depth)
      expect(shape.front).toEqual([])
      expect(polygonArea(shape.flap)).toBeCloseTo(W * H, 6)
      expect(polygonArea(points(foldGeometry(W, H, 'br', 55, depth).front))).toBe(0)
    }
  })

  it('at 45 degrees a small peel is the corner triangle', () => {
    const shape = foldShape(200, 200, 'br', 45, 0.25)
    // reach = 0.25 × 200√2, so the line cuts each side 100 px from the corner.
    expect(polygonArea(shape.flap)).toBeCloseTo(5000, 6)
    expect(shape.flap).toHaveLength(3)
    expect(shape.front).toHaveLength(5)
  })

  it('the shade points from the line back over the stuck part and is capped', () => {
    expect(foldGeometry(W, H, 'br', 45, 0.3).shadeAngle).toBe(-45)
    expect(foldGeometry(W, H, 'tl', 45, 0.3).shadeAngle).toBe(135)
    expect(cssAngle([0, -1])).toBe(0)
    expect(cssAngle([1, 0])).toBe(90)
    expect(foldGeometry(W, H, 'br', 45, 0.01).shadeLength).toBeGreaterThan(14)
    expect(foldGeometry(W, H, 'br', 55, 1).shadeLength).toBe(64)
  })

  it('the lapped flap string covers a hair more than the exact flap', () => {
    const exact = polygonArea(foldShape(W, H, 'br', 45, 0.4).flap)
    const lapped = polygonArea(points(foldGeometry(W, H, 'br', 45, 0.4).flap))
    expect(lapped).toBeGreaterThan(exact)
    expect(lapped - exact).toBeLessThan(W + H)
  })

  it('makes a px-sized rounded mask', () => {
    const mask = roundedRectMask(300, 620, 28)
    expect(mask.startsWith('url("data:image/svg+xml,')).toBe(true)
    expect(decodeURIComponent(mask)).toContain("rx='28'")
  })
})
