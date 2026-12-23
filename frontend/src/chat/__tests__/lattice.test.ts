import { describe, expect, it } from 'vitest'
import { BASE, LatticeBody, latticeRest } from '../body/lattice'
import { CHARACTERS, SHAPES, facePoint } from '../body/shapes'
import type { Vec3 } from '../../three/jelly'

const DT = 1 / 60
const stand = (id: (typeof CHARACTERS)[number]) => {
  const b = new LatticeBody(id, { gravity: [0, -14, 0] })
  b.upright = 0.08
  b.translate(0, 0.81, 0)
  for (let i = 0; i < 240; i++) b.step(DT)
  b.bake()
  return b
}
const top = (b: LatticeBody) => b.x.reduce((m, v, i) => (i % 3 === 1 ? Math.max(m, v) : m), -Infinity)
const finite = (b: LatticeBody) => b.x.every(Number.isFinite)

describe.each(CHARACTERS)('%s', (id) => {
  it('builds a balanced lattice on and inside its own shape', () => {
    const rest = latticeRest(id)
    const { sdf } = SHAPES[id]
    const n = rest.length / 3
    expect(n).toBeGreaterThan(90)
    expect(n).toBeLessThan(420)
    for (let i = 0; i < n; i++) expect(sdf(rest[i * 3], rest[i * 3 + 1] - BASE, rest[i * 3 + 2])).toBeLessThan(0.06)
  })

  it('stands on the floor at close to its rest height and goes still', () => {
    const b = stand(id)
    const rest = latticeRest(id)
    const tall = Math.max(...rest.filter((_, i) => i % 3 === 1)) - BASE
    expect(top(b)).toBeGreaterThan(tall * 0.86)
    expect(top(b)).toBeLessThan(tall * 1.04 + (b.feel.hover ?? 0))
    expect(Math.hypot(...b.velocity())).toBeLessThan(0.05)
    expect(Math.abs(b.center[0])).toBeLessThan(0.1)
  })

  it('dents where it is poked, more than the whole-body fit can show, then rings out', () => {
    const b = stand(id)
    const at = b.attach([0, facePoint(SHAPES[id], 0, 0)[1] + BASE, facePoint(SHAPES[id], 0, 0)[2]])
    b.impulse(at, [0, 0, -9], 0.6)
    let deepest = 0
    for (let i = 0; i < 12; i++) {
      b.step(DT)
      b.bake()
      deepest = Math.max(deepest, Math.max(...b.field.map(Math.abs)))
    }
    expect(deepest).toBeGreaterThan(0.05)
    for (let i = 0; i < 300; i++) b.step(DT)
    expect(Math.hypot(...b.velocity())).toBeLessThan(0.08)
  })

  it('survives a hard drag and a throw, and comes home', () => {
    const b = stand(id)
    const held = b.within([0.5, 0.8, 0.3], 0.5)
    for (let i = 0; i < 60; i++) {
      for (const n of held) b.pin(n, [Math.sin(i) * 3, 2 + Math.cos(i * 1.3) * 2, 0], 0.3)
      b.step(DT)
      expect(finite(b)).toBe(true)
    }
    b.unpinAll()
    b.kick(14, 10, 0)
    for (let i = 0; i < 480; i++) b.step(DT)
    b.bake()
    expect(finite(b)).toBe(true)
    expect(Math.max(...b.field.map(Math.abs))).toBeLessThan(0.3)
  })

  it('carries a rest point to the drawn skin and back', () => {
    const b = stand(id)
    b.impulse([0.4, 1, 0.6], [2, -3, -4], 0.8)
    for (let i = 0; i < 6; i++) b.step(DT)
    b.bake()
    const eye = facePoint(SHAPES[id], SHAPES[id].face.eye[0], SHAPES[id].face.eye[1])
    const rest: Vec3 = [eye[0], eye[1] + BASE, eye[2]]
    const back = b.toRest(b.attach(rest))
    for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(rest[k], 1)
  })
})

it('keeps its left and right alike', () => {
  const b = stand('mochi')
  const l = b.attach([-0.5, 0, 0.5])
  const r = b.attach([0.5, 0, 0.5])
  expect(Math.abs(l[1] - r[1])).toBeLessThan(0.03)
})

it('steps fast enough to run every frame', () => {
  const b = stand('moon')
  const began = performance.now()
  for (let i = 0; i < 120; i++) {
    b.step(DT)
    b.bake()
  }
  // About 1 ms on a laptop; the bound only catches an order of magnitude.
  expect((performance.now() - began) / 120).toBeLessThan(12)
})
