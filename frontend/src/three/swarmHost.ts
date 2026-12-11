/**
 * The ball pit's simulation as one message in, one message out: a `Swarm` plus the pour and the instance
 * buffers its owner draws from. It runs in a worker (`swarmWorker.ts`) so the page's thread only copies
 * numbers, or inline where workers are missing; either way the owner sees the same `PitStep` / `PitFrame`.
 *
 * The balls draw as one instanced mesh per colour. Ball i is colour `i % colours`, slot `floor(i / colours)` of
 * that colour's mesh, so a ball keeps its slot for life and nothing is compacted per frame.
 *
 * `frame` holds, per colour, `slots` matrices (16 floats) then `slots` tints (3 floats); then one shadow
 * matrix per ball. `pitLayout` says where each part starts.
 */
import type { Collider } from './physics'
import { Swarm, type Mover, type SwarmWorld } from './swarm'

/** Darkest a buried ball gets (its tint), from 3 crowding neighbours up to 10. */
const CROWD_DARK = 0.42
/** No step covers more than this, and a gap is caught up in at most `MAX_CATCH_UP` of them (half a second):
 * a stalled tab picks up where it was instead of jumping. */
const MAX_DT = 1 / 30
const MAX_CATCH_UP = 15

export type PitBody = { c: [number, number, number]; half: [number, number, number]; v: [number, number, number] }

export type PitStep = {
  dt: number
  world: Omit<SwarmWorld, 'colliders' | 'movers'>
  colliders: readonly Collider[]
  bodies: readonly PitBody[]
  /** Balls to drop this step, spread evenly over the box (from `y` up), so a big pour lies wide instead of piling up; `size` scales their radii. */
  drop: { n: number; minX: number; maxX: number; y: number; minZ: number; maxZ: number; size: number }
  /** Floor thumps as (x, z, power, radius) runs of four. */
  shocks: number[]
  /** 1 while the pit stands, down to 0 as it drains; 0 empties it. */
  shrink: number
  /** The buffer the last `PitFrame` brought, handed back to be written again. */
  frame?: Float32Array
}

export type PitFrame = {
  frame: Float32Array
  /** `frame` holds this step's balls; when false nothing moved and it was not written. */
  fresh: boolean
  count: number
  awake: number
  /** Hardest landing on the floor this step. */
  impact: number
  /** Impulse the balls gave each body, three numbers per body, and 1 per body a ball touched. */
  push: Float32Array
  hit: Uint8Array
  /** Hardest hit on each collider. */
  colliderHit: Float32Array
  ms: number
}

export const pitLayout = (cap: number, colours: number) => {
  const slots = Math.ceil(cap / colours)
  const per = slots * 19
  return { slots, matrices: (c: number) => c * per, tints: (c: number) => c * per + slots * 16, shadows: colours * per, length: colours * per + cap * 16 }
}

/** Balls of colour c among the first `count`. */
export const pitCountOf = (count: number, colours: number, c: number) => Math.max(0, Math.ceil((count - c) / colours))

export class PitHost {
  readonly swarm: Swarm
  private readonly colours: number
  private readonly layout: ReturnType<typeof pitLayout>
  private readonly movers: Mover[] = []
  private shrunk = 1

  constructor(cap: number, colours: number) {
    this.swarm = new Swarm(cap)
    this.colours = colours
    this.layout = pitLayout(cap, colours)
  }

  step(s: PitStep): PitFrame {
    const t0 = performance.now()
    const { swarm } = this
    if (s.shrink <= 0) swarm.clear()
    const before = swarm.count
    const { movers } = this
    movers.length = s.bodies.length
    for (let m = 0; m < s.bodies.length; m++) {
      const b = s.bodies[m]
      movers[m] = { c: b.c, half: b.half, v: b.v, push: [0, 0, 0], hit: false }
    }
    const push = new Float32Array(movers.length * 3)
    const hit = new Uint8Array(movers.length)
    const colliderHit = new Float32Array(s.colliders.length)
    let impact = 0
    // A long gap (a slow frame, the page busy) is caught up in steps of at most `MAX_DT`, so the pour and the
    // settling keep to the wall clock instead of slowing with the frame rate.
    const steps = Math.min(MAX_CATCH_UP, Math.max(1, Math.ceil(s.dt / MAX_DT - 1e-6)))
    const dt = Math.min(MAX_DT, s.dt / steps)
    for (let k = 0; k < steps; k++) {
      this.drop(s.drop, Math.floor((s.drop.n * (k + 1)) / steps) - Math.floor((s.drop.n * k) / steps))
      if (k === 0) for (let q = 0; q + 3 < s.shocks.length; q += 4) swarm.shock(s.shocks[q], s.shocks[q + 1], s.shocks[q + 2], s.shocks[q + 3])
      for (const c of s.colliders) c.hit = 0
      swarm.impact = 0
      swarm.step(dt, { ...s.world, colliders: s.colliders, movers })
      impact = Math.max(impact, swarm.impact)
      movers.forEach((m, j) => {
        push[j * 3] += m.push[0]
        push[j * 3 + 1] += m.push[1]
        push[j * 3 + 2] += m.push[2]
        if (m.hit) hit[j] = 1
      })
      s.colliders.forEach((c, j) => (colliderHit[j] = Math.max(colliderHit[j], c.hit)))
    }
    const fresh = swarm.awake > 0 || s.shrink !== this.shrunk || swarm.count !== before || s.shocks.length > 0 || s.frame === undefined
    this.shrunk = s.shrink
    const frame = s.frame ?? new Float32Array(this.layout.length)
    if (fresh) this.write(frame, s.shrink)
    return { frame, fresh, count: swarm.count, awake: swarm.awake, impact, push, hit, colliderHit, ms: performance.now() - t0 }
  }

  /** n balls spread evenly over the drop's box. */
  private drop(d: PitStep['drop'], n: number) {
    const { swarm } = this
    for (let k = 0; k < n; k++) {
      const i = swarm.add(d.minX + Math.random() * (d.maxX - d.minX), d.y + Math.random() * 0.4, d.minZ + Math.random() * (d.maxZ - d.minZ), (Math.random() - 0.5) * 1.5, -1 - Math.random() * 2, 0, (0.085 + Math.random() * 0.03) * d.size)
      swarm.tag[i] = i % this.colours
    }
  }

  /** Every ball's matrix (a sphere of its radius), tint (darker the more crowded) and shadow (a disc under it, smaller the higher it is). */
  private write(out: Float32Array, shrink: number) {
    const { swarm, colours, layout } = this
    const { p, r, crowd } = swarm
    const sh = layout.shadows
    for (let i = 0; i < swarm.count; i++) {
      const c = i % colours
      const slot = (i - c) / colours
      const o = layout.matrices(c) + slot * 16
      const rad = r[i] * shrink
      const x = p[i * 3]
      const y = p[i * 3 + 1]
      const z = p[i * 3 + 2]
      out.fill(0, o, o + 16)
      out[o] = out[o + 5] = out[o + 10] = rad
      out[o + 12] = x
      out[o + 13] = y
      out[o + 14] = z
      out[o + 15] = 1
      const e = Math.min(1, Math.max(0, (crowd[i] - 3) / 7))
      out.fill(1 - CROWD_DARK * e * e * (3 - 2 * e), layout.tints(c) + slot * 3, layout.tints(c) + slot * 3 + 3)
      // `flat` lies on the floor turned a quarter about x.
      const size = (3 * rad) / (1 + Math.max(0, y - rad) * 1.5)
      const q = sh + i * 16
      out.fill(0, q, q + 16)
      out[q] = size
      out[q + 6] = -size
      out[q + 9] = size
      out[q + 12] = x
      out[q + 13] = -0.03
      out[q + 14] = z
      out[q + 15] = 1
    }
  }
}
