/**
 * The ball pit's simulation as one message in, one message out: a `Swarm` plus the pour and the instance
 * buffers its owner draws from. It runs in a worker (`swarmWorker.ts`) so the page's thread only copies
 * numbers, or inline where workers are missing; either way the owner sees the same `PitStep` / `PitFrame`.
 *
 * The worker groups visible balls by palette index. The scene packs the groups into one instanced draw.
 * The frame's layout is `pitLayout.ts`.
 */
import type { Collider } from './physics'
import { Swarm, type Mover, type SwarmWorld } from './swarm'
import { BALL_R, BALL_SPREAD, pitLayout } from './pitLayout'

/** Darkest a buried ball gets (its tint), from 3 crowding neighbours up to 10. */
const CROWD_DARK = 0.42
/** A step covers `MAX_DT` while there is time for it, and a gap is caught up over at most `MAX_CATCH_UP` of
 * them (one second): a stalled tab picks up where it was instead of jumping.
 *
 * At 15 of them this cap, not the budget below, was what held a slow page's pit to half the clock: measured at
 * 10,000 balls on 1 s gaps, coverage 0.496 against the half-second it allowed, and raising the budget to
 * 1,000 ms moved it to 0.500 -- nothing -- while raising this to 30 moved it to 0.958. It is also what let the
 * pour, the sleep timers and the 20 s drain drift apart from the wall clock on exactly the machines the budget
 * exists for. The budget still bounds what one message spends, so a box that cannot afford a whole second of
 * simulation still covers what it can and no more: the same message cost (max 543 ms against 540) for twice
 * the simulated time. */
const MAX_DT = 1 / 30
const MAX_CATCH_UP = 30
/** What one message may spend catching up: the gap it was handed, so a worker thread may use the time between
 * the frames it is feeding, but never under `MIN_BUDGET_MS` (two frames' worth, so a quick page catches up in
 * one go) and never over `MAX_BUDGET_MS`. Unbudgeted, a pit of 10,000 answered one message in up to 37 s here,
 * and every push, drain and reset waited that long, the balls standing still and then jumping.
 *
 * The ceiling is the whole half-second gap a slow renderer hands the pit, because at 250 ms it was below what
 * that gap honestly costs: the pit then covered a sixth of its gap, every frame found balls awake and
 * re-uploaded all 5,000 of them, and a 5,000-ball pour never came to rest. Covering less time is the only way
 * out of a step the machine cannot afford — a longer step is not: measured, a step of 1.5 × `MAX_DT` leaves
 * the settled bed a fifth shallower (balls pass into each other) and 1.5% of them never sleep.
 *
 * The budget is spent, not predicted: the loop asks the clock after each step and stops once the budget is
 * gone, so a message overruns by one step at worst. Predicting it from what the last steps cost was worse than
 * nothing. On a box where the renderer and the worker share the cores, one contended message measured 750 ms a
 * step, eight times the next one's; the prediction then held the pit to two steps a message while the estimate
 * came back down, and on a machine of 200 ms steps it held it there for good -- two steps of a half-second gap
 * is 13% of real time against the 20% the budget itself affords, and at 13% a 5,000-ball pour was still 1,692
 * balls awake and piled 4.35 high at the end of 40 s, where spending the budget left 63 awake in a 1.15 bed. */
const MIN_BUDGET_MS = 32
const MAX_BUDGET_MS = 500
/** How many ball diameters of other balls have to stand between a ball and the eye before it is left out of
 * the frame, how many bins the depth buffer that works that out may have across, and how close to the eye a
 * ball may be and still be binned (nearer than that it is behind the camera or inside it, and is drawn). */
const BURY = 4
const COVER_CELLS = 192
const MIN_DEPTH = 0.05
/** How far the camera moves before a settled pit is written again, to see round what covered a ball. */
const EYE_MOVE = 0.05
/** This share of a pour misses the drop box and comes down anywhere on the mat. A bed every ball of which is
 * inside one box reads as moulded: a pit is told by the few balls lying alone outside the heap, and the
 * heap's slope (`Swarm`'s `lean`) leaves a lone ball where it fell. */
const STRAY = 0.025
/** A `settle` message runs at most this many seconds of simulation, pouring over the first of them. */
const MAX_SETTLE_S = 30
const SETTLE_POUR_STEPS = 60

export type PitBody = { c: [number, number, number]; half: [number, number, number]; v: [number, number, number] }

export type PitStep = {
  /** The display is still animating quickly, even if the worker has fallen behind. */
  interactive?: boolean
  dt: number
  world: Omit<SwarmWorld, 'colliders' | 'movers'>
  colliders: readonly Collider[]
  bodies: readonly PitBody[]
  /** Balls to drop this step, spread evenly over the box (from `y` up), so a big pour lies wide instead of
   * piling up; `size` scales their radii, and `rate` is the balls a second of simulated time the pour runs at,
   * which is what `n` of them arrive at here (`settle` pours the lot instead). Past `keep` balls in the pit each
   * new one takes the oldest one's place, so a pour on a full pit renews it instead of piling past its bed. */
  drop: { n: number; rate: number; minX: number; maxX: number; y: number; minZ: number; maxZ: number; size: number; keep: number }
  /** Floor thumps as (x, z, power, radius) runs of four. */
  shocks: number[]
  /** 1 while the pit stands, down to 0 as it drains; 0 empties it. */
  shrink: number
  /** The buffer the last `PitFrame` brought, handed back to be written again. */
  frame?: Float32Array
  /** Pour `drop` and run the pit to sleep in this message, over at most this many seconds of simulated time,
   * instead of covering `dt`: a settled pit with no motion to watch. */
  settle?: number
  /** Where the camera is. With it, a ball the balls in front of it cover is left out of the frame. */
  eye?: readonly [number, number, number]
}

export type PitFrame = {
  frame: Float32Array
  /** `frame` holds this step's balls; when false nothing moved and it was not written. */
  fresh: boolean
  count: number
  awake: number
  /** Simulated seconds this message covered. Short of the gap it was handed, the pit is behind the wall clock
   * because the machine cannot afford the steps; the owner's dev frame hook reports it. */
  simS: number
  /** Balls of `drop.n` this message actually poured: what `drop.rate` affords over the simulated time it
   * covered. The owner pours the rest next time, so no step is ever handed a slab of balls. */
  poured: number
  /** Hardest landing on the floor this step. */
  impact: number
  /** Impulse the balls gave each body, three numbers per body, and 1 per body a ball touched. */
  push: Float32Array
  hit: Uint8Array
  /** Hardest hit on each collider. */
  colliderHit: Float32Array
  /** Instances the frame holds, from the front of each colour's slots, then the shadows: what is worth drawing
   * of `count` balls. */
  counts: number[]
  /** Where the balls are, as the mean of them all, for the studio rig's follow. */
  cx: number
  cz: number
  ms: number
}

export class PitHost {
  readonly swarm: Swarm
  private readonly colours: number
  private readonly layout: ReturnType<typeof pitLayout>
  private readonly movers: Mover[] = []
  private shrunk = 1
  private backlog = 0
  /** What the last written frame holds: instances per colour then shadows, and the balls' middle. */
  private readonly counts: number[] = []
  private cx = 0
  private cz = 0
  /** Where the camera was when the frame was last written for it. */
  private eye: [number, number, number] = [Infinity, Infinity, Infinity]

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
    // A long gap (a slow frame, the page busy) is caught up over the whole gap, in as many steps as the
    // budget affords and each as short as `MAX_DT` allows, so the pour and the settling keep to the wall
    // clock instead of slowing with the frame rate.
    // `settle` instead runs the whole pour and then the pit to sleep, in this one message and on no budget:
    // a pit placed in one frame for a reader who asked for no motion.
    const settle = Math.min(MAX_SETTLE_S, Math.max(0, s.settle ?? 0))
    // Recover brief bursts as contacts settle. Never replay a suspended
    // tab, a cleared bed, or the initial wait for the worker to load.
    const owed = s.interactive && before && !settle ? this.backlog : 0
    const elapsed = Math.min(MAX_CATCH_UP * MAX_DT, Math.max(0, s.dt))
    // Spend at most one extra tick per reply. This keeps the recovery from
    // freezing the next frame or delivering a single large collision impulse.
    const cover = settle || Math.min(MAX_CATCH_UP * MAX_DT, elapsed + Math.min(owed, 1 / 60))
    // A fast display needs intermediate positions. Otherwise a late reply grows
    // the next budget, letting a collision burst monopolise several more frames.
    // Leave room for packing and transfer. A running step always completes.
    const live = !settle && s.interactive
    // A dense refill can owe two refreshes at once. Three swept 90 Hz
    // ticks fit that gap while retaining all four contact projections.
    // If those ticks themselves left a full substep unpaid, allow one
    // 60 Hz recovery tick per refresh plus the single owed tick. Keeping
    // the same 90 Hz limit under debt only recovered 1.5 ms per reply.
    const pressured = live && swarm.awake > 2500 && elapsed < 0.04 && cover >= 0.029
    const hz = !pressured ? 120 : owed >= 1 / 120 ? 60 : 90
    const maxStep = live ? 1 / (hz === 90 ? 90 : 60) + 0.0005 : MAX_DT
    const windowS = pressured ? Math.min(cover, 3 * maxStep) : cover
    const replyBudget = pressured ? 19 : elapsed >= 0.029 && elapsed <= 0.037 ? 14.5 : 11
    const budget = live ? replyBudget : Math.min(MAX_BUDGET_MS, Math.max(MIN_BUDGET_MS, s.dt * 1000))
    const steps = settle ? Math.ceil(settle / MAX_DT) : Math.max(1, Math.ceil(windowS / maxStep - 1e-6))
    const dt = settle ? MAX_DT : Math.min(MAX_DT, windowS / steps)
    // The pour arrives at `drop.rate` balls a second of the simulation the message covers, however many balls
    // and however long a gap it was handed, and hands back what it could not afford. Metered instead against
    // the share of its gap the message covered, a quota holding what an earlier message could not pour poured
    // that debt inside the simulated time of this one, and the pour accelerated while the debt grew: measured
    // through the owner's queue, three 500 ms gaps at 200 ms a step dropped 250, then 450, then 610 balls a
    // simulated second, against a configured 250. Metered against the coverage alone it was worse still, the
    // whole of a 1.4 s pour landing inside half a second of simulation.
    // `settle` keeps its whole-pour window: every ball it was handed, over its first `SETTLE_POUR_STEPS`.
    const perS = settle ? s.drop.n / Math.min(settle, SETTLE_POUR_STEPS * MAX_DT) : Math.max(0, s.drop.rate)
    // Shocks throw the balls already down, before this step's pour adds any.
    for (let q = 0; q + 3 < s.shocks.length; q += 4) swarm.shock(s.shocks[q], s.shocks[q + 1], s.shocks[q + 2], s.shocks[q + 3], s.world.floor)
    const t1 = performance.now()
    let took = 0
    let dropped = 0
    for (let k = 0; k < steps; k++) {
      const covered = (k + 1) * dt
      const due = Math.min(s.drop.n, Math.ceil(covered * perS))
      this.drop(s.drop, due - dropped, s.world)
      dropped = due
      for (const c of s.colliders) c.hit = 0
      swarm.impact = 0
      swarm.step(dt, { ...s.world, colliders: s.colliders, movers }, hz)
      impact = Math.max(impact, swarm.impact)
      movers.forEach((m, j) => {
        push[j * 3] += m.push[0]
        push[j * 3 + 1] += m.push[1]
        push[j * 3 + 2] += m.push[2]
        if (m.hit) hit[j] = 1
      })
      s.colliders.forEach((c, j) => (colliderHit[j] = Math.max(colliderHit[j], c.hit)))
      took = k + 1
      // Out of budget, or a settle that is poured and asleep: the rest of the pour goes back to the caller.
      if (settle ? dropped >= s.drop.n && swarm.awake === 0 : performance.now() - t1 > budget) break
    }
    this.backlog = live && before && swarm.count ? Math.min(0.65, Math.max(0, elapsed + owed - took * dt)) : 0
    // A placed pit is a still pit: whatever is still rolling after its thirty seconds is laid down where it
    // stands, since no later message will come to settle it. Left awake, a handful of strays held the stage
    // off its calm path for as long as the pit stood -- measured, 32 balls of 5,000 -- and that is the one
    // path a reader who asked for no motion is on.
    if (settle) swarm.rest()
    // A camera that has moved sees round what covered a ball, so the frame is written again for it.
    let eyed = false
    if (s.eye && Math.hypot(s.eye[0] - this.eye[0], s.eye[1] - this.eye[1], s.eye[2] - this.eye[2]) > EYE_MOVE) {
      eyed = true
      this.eye = [...s.eye]
    }
    const fresh = eyed || dropped > 0 || swarm.awake > 0 || s.shrink !== this.shrunk || swarm.count !== before || s.shocks.length > 0 || s.frame === undefined
    this.shrunk = s.shrink
    const frame = s.frame ?? new Float32Array(this.layout.length)
    if (fresh) this.write(frame, s.shrink, s.eye)
    return { frame, fresh, count: swarm.count, awake: swarm.awake, simS: took * dt, poured: dropped, impact, push, hit, colliderHit, counts: [...this.counts], cx: this.cx, cz: this.cz, ms: performance.now() - t0 }
  }

  /** n balls spread evenly over the drop's box, bar the `STRAY` few that come down anywhere on the stage. */
  private drop(d: PitStep['drop'], n: number, w: PitStep['world']) {
    const { swarm } = this
    // Spread very dense bursts vertically to avoid spawning overlapping spheres.
    const area = (d.maxX - d.minX) * (d.maxZ - d.minZ)
    const depth = Math.max(0.4, Math.min(d.y - w.floor, n * ((2 * BALL_R + BALL_SPREAD) * d.size) ** 3 / Math.max(area, 0.01)))
    for (let k = 0; k < n; k++) {
      const stray = Math.random() < STRAY
      const r = (BALL_R + Math.random() * BALL_SPREAD) * d.size
      const x0 = stray ? w.minX + r : d.minX
      const x1 = stray ? w.maxX - r : d.maxX
      const z0 = stray ? w.minZ + r : d.minZ
      const z1 = stray ? w.maxZ - r : d.maxZ
      const i = swarm.add(x0 + Math.random() * Math.max(0, x1 - x0), d.y + 0.4 - Math.random() * depth, z0 + Math.random() * Math.max(0, z1 - z0), (Math.random() - 0.5) * 1.5, -1 - Math.random() * 2, 0, r, 0, d.keep)
      swarm.tag[i] = i % this.colours
    }
  }

  /**
   * Every ball worth drawing: its matrix (a sphere of its radius), its tint (darker the more crowded) and its
   * shadow (a disc under it, smaller the higher it is). Balls go in from the front of their colour's slots and
   * the shadows in from the front of theirs, so the counts returned are all the owner draws.
   *
   * With an `eye`, a ball the balls between it and the eye already cover is left out (`cover`), and so is its
   * shadow, which the same balls cover on the floor. Two thirds of a deep pit is never seen; drawn, each of
   * those balls is a sphere and a blended disc on the stage's most crowded patch of floor.
   */
  private write(out: Float32Array, shrink: number, eye: PitStep['eye']) {
    const { swarm, colours, layout, counts } = this
    const { p, r, crowd } = swarm
    const sh = layout.shadows
    const seen = eye ? this.cover(eye) : null
    counts.length = colours + 1
    counts.fill(0)
    let shadows = 0
    let cx = 0
    let cz = 0
    for (let i = 0; i < swarm.count; i++) {
      cx += p[i * 3]
      cz += p[i * 3 + 2]
      if (seen && !seen[i]) continue
      const c = i % colours
      const slot = counts[c]++
      const o = layout.matrices(c) + slot * 16
      const rad = r[i] * shrink
      const x = p[i * 3]
      const y = p[i * 3 + 1]
      const z = p[i * 3 + 2]
      out.fill(0, o, o + 16)
      // Rotate the visible hemisphere about its centre. The columns are
      // right, up and towards the eye, each scaled by the sphere radius.
      const dx = eye ? eye[0] - x : 0
      const dy = eye ? eye[1] - y : 0
      const dz = eye ? eye[2] - z : 1
      const horizontal = Math.sqrt(dx * dx + dz * dz)
      const length = Math.sqrt(horizontal * horizontal + dy * dy)
      const rx = horizontal ? dz / horizontal : 1
      const rz = horizontal ? -dx / horizontal : 0
      const scale = length ? rad / length : 0
      out[o] = rx * rad
      out[o + 2] = rz * rad
      out[o + 4] = rz * dy * scale
      out[o + 5] = length ? horizontal * scale : rad
      out[o + 6] = -rx * dy * scale
      out[o + 8] = dx * scale
      out[o + 9] = dy * scale
      out[o + 10] = length ? dz * scale : rad
      out[o + 12] = x
      out[o + 13] = y
      out[o + 14] = z
      out[o + 15] = 1
      const e = Math.min(1, Math.max(0, (crowd[i] - 3) / 7))
      out.fill(1 - CROWD_DARK * e * e * (3 - 2 * e), layout.tints(c) + slot * 3, layout.tints(c) + slot * 3 + 3)
      // `flat` lies on the floor turned a quarter about x.
      const size = (3 * rad) / (1 + Math.max(0, y - rad) * 1.5)
      const q = sh + shadows++ * 16
      out.fill(0, q, q + 16)
      out[q] = size
      out[q + 6] = -size
      out[q + 9] = size
      out[q + 12] = x
      out[q + 13] = -0.03
      out[q + 14] = z
      out[q + 15] = 1
    }
    counts[colours] = shadows
    const n = Math.max(1, swarm.count)
    this.cx = cx / n
    this.cz = cz / n
  }

  /** Scratch for `cover`: each ball's depth from the eye, the cell it falls in, and whether it is drawn. */
  private depth = new Float32Array(0)
  private bin = new Int32Array(0)
  private seen = new Uint8Array(0)
  private nearest = new Float32Array(0)

  /**
   * Which balls the eye can see something of: a depth buffer a ball wide, read from the eye. A ball is left
   * out when `BURY` ball diameters of other balls stand between it and the eye along its own line of sight,
   * which is what being inside a heap means. The bins are rays from the eye (x and y over the distance along
   * z, the eye being in front of the pit), so they hold however the camera is turned.
   */
  private cover(eye: readonly [number, number, number]) {
    const { p, r, count } = this.swarm
    if (this.seen.length < count) {
      this.depth = new Float32Array(this.swarm.cap)
      this.bin = new Int32Array(this.swarm.cap)
      this.seen = new Uint8Array(this.swarm.cap)
    }
    const { depth, bin, seen } = this
    let big = 0
    let u0 = Infinity
    let u1 = -Infinity
    let v0 = Infinity
    let v1 = -Infinity
    let far = 0
    seen.fill(1, 0, count)
    for (let i = 0; i < count; i++) {
      const k = i * 3
      const w = eye[2] - p[k + 2]
      depth[i] = w
      if (w < MIN_DEPTH) continue
      if (r[i] > big) big = r[i]
      if (w > far) far = w
      const u = (p[k] - eye[0]) / w
      const v = (p[k + 1] - eye[1]) / w
      if (u < u0) u0 = u
      if (u > u1) u1 = u
      if (v < v0) v0 = v
      if (v > v1) v1 = v
    }
    // Every ball behind the eye, or none at all: nothing to cover anything.
    if (big <= 0) return seen
    // One bin is a ball across at the far side of the pit, where the bins are widest in world units.
    const span = Math.max(u1 - u0, v1 - v0, 1e-6)
    const wide = Math.min(COVER_CELLS, Math.max(1, Math.ceil((span * far) / (2 * big)) + 1))
    const cells = wide * wide
    if (this.nearest.length < cells) this.nearest = new Float32Array(cells)
    const nearest = this.nearest
    nearest.fill(Infinity, 0, cells)
    const scale = (wide - 1e-3) / span
    for (let i = 0; i < count; i++) {
      const w = depth[i]
      if (w < MIN_DEPTH) {
        bin[i] = -1
        continue
      }
      const k = i * 3
      const b = Math.floor(((p[k] - eye[0]) / w - u0) * scale) * wide + Math.floor(((p[k + 1] - eye[1]) / w - v0) * scale)
      bin[i] = b
      if (w < nearest[b]) nearest[b] = w
    }
    // A ball sits over more than its own bin, so it is only covered where the bins round it are covered too:
    // the furthest of the nine decides. An empty neighbour (nothing nearer at all) keeps it, which is what a
    // ball at the heap's edge is.
    for (let i = 0; i < count; i++) {
      if (bin[i] < 0) {
        seen[i] = 1
        continue
      }
      const iv = bin[i] % wide
      const iu = (bin[i] - iv) / wide
      let ahead = 0
      for (let du = iu > 0 ? -1 : 0; du <= (iu < wide - 1 ? 1 : 0) && ahead < Infinity; du++) {
        for (let dv = iv > 0 ? -1 : 0; dv <= (iv < wide - 1 ? 1 : 0); dv++) {
          const near = nearest[(iu + du) * wide + iv + dv]
          if (near > ahead) ahead = near
        }
      }
      seen[i] = depth[i] <= ahead + BURY * 2 * r[i] ? 1 : 0
    }
    return seen
  }
}
