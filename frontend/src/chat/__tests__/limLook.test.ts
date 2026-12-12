import { describe, expect, it } from 'vitest'
import { miniLook } from '../scene/limLook'

const MINIS = 6
const litter = Array.from({ length: MINIS }, (_, i) => miniLook(i))

describe('the litter of mini Lims', () => {
  it('gives each of the six a build of its own', () => {
    // One model, one mesh, one draw: left at that, a burst reads as copy-paste rather than six little
    // characters. The six used to be one size, one face and one colour, laid out in a ring.
    const builds = litter.map((m) => m.build)
    expect(new Set(builds.map((b) => b.toFixed(3))).size).toBe(MINIS)
    // Plainly different sizes, and none of them a speck or a second Lim.
    expect(Math.max(...builds) / Math.min(...builds)).toBeGreaterThan(1.4)
    expect(Math.min(...builds)).toBeGreaterThan(0.7)
    expect(Math.max(...builds)).toBeLessThan(1.3)
  })

  it('gives each of the six a face of its own', () => {
    for (const key of ['eye', 'lid', 'apart', 'cast'] as const) {
      expect(new Set(litter.map((m) => m[key].toFixed(3))).size).toBe(MINIS)
    }
    // Eyes stay eyes: a lid that comes most of the way down is a shut eye, not a sleepy one.
    expect(Math.min(...litter.map((m) => m.lid))).toBeGreaterThan(0.6)
    expect(Math.min(...litter.map((m) => m.eye))).toBeGreaterThan(0.75)
    expect(Math.max(...litter.map((m) => m.apart))).toBeLessThan(1.25)
  })

  it('keeps every part of one mini pulling the same way, since the shader only has its `cast` to go on', () => {
    // The jelly material works `cast` out from the slot each mini carries in its vertices, and takes its
    // tint and its mouth from it; the scene takes the build from the same number. The biggest of the six is
    // the warmest and the widest grinned because they are one number, not three.
    for (const m of litter) expect(m.build).toBeCloseTo(1 + 0.22 * m.cast, 10)
    expect(Math.max(...litter.map((m) => Math.abs(m.cast)))).toBeGreaterThan(0.8)
  })
})
