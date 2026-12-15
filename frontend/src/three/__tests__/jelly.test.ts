import { describe, expect, it } from 'vitest'
import { Jelly, extractRotation, icosphere } from '../jelly'

/** Worst deviation of any particle from the unit sphere around the centroid. */
const deviation = (j: Jelly) => {
  let max = 0
  for (let i = 0; i < j.count; i++) {
    const d = Math.hypot(j.x[i * 3] - j.center[0], j.x[i * 3 + 1] - j.center[1], j.x[i * 3 + 2] - j.center[2])
    max = Math.max(max, Math.abs(d - 1))
  }
  return max
}

describe('Jelly', () => {
  it('captures a hard landing that crosses the blink threshold during a step', () => {
    const j = new Jelly(icosphere(1, 2).positions, { floor: 0, gravity: [0, -14, 0], damping: 0.9, substeps: 2 })
    j.translate(0, 1.1, 0)
    j.kick(0, -4.4, 0)
    j.step(1 / 30)
    expect(j.floorImpact).toBeGreaterThan(4.5)
    j.translate(0, 2, 0)
    j.step(1 / 30)
    expect(j.floorImpact).toBe(0)
  })

  it('builds a closed indexed icosphere', () => {
    const { positions, index } = icosphere(1, 2)
    expect(positions.length / 3).toBe(162)
    expect(index.length / 3).toBe(320)
    expect(Math.max(...index)).toBe(161)
  })

  it('dents the contact patch without adding a second shove', () => {
    const j = new Jelly(icosphere(1, 2).positions)
    j.kick(2, -1, 3)
    j.impulse([1, 0, 0], [-4, 1, 2], 0.9, true)
    const v: [number, number, number] = [0, 0, 0]
    j.velocity(v)
    expect(v[0]).toBeCloseTo(2, 5)
    expect(v[1]).toBeCloseTo(-1, 5)
    expect(v[2]).toBeCloseTo(3, 5)
    expect(Math.min(...j.v.filter((_, i) => i % 3 === 0))).toBeLessThan(0)
  })

  it('recovers a pure rotation', () => {
    const c = Math.cos(0.7)
    const s = Math.sin(0.7)
    const q: [number, number, number, number] = [0, 0, 0, 1]
    extractRotation([c, -s, 0, s, c, 0, 0, 0, 1], q, 20)
    expect(q[2]).toBeCloseTo(Math.sin(0.35), 4)
    expect(q[3]).toBeCloseTo(Math.cos(0.35), 4)
  })

  it('springs back to its rest shape after a poke', () => {
    const { positions } = icosphere(1, 3)
    const j = new Jelly(positions)
    j.impulse([0, 0, 1], [0, 0, -6], 0.8)
    for (let i = 0; i < 6; i++) j.step(1 / 60)
    const disturbed = deviation(j)
    for (let i = 0; i < 600; i++) j.step(1 / 60)
    expect(disturbed).toBeGreaterThan(0.03)
    expect(deviation(j)).toBeLessThan(0.01)
  })

  it('rests on the floor and inflates with scale', () => {
    const { positions } = icosphere(1, 2)
    const j = new Jelly(positions, { gravity: [0, -9.8, 0], floor: -2, beta: 0.4 })
    for (let i = 0; i < 600; i++) j.step(1 / 60)
    let minY = Infinity
    for (let i = 0; i < j.count; i++) minY = Math.min(minY, j.x[i * 3 + 1])
    expect(minY).toBeGreaterThanOrEqual(-2 - 1e-6)
    expect(j.contacts).toBeGreaterThan(0)
    expect(j.center[1]).toBeGreaterThan(-1.3) // squashed, not flattened

    const floating = new Jelly(positions)
    floating.scale = 1.4
    for (let i = 0; i < 400; i++) floating.step(1 / 60)
    expect(floating.radius).toBeCloseTo(1.4 * 0.99, 1)
  })

  it('rights itself toward uprightTarget only when upright > 0', () => {
    const { positions } = icosphere(1, 2)
    const tilt = (j: Jelly) => {
      const c = Math.cos(0.8)
      const s = Math.sin(0.8)
      for (let i = 0; i < j.count; i++) {
        const x = j.x[i * 3]
        const y = j.x[i * 3 + 1]
        j.x[i * 3] = c * x - s * y
        j.x[i * 3 + 1] = s * x + c * y
      }
    }
    // A slightly squashed rest shape, so rotation is observable.
    const rest = Float32Array.from(positions, (v, i) => (i % 3 === 1 ? v * 0.7 : v))
    const free = new Jelly(rest)
    const righting = new Jelly(rest)
    righting.upright = 0.1
    tilt(free)
    tilt(righting)
    for (let i = 0; i < 600; i++) {
      free.step(1 / 60)
      righting.step(1 / 60)
    }
    expect(Math.abs(free.rotation[2])).toBeGreaterThan(0.3)
    expect(Math.abs(righting.rotation[2])).toBeLessThan(0.05)
  })

  it('spins about its centroid without drifting', () => {
    const { positions } = icosphere(1, 2)
    const j = new Jelly(positions, { damping: 0 })
    j.spin(0, 0, 3)
    const mean = j.velocity()
    expect(Math.hypot(...mean)).toBeLessThan(1e-4)
    for (let i = 0; i < 30; i++) j.step(1 / 60)
    expect(Math.hypot(...j.center)).toBeLessThan(1e-3)
    // Half a second at 3 rad/s: the body has turned, and kept its shape.
    expect(Math.abs(j.rotation[2])).toBeGreaterThan(0.3)
    expect(deviation(j)).toBeLessThan(0.05)
  })

  it('turns rigidly: a rotate keeps the shape and the centroid', () => {
    const { positions } = icosphere(1, 2)
    const j = new Jelly(positions)
    j.rotate(0, 0, 1, Math.PI / 2)
    expect(deviation(j)).toBeLessThan(1e-5)
    // The first vertex of the icosphere started in the x-y plane's upper left.
    const [x0, y0] = [positions[0], positions[1]]
    expect(j.x[0]).toBeCloseTo(-y0, 5)
    expect(j.x[1]).toBeCloseTo(x0, 5)
    j.step(1 / 60)
    expect(Math.abs(j.rotation[2])).toBeCloseTo(Math.sin(Math.PI / 4), 2)
  })

  it('never lets a particle stray past maxStray from its goal', () => {
    const { positions } = icosphere(1, 2)
    const j = new Jelly(positions, { maxStray: 0.2, stiffness: 0.05 })
    j.impulse([0, 0, 1], [0, 0, 400], 0.9)
    j.step(1 / 60)
    expect(deviation(j)).toBeLessThan(0.45)
  })
})
