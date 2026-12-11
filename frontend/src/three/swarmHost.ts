/**
 * The ball pit's simulation as one message in, one message out: a `Swarm` plus the pour and the instance
 * buffers its owner draws from. It runs in a worker (`swarmWorker.ts`) so the page's thread only copies
 * numbers, or inline where workers are missing; either way the owner sees the same `PitStep` / `PitFrame`.
 *
 * The balls draw as one instanced mesh per colour. Ball i is colour `i % colours`, slot `floor(i / colours)` of
 * that colour's mesh, so a ball keeps its slot for life and nothing is compacted per frame.
 * The frame's layout is `pitLayout.ts`.
 */
import type { Collider } from './physics'
import { Swarm, type Mover, type SwarmWorld } from './swarm'
import { BALL_R, BALL_SPREAD, pitLayout } from './pitLayout'

/** Darkest a buried ball gets (its tint), from 3 crowding neighbours up to 10. */
const CROWD_DARK = 0.42
/** No step covers more than this, and a gap is caught up in at most `MAX_CATCH_UP` of them (half a second):
 * a stalled tab picks up where it was instead of jumping. */
const MAX_DT = 1 / 30
const MAX_CATCH_UP = 15
/** What one message may spend catching up: about the gap it was handed, so the pit keeps step with the frames
 * that draw it, but never under `MIN_BUDGET_MS` (two frames' worth, so a quick page still catches up in one go)
 * and never over `MAX_BUDGET_MS`. The caller hands the pit the wall time since the last step, so on a machine
 * that draws slowly that gap is long and the catch-up is many steps; unbudgeted, a pit of 10,000 answered one
 * message in up to 37 s here, and every push, drain and reset waited that long, the balls standing still and
 * then jumping. Over budget the pit falls behind the clock and runs slow, which the eye forgives.
 * `COST_EASE` is how fast its estimate of a step's cost comes back down. */
const MIN_BUDGET_MS = 32
const MAX_BUDGET_MS = 250
const COST_EASE = 0.25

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

export class PitHost {
  readonly swarm: Swarm
  private readonly colours: number
  private readonly layout: ReturnType<typeof pitLayout>
  private readonly movers: Mover[] = []
  private shrunk = 1
  /** What one small step has been costing, in ms: the budget for how many the next message may take. */
  private perStep = 1e-3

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
    // settling keep to the wall clock instead of slowing with the frame rate — as far as `STEP_BUDGET_MS`
    // of work allows. Past that the pit gives up catching up rather than the message.
    const asked = Math.min(MAX_CATCH_UP, Math.max(1, Math.ceil(s.dt / MAX_DT - 1e-6)))
    const budget = Math.min(MAX_BUDGET_MS, Math.max(MIN_BUDGET_MS, s.dt * 1000))
    const steps = Math.max(1, Math.min(asked, Math.floor(budget / this.perStep)))
    const dt = Math.min(MAX_DT, s.dt / steps)
    // Shocks throw the balls already down, before this step's pour adds any.
    for (let q = 0; q + 3 < s.shocks.length; q += 4) swarm.shock(s.shocks[q], s.shocks[q + 1], s.shocks[q + 2], s.shocks[q + 3])
    const t1 = performance.now()
    let took = steps
    let dropped = 0
    for (let k = 0; k < steps; k++) {
      // Over budget already, this is the last of them, and it pours whatever the message still owes.
      const last = k + 1 === steps || performance.now() - t1 > budget
      const due = last ? s.drop.n : Math.floor((s.drop.n * (k + 1)) / steps)
      this.drop(s.drop, due - dropped)
      dropped = due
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
      if (last) {
        took = k + 1
        break
      }
    }
    // What a step cost here, for the next message's budget: taken at once when it rises (the budget is there
    // to be kept) and eased back down as the pit settles and gets cheap again.
    const cost = (performance.now() - t1) / took
    this.perStep = Math.max(1e-3, cost > this.perStep ? cost : this.perStep + (cost - this.perStep) * COST_EASE)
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
      const i = swarm.add(d.minX + Math.random() * (d.maxX - d.minX), d.y + Math.random() * 0.4, d.minZ + Math.random() * (d.maxZ - d.minZ), (Math.random() - 0.5) * 1.5, -1 - Math.random() * 2, 0, (BALL_R + Math.random() * BALL_SPREAD) * d.size)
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
