import { describe, expect, it } from 'vitest'
import { pitCountOf, pitLayout } from './pitLayout'
import { PitHost, type PitBody, type PitStep } from './swarmHost'

const lim = (): PitBody => ({ c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0] })
const step = (over: Partial<PitStep> = {}): PitStep => ({
  dt: 1 / 60,
  world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
  colliders: [],
  bodies: [lim()],
  drop: { n: 0, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1 },
  shocks: [],
  shrink: 1,
  ...over,
})

describe('PitHost', () => {
  it('pours a big pit over the stage in two seconds and has it asleep within four more', () => {
    const n = 3000
    const host = new PitHost(n, 6)
    let frame: Float32Array | undefined
    let out = host.step(step())
    for (let f = 0; f < 60 * 6; f++) {
      const s = step({ frame })
      s.drop.n = Math.min(n - host.swarm.count, 25)
      out = host.step(s)
      frame = out.frame
    }
    expect(out.count).toBe(n)
    expect(out.awake).toBeLessThan(n * 0.01)
  })

  it('writes each ball where its colour mesh draws it, sized and shaded', () => {
    const host = new PitHost(12, 3)
    const s = step({ bodies: [] })
    s.drop.n = 7
    const out = host.step(s)
    const at = pitLayout(12, 3)
    expect([0, 1, 2].map((c) => pitCountOf(out.count, 3, c))).toEqual([3, 2, 2])
    for (let i = 0; i < 7; i++) {
      const c = i % 3
      const o = at.matrices(c) + ((i - c) / 3) * 16
      expect(out.frame[o]).toBeCloseTo(host.swarm.r[i])
      expect(out.frame[o + 12]).toBeCloseTo(host.swarm.p[i * 3])
      expect(out.frame[o + 13]).toBeCloseTo(host.swarm.p[i * 3 + 1])
      expect(out.frame[at.tints(c) + ((i - c) / 3) * 3]).toBe(1)
      expect(out.frame[at.shadows + i * 16 + 12]).toBeCloseTo(host.swarm.p[i * 3])
    }
  })

  it('hands back the pushes a body took, and empties the pit when it has drained', () => {
    const host = new PitHost(400, 6)
    const body = lim()
    const s = step({ bodies: [body] })
    for (let i = 0; i < 40; i++) host.swarm.add(-0.1 + (i % 4) * 0.07, 2 + i * 0.05, 0, 0, -6, 0, 0.1)
    let pushed = 0
    for (let f = 0; f < 30; f++) {
      const out = host.step(s)
      pushed += Math.abs(out.push[1]) * out.hit[0]
    }
    expect(pushed).toBeGreaterThan(0)
    expect(host.step(step({ shrink: 0 })).count).toBe(0)
  })

  it('throws the balls already down with a shock, not the ones the same step pours', () => {
    const host = new PitHost(400, 6)
    for (let i = 0; i < 10; i++) host.swarm.add(-1 + i * 0.22, 0.1, 0, 0, 0, 0, 0.1)
    // A hard thump wide enough to reach anywhere the pour lands; one ball poured, so it meets no other on the way down.
    const s = step({ bodies: [], shocks: [0, 0, 14, 20] })
    s.drop.n = 1
    host.step(s)
    const vy = (i: number) => host.swarm.v[i * 3 + 1]
    for (let i = 0; i < 10; i++) expect(vy(i)).toBeGreaterThan(0)
    expect(vy(10)).toBeLessThan(0)
  })
})
