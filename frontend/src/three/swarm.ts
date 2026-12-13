/**
 * Many small rigid balls (a ball pit of gumballs), cheap enough for a thousand or more on the main thread.
 *
 * A Jelly soft body is a hundred-odd particles with its own shape matching; a ball here is one point and a
 * radius, kept struct-of-arrays in typed buffers (`p`, `v`, `r`), dense in `0..count`. Each step is split into
 * small steps (at most `MAX_STEPS`), and each small step:
 *
 * - moves the awake balls under gravity and damping;
 * - sorts every ball into a dense grid over the stage (cells a ball across; a counting sort into `cellStart` /
 *   `cellItems`), so a ball meets only the balls in its own and the 26 cells round it, read as 9 runs of 3;
 * - pushes each awake ball out of the balls it overlaps, `PASSES` times over, with friction at each contact so a pour
 *   stands as a heap (a sleeping ball stands firm unless it is hit hard), then out of the floor, the stage's
 *   walls (leaning in as they rise, so a heap's edge slopes), the static colliders (`physics.ts`) and the
 *   movers: the soft bodies on the stage (Lim, the toys), each an ellipsoid, which gather the impulse the
 *   balls knock into them in `push`. A mover as slow as a breath is resting: it does not wake what it touches.

 * A ball that has stayed slow while touching something for `SLEEP_S` sleeps: it costs nothing until a mover,
 * a hard hit, a `shock` or `wake` stirs it, so a settled pile is free. When the pit is full, `add` recycles the oldest ball.
 *
 * Pure math on typed arrays: no three.js, unit-testable.
 */
import { sdf, type Collider } from './physics'
import type { Vec3 } from './jelly'

/** A soft body the balls bump into, as the ellipsoid its shape fills, moving at `v`. */
export type Mover = {
  c: Vec3
  half: Vec3
  v: Vec3
  /** Impulse (mass × velocity) the balls gave it this step; the owner reads it and clears it. */
  push: Vec3
  /** Set when a ball touched it this step. */
  hit: boolean
}

export type SwarmWorld = {
  gravity: number
  floor: number
  /** The stage's walls (x, z) and ceiling. */
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  top: number
  /** With this set, the balls also keep inside a cone over the ellipse the walls frame, narrowing by `lean` per unit
   * of height, so a heap's outline is round and its sides slope instead of standing as a wall. */
  lean?: number
  colliders: readonly Collider[]
  movers: readonly Mover[]
}

const MAX_STEPS = 4
// Allow half a millisecond of scheduler jitter before adding a substep.
// Otherwise a 16.7 ms frame pays for three passes and a 16.6 ms frame for two.
const SMALL_STEP = 1 / 120
const JITTER = 0.0005
const SWEEP_RATIO2 = 0.8 ** 2
const NEAR = 1.18
/** Seconds slow and supported before a ball sleeps, and how slow is slow. */
const SLEEP_S = 0.13
const SLEEP_SPEED = 0.3
/** A ball that has kept touching something, never faster than `SETTLE_SPEED`, for `SETTLE_S` sleeps too: the
 * bottom of a deep heap is squeezed by the weight on it and never quite goes still, which kept a pit of thousands
 * awake (and costing a frame's worth a step) for good. */
const SETTLE_S = 0.45
const SETTLE_SPEED = 1
/** A ball that has kept touching something and stayed within `HELD_REACH` of its radius of one spot for
 * `SETTLE_S` sleeps as well: one wedged between sleeping neighbours is pushed back and forth by them, a centimetre
 * each way, faster than `SETTLE_SPEED` for good while going nowhere. */
const HELD_REACH = 1
/** A sleeping ball hit harder than this wakes; softer, it stands firm. */
const WAKE_SPEED = 1.6
// Compare the normal speed transferred in an elastic impact, with mass
// proportional to volume. Swept and discrete contacts share the threshold.
function wakesOnImpact(ri: number, rj: number, closing: number) {
  const incoming = ri * ri * ri
  const resting = rj * rj * rj
  return 2 * incoming * closing > WAKE_SPEED * (incoming + resting)
}
const FLOOR_BOUNCE = 0.55
const MOVER_BOUNCE = 0.4
/** Approaches slower than this do not bounce. */
const BOUNCE_MIN = 0.8
/** Tangential velocity kept per 1/60 s on the floor. */
const FLOOR_GRIP = 0.82
const DAMPING = 0.25
/** No contact may fling a ball faster than this. */
const MAX_SPEED = 14
/** One ball's mass, against a soft body's mass of 1 per unit of its own (Lim is 6). */
const BALL_MASS = 0.04
const REFERENCE_RADIUS = 0.1
/** A body whose surface comes at a ball slower than this is resting there: it does not wake the ball. */
const MOVER_REST = 0.45
/** A ball must come at a body faster than this to push it. */
const PUSH_MIN = 0.6
/** Friction between balls (position-based Coulomb): a slide shorter than `STICK` × the overlap is undone
 * outright, a longer one loses `SLIDE` × the overlap. It is what lets a pour stand as a heap instead of
 * spreading flat like water. */
const STICK = 1
const SLIDE = 0.5
/** Neighbours this much further than touching still count toward a ball's `crowd`. */
const CROWD_REACH = 1.2
/** The heap's slope (`cone`) holds a ball as firmly as its neighbours hold it: fully at `CONE_CROWD` of them
 * and not at all at one, over a smooth ramp, so no ball sits on a threshold being pushed out of the crowd and
 * back into it for ever. It takes a ball this far past the slope (`rho` over 1) in full. */
const CONE_CROWD = 3
const CONE_SOFT = 0.18
/** How many times the balls are pushed out of each other a small step, and how deep a contact has to still be
 * after those for the last pass to push it apart again (a share of the smaller ball's radius).
 *
 * Two passes left the settled bed a mean 9.8% of a radius interpenetrated, 1,878 of its 6,705 touching pairs
 * over a tenth of a radius deep, which under the lit shader reads as sliced gumballs with a hard flat seam.
 * A third pass is what those balls need; a fourth of the same kind is not, because `rub`'s friction is applied
 * once per pass and a fourth helping of it over-sticks the heap (measured, the bed stood 1.35 against 1.09 and
 * the crest came out moulded). So the last pass pushes apart and nothing else, and only the contacts the
 * others could not finish, which at the pour's peak is a twentieth of them.
 *
 * Measured, the settled 5,000-ball bed: mean overlap 9.80% -> 4.53%, pairs over 10% 1,878 -> 662, pairs over
 * 25% 727 -> 93. It is also what stops the pit stirring itself for ever: a position-based solver reads a
 * ball's velocity off where the contacts left it, so a 10%-of-a-radius correction is a tenth of a metre a
 * second and a deep one is well over `WAKE_SPEED`, which woke the sleeping neighbours, which woke theirs.
 * Measured in the page at 1280 x 800, a 5,000-ball pour: the pit reaches `awake == 0` where it used to bottom
 * out at 29 and climb back to 197. And the pour settles in 5 wall seconds against 11.5. */
const PASSES = 3
const DEEP = 0.025

export class Swarm {
  readonly cap: number
  /** Live balls are 0..count-1. */
  count = 0
  readonly p: Float32Array
  readonly v: Float32Array
  readonly r: Float32Array
  /** A label per ball for the owner (its colour). */
  readonly tag: Uint8Array
  readonly asleep: Uint8Array
  /** Per ball, the balls round it (within `CROWD_REACH` × touching), counted while it is awake: how buried it is,
   * for the owner's contact shading. */
  readonly crowd: Uint8Array
  /** Awake balls after the last step. */
  awake = 0
  /** Hardest approach into the floor since the owner last cleared it. */
  impact = 0
  private readonly still: Float32Array
  private readonly calm: Float32Array
  /** Per ball, how long it has stayed near `anchor`, touching something. */
  private readonly held: Float32Array
  private readonly anchor: Float32Array
  /** Per ball: 1 once `unhang` woke it, 2 once it then slept again without falling (wedged among its neighbours
   * by friction, it needs nothing under it, so `unhang` leaves it be until something else wakes it). */
  private readonly hung: Uint8Array
  private readonly hungAt: Float32Array
  /** Where each ball began the small step. */
  private readonly p0: Float32Array
  /** Per ball, the contact that sets its bounce this small step: a unit normal and the least speed along it. */
  private readonly bounce: Float32Array
  private readonly touched: Uint8Array
  // FIFO by slot, including when a later request grows a partly recycled bed.
  private readonly fifo: Uint32Array
  private oldest = 0
  private steps = 0
  private relaxCursor = 0
  /** Each ball's cell in the grid over the stage: x-major, then y, then z, so a cell's z-neighbours sit side by side. */
  private readonly cell: Int32Array
  private cellStart = new Int32Array(1)
  private readonly cellItems: Int32Array
  /** The grid's cell, a ball across: the biggest live ball's diameter, taken again each sort. */
  // A substep's grid is immutable. Save close pairs in visit order for
  // the other projections. Overflow switches back to a grid walk.
  private readonly neighbours: Int32Array
  private readonly offsets: Int32Array
  private reusable = false
  private size = 0.1
  private gx = 0
  private gy = 0
  private gz = 0
  private nx = 1
  private ny = 1
  private nz = 1

  constructor(cap: number) {
    this.cap = cap
    this.p = new Float32Array(cap * 3)
    this.v = new Float32Array(cap * 3)
    this.r = new Float32Array(cap)
    this.tag = new Uint8Array(cap)
    this.asleep = new Uint8Array(cap)
    this.crowd = new Uint8Array(cap)
    this.still = new Float32Array(cap)
    this.calm = new Float32Array(cap)
    this.held = new Float32Array(cap)
    this.anchor = new Float32Array(cap * 3)
    this.hung = new Uint8Array(cap)
    this.hungAt = new Float32Array(cap * 3)
    this.p0 = new Float32Array(cap * 3)
    this.bounce = new Float32Array(cap * 4)
    this.touched = new Uint8Array(cap)
    this.fifo = new Uint32Array(cap)
    this.cell = new Int32Array(cap)
    this.cellItems = new Int32Array(cap)
    this.neighbours = new Int32Array(cap * 16)
    this.offsets = new Int32Array(cap + 1)
  }

  /** A new ball; when the pit holds `keep` balls (at most its capacity) it takes the oldest one's place. Returns its index. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, tag = 0, keep = this.cap): number {
    let i = this.count
    if (i < Math.min(this.cap, keep)) {
      this.fifo[(this.oldest + i) % this.cap] = i
      this.count++
    } else {
      i = this.fifo[this.oldest]
      this.fifo[(this.oldest + this.count) % this.cap] = i
      this.oldest = (this.oldest + 1) % this.cap
    }
    this.p[i * 3] = x
    this.p[i * 3 + 1] = y
    this.p[i * 3 + 2] = z
    this.v[i * 3] = vx
    this.v[i * 3 + 1] = vy
    this.v[i * 3 + 2] = vz
    this.r[i] = r
    this.tag[i] = tag
    this.asleep[i] = 0
    this.still[i] = 0
    this.calm[i] = 0
    this.held[i] = 0
    this.hung[i] = 0
    this.crowd[i] = 0
    return i
  }

  clear() {
    this.oldest = 0
    this.count = 0
    this.awake = 0
  }

  /**
   * Put every ball to rest where it stands, and say how many were still moving. For a pit placed in one
   * message for a reader who asked for no motion: the few balls still rolling after the settle had no later
   * message to come to rest in, so the stage held them awake for ever -- which is motion, and keeps the whole
   * scene off its calm path.
   */
  rest() {
    const moving = this.awake
    this.asleep.fill(1, 0, this.count)
    this.v.fill(0, 0, this.count * 3)
    this.awake = 0
    return moving
  }

  /** Stir every ball (the floor moved, gravity changed, something under them went). */
  wake() {
    this.asleep.fill(0, 0, this.count)
    this.still.fill(0, 0, this.count)
    this.calm.fill(0, 0, this.count)
    this.held.fill(0, 0, this.count)
    this.hung.fill(0, 0, this.count)
  }

  /**
   * A floor impact loses strength through the depth of the bed. Leave
   * sleepers at the fringe alone when the kick cannot overcome static grip.
   */
  shock(x: number, z: number, power: number, radius: number, floor = 0) {
    if (radius <= 0) return
    const { p, v } = this
    for (let i = 0; i < this.count; i++) {
      const k = i * 3
      const dx = p[k] - x
      const dz = p[k + 2] - z
      const height = Math.max(0, p[k + 1] - this.r[i] - floor)
      const d = Math.sqrt(dx * dx + dz * dz + height * height)
      if (d >= radius) continue
      const f = power * (1 - d / radius) ** 2
      if (this.asleep[i] && f < SLEEP_SPEED) continue
      this.rouse(i)
      const out = d > 1e-4 ? (f * 0.6) / d : 0
      v[k] += dx * out
      v[k + 1] += f * (0.7 + Math.random() * 0.5)
      v[k + 2] += dz * out
    }
  }

  step(dt: number, world: SwarmWorld, pressured = false) {
    if (!this.count || dt <= 0) return
    for (const m of world.movers) {
      m.push[0] = m.push[1] = m.push[2] = 0
      m.hit = false
    }
    // Nothing is moving: one small step is as good as four, since no ball integrates and the only contacts
    // left to settle are a body's against the balls asleep on it. A pit that has come to rest under a slow
    // renderer is handed thirty of these a message (`MAX_CATCH_UP`), and four small steps each walked all
    // 5,000 balls for a picture that cannot change: measured, a settled 5,000-ball pit answered a 1 s message
    // in 25.4 ms before this and 7.0 ms after.
    // Asleep is read here, not from `awake`, which is the count at the end of the last step: a ball added or
    // roused since (a pour's first batch, a thump on a settled pit) is moving and needs every small step.
    let stirred = false
    for (let i = 0; i < this.count && !stirred; i++) stirred = !this.asleep[i]
    const interval = pressured ? 1 / 90 : SMALL_STEP
    const n = stirred ? Math.min(MAX_STEPS, Math.max(1, Math.ceil((dt - JITTER) / interval))) : 1
    const h = dt / n
    for (let s = 0; s < n; s++) this.small(h, world)
    this.unhang(world)
    let awake = 0
    for (let i = 0; i < this.count; i++) if (!this.asleep[i]) awake++
    this.awake = awake
  }

  private small(h: number, w: SwarmWorld) {
    const { p, v, r, p0, asleep, touched, bounce, count } = this
    const keep = Math.exp(-DAMPING * h)
    let moving = false
    let fast2 = 0
    for (let i = 0; i < count; i++) {
      touched[i] = 0
      bounce[i * 4 + 3] = -Infinity
      if (asleep[i]) continue
      moving = true
      this.crowd[i] = 0
      const k = i * 3
      p0[k] = p[k]
      p0[k + 1] = p[k + 1]
      p0[k + 2] = p[k + 2]
      v[k + 1] -= w.gravity * h
      const travel2 = (v[k] ** 2 + v[k + 1] ** 2 + v[k + 2] ** 2) * h * h
      if (travel2 > SWEEP_RATIO2 * r[i] * r[i]) fast2 = Math.max(fast2, travel2)
      p[k] += v[k] * keep * h
      p[k + 1] += v[k + 1] * keep * h
      p[k + 2] += v[k + 2] * keep * h
    }
    // Every pass below works on the awake balls alone, and the grid they would be sorted into is the one the
    // sleeping balls are already in, so a step with nothing awake skips the lot.
    if (moving) {
      this.sort(w)
      // As the bed settles, release residual compression without converting
      // it into speed. Visit one slice before the floor and body constraints,
      // only while the grid is fresh. A fully sleeping bed stays frozen.
      if (this.awake < count / 5) {
        for (let i = this.relaxCursor++ & 31; i < count; i += 32) {
          if (!asleep[i]) continue
          this.touching(i, false, 0)
          for (const c of w.colliders) if (c.on) this.collider(i, c)
          this.pen(i, w)
        }
      }
      if (fast2) this.sweep(Math.sqrt(fast2), h)
      // Keep all friction passes and the final deep-overlap projection.
      this.grid(true, false)
      for (let q = 1; q < PASSES; q++) this.replay(false)
      this.replay(true)
    }
    for (let i = 0; i < count; i++) {
      if (asleep[i]) {
        // A sleeping ball still feels a body pushing into it, which wakes it. One the body carries along in
        // its sleep is penned before it is left: Lim's breath walked the balls under his seat into the floor.
        for (const m of w.movers) this.mover(i, m)
        if (asleep[i]) {
          this.pen(i, w)
          continue
        }
      }
      const k = i * 3
      const ri = r[i]
      if (p[k + 1] - ri < w.floor) {
        p[k + 1] = w.floor + ri
        const vn = -v[k + 1]
        if (vn > this.impact) this.impact = vn
        this.bounceOff(i, 0, 1, 0, vn > BOUNCE_MIN ? vn * FLOOR_BOUNCE : 0)
        touched[i] = 2
      }
      // The walls and the ceiling give back half.
      this.wall(i, 1, 0, 0, w.minX)
      this.wall(i, -1, 0, 0, -w.maxX)
      this.wall(i, 0, 0, 1, w.minZ)
      this.wall(i, 0, 0, -1, -w.maxZ)
      // Only a ball on something: one in flight falls as it was thrown, and the cone takes it when it lands.
      if (w.lean && touched[i]) this.cone(i, w)
      if (p[k + 1] > w.top - ri) {
        p[k + 1] = w.top - ri
        this.bounceOff(i, 0, -1, 0, v[k + 1] * 0.5)
      }
      for (const c of w.colliders) if (c.on) this.collider(i, c)
      for (const m of w.movers) this.mover(i, m)
      this.pen(i, w)
    }
    // Velocities from where the contacts left each ball (position-based, so a pile stands still instead
    // of gathering speed it cannot use), then each contact's bounce, the floor's grip, and sleep.
    const grip = FLOOR_GRIP ** (h * 60)
    for (let i = 0; i < count; i++) {
      if (asleep[i]) continue
      const k = i * 3
      let vx = (p[k] - p0[k]) / h
      let vy = (p[k + 1] - p0[k + 1]) / h
      let vz = (p[k + 2] - p0[k + 2]) / h
      const sp = vx * vx + vy * vy + vz * vz
      if (sp > MAX_SPEED * MAX_SPEED) {
        const s = MAX_SPEED / Math.sqrt(sp)
        vx *= s
        vy *= s
        vz *= s
      }
      const b = i * 4
      if (bounce[b + 3] > -Infinity) {
        const vn = vx * bounce[b] + vy * bounce[b + 1] + vz * bounce[b + 2]
        if (vn < bounce[b + 3]) {
          const d = bounce[b + 3] - vn
          vx += bounce[b] * d
          vy += bounce[b + 1] * d
          vz += bounce[b + 2] * d
        }
      }
      if (touched[i] === 2) {
        vx *= grip
        vz *= grip
      }
      v[k] = vx
      v[k + 1] = vy
      v[k + 2] = vz
      const sp2 = vx * vx + vy * vy + vz * vz
      this.still[i] = sp2 < SLEEP_SPEED * SLEEP_SPEED && touched[i] ? this.still[i] + h : 0
      this.calm[i] = sp2 < SETTLE_SPEED * SETTLE_SPEED && touched[i] ? this.calm[i] + h : 0
      const ax = p[k] - this.anchor[k]
      const ay = p[k + 1] - this.anchor[k + 1]
      const az = p[k + 2] - this.anchor[k + 2]
      const reach = HELD_REACH * r[i]
      if (touched[i] && this.held[i] > 0 && ax * ax + ay * ay + az * az < reach * reach) this.held[i] += h
      else {
        this.held[i] = touched[i] ? h : 0
        this.anchor[k] = p[k]
        this.anchor[k + 1] = p[k + 1]
        this.anchor[k + 2] = p[k + 2]
      }
      if (this.still[i] > SLEEP_S || this.calm[i] > SETTLE_S || this.held[i] > SETTLE_S) {
        if (this.hung[i] === 1) {
          const dx = p[k] - this.hungAt[k]
          const dy = p[k + 1] - this.hungAt[k + 1]
          const dz = p[k + 2] - this.hungAt[k + 2]
          this.hung[i] = dx * dx + dy * dy + dz * dz < reach * reach ? 2 : 0
        }
        asleep[i] = 1
        v[k] = v[k + 1] = v[k + 2] = 0
      }
    }
  }

  /**
   * Wakes every sleeping ball with nothing under it, so it falls: what held it up (a ball below, Lim, a toy)
   * moved away while it slept. Walks the grid the last small step laid, which sleeping balls have not left.
   * A quarter of the balls a step, in turn: a settled pit of thousands costs a quarter as much, and a ball
   * left hanging falls four steps late at most.
   */
  private unhang(w: SwarmWorld) {
    const { p, r, asleep, count } = this
    for (let i = this.steps++ & 3; i < count; i += 4) {
      if (!asleep[i]) continue
      const k = i * 3
      if (p[k + 1] - r[i] <= w.floor + 0.02) continue
      // A wedged ball stays wedged while two balls still grip it; once the pile shifts it is any other ball.
      if (this.hung[i] === 2) {
        if (this.touching(i, false, 2)) continue
        this.hung[i] = 0
      }
      if (this.touching(i, true, 1) || this.leansOn(i, w)) continue
      this.rouse(i)
      this.hung[i] = 1
      this.hungAt[k] = p[k]
      this.hungAt[k + 1] = p[k + 1]
      this.hungAt[k + 2] = p[k + 2]
    }
  }

  /**
   * Whether at least `need` balls touch ball i, on the grid the last small step laid; with `below`, only
   * balls under it or level with it count (a ball above holds nothing up).
   * With zero requested, relax all deep sleeping contacts instead.
   */
  private touching(i: number, below: boolean, need: number) {
    const { p, r, cell, cellStart, cellItems } = this
    const { nx: gnx, ny: gny, nz: gnz } = this
    const k = i * 3
    const ri = r[i]
    const c = cell[i]
    const iz = c % gnz
    const iy = ((c - iz) / gnz) % gny
    const ix = (c - iz - iy * gnz) / (gny * gnz)
    let found = 0
    for (let dy = iy > 0 ? -1 : 0; dy <= (below ? 0 : iy < gny - 1 ? 1 : 0); dy++) {
      for (let dx = ix > 0 ? -1 : 0; dx <= (ix < gnx - 1 ? 1 : 0); dx++) {
        const row = ((ix + dx) * gny + iy + dy) * gnz + iz
        const end = cellStart[row + (iz < gnz - 1 ? 1 : 0) + 1]
        for (let e = cellStart[row + (iz > 0 ? -1 : 0)]; e < end; e++) {
          const j = cellItems[e]
          const q = j * 3
          const dyj = p[k + 1] - p[q + 1]
          if (j === i || (below && dyj <= 0.1 * ri)) continue
          const reach = (ri + r[j]) * 1.05
          const ddx = p[q] - p[k]
          const ddz = p[q + 2] - p[k + 2]
          const d2 = ddx * ddx + dyj * dyj + ddz * ddz
          if (need) {
            if (d2 < reach * reach && ++found >= need) return true
          } else if (this.asleep[j] && d2 > 0 && d2 < (ri + r[j] - DEEP * Math.min(ri, r[j])) ** 2) {
            const shift = 0.5 * ((ri + r[j]) / Math.sqrt(d2) - 1)
            p[k] -= ddx * shift
            p[k + 1] += dyj * shift
            p[k + 2] -= ddz * shift
          }
        }
      }
    }
    return false
  }

  /** Whether ball i touches a body or a fixture (it may rest on either). */
  private leansOn(i: number, w: SwarmWorld) {
    const { p } = this
    const k = i * 3
    const ri = this.r[i] * 1.1
    for (const m of w.movers) {
      const l = Math.hypot((p[k] - m.c[0]) / (m.half[0] + ri), (p[k + 1] - m.c[1]) / (m.half[1] + ri), (p[k + 2] - m.c[2]) / (m.half[2] + ri))
      if (l < 1) return true
    }
    for (const c of w.colliders) {
      if (!c.on) continue
      const bx = p[k] - c.centre[0]
      const by = p[k + 1] - c.centre[1]
      const bz = p[k + 2] - c.centre[2]
      const reach = c.reach + ri
      if (bx * bx + by * by + bz * bz <= reach * reach && sdf(c, p[k], p[k + 1], p[k + 2], this.n) < ri) return true
    }
    return false
  }

  /**
   * Keeps ball i in the pit, whatever pushed it out: the walls run before the bodies and the fixtures, so that
   * their pushes can settle against each other, which leaves a body free to push a ball through a wall with
   * nothing after it to put the ball back. Measured in the page, one ball of a pour got out that way and then
   * kept going, and `sort` lays its grid over wherever the balls are: 30,000 cells became 500 million, one
   * small step took nine seconds, a 5,000-ball pit found no contacts and so never slept a ball, and the tab
   * came close to running out of memory. A sleeping ball is penned too -- a body carries those along as well --
   * or Lim's breath walked the balls under his seat down into the floor.
   *
   * It only puts the ball back, where `wall` also bounces it: a ball that was squeezed out by a breath was
   * pushed, not thrown, and giving it the bounce back left tens of balls under Lim's seat trading pushes with
   * him and never sleeping -- measured, a 5,000-ball pour settled in 10.5 s of wall time with the clamp alone
   * and 13 s with the bounce.
   */
  private pen(i: number, w: SwarmWorld) {
    const { p } = this
    const k = i * 3
    const ri = this.r[i]
    if (p[k] >= w.minX + ri && p[k] <= w.maxX - ri && p[k + 1] >= w.floor + ri && p[k + 1] <= w.top - ri && p[k + 2] >= w.minZ + ri && p[k + 2] <= w.maxZ - ri) return
    const { p0 } = this
    for (let d = 0; d < 3; d++) {
      const lo = (d === 0 ? w.minX : d === 1 ? w.floor : w.minZ) + ri
      const hi = (d === 0 ? w.maxX : d === 1 ? w.top : w.maxZ) - ri
      const back = Math.min(Math.max(p[k + d], lo), hi) - p[k + d]
      if (back === 0) continue
      p[k + d] += back
      // Where the ball should have been all along, so the step's velocity (`p` against `p0`) carries none of
      // the correction: handed it as speed, a ball squeezed a tenth of a unit out of the floor came back at
      // twelve a second and landed on top of the heap.
      p0[k + d] += back
    }
    this.touched[i] ||= 1
  }

  /** Keeps ball i on the inner side of the plane n · p = off (n a unit normal into the stage). */
  private wall(i: number, nx: number, ny: number, nz: number, off: number) {
    const { p, v } = this
    const k = i * 3
    const deep = this.r[i] - (p[k] * nx + p[k + 1] * ny + p[k + 2] * nz - off)
    if (deep <= 0) return
    p[k] += nx * deep
    p[k + 1] += ny * deep
    p[k + 2] += nz * deep
    this.bounceOff(i, nx, ny, nz, -(v[k] * nx + v[k + 1] * ny + v[k + 2] * nz) * 0.5)
  }

  /**
   * Holds ball i to the slope of the heap it is in: the ellipse the walls frame, narrowing by `lean` per unit
   * of height, so a heap's outline comes out round and its sides slope where straight walls stood it up as a
   * box. It is the heap's own slope, not a cage round the pit, so it is applied with a falloff and only to a
   * ball the heap holds (`CONE_CROWD` neighbours). A hard clamp on every touching ball was both a pump and a
   * tell: a narrowing boundary nudges a resting ball inwards, its neighbours push it up, and over a settle
   * the whole pile climbs -- measured, a bed 0.84 high on a 2.08-reach stage stood 1.70 on a 7.18-reach one,
   * over Lim's crown -- and what the clamp left was a smooth ellipse with a hard rim and a bare floor
   * outside it, which is a moulded bed and not a poured one. A ball lying alone on the mat now stays there.
   */
  private cone(i: number, w: SwarmWorld) {
    const { p, v } = this
    const held = Math.min(1, (this.crowd[i] - 1) / CONE_CROWD)
    if (held <= 0) return
    const k = i * 3
    const ri = this.r[i]
    // The slope belongs to the bed. Applying it to a mid-air contact
    // squeezed the rain into a point above the heap, injecting energy.
    const height = Math.max(0, p[k + 1] - ri - w.floor)
    const extent = Math.min(w.maxX - w.minX, w.maxZ - w.minZ)
    const weight = Math.min(1, 3 - (height * 4) / extent)
    if (weight <= 0) return
    const shrink = (w.lean ?? 0) * height + ri
    const ax = Math.max(0.05, (w.maxX - w.minX) / 2 - shrink)
    const az = Math.max(0.05, (w.maxZ - w.minZ) / 2 - shrink)
    const dx = p[k] - (w.minX + w.maxX) / 2
    const dz = p[k + 2] - (w.minZ + w.maxZ) / 2
    const rho = Math.hypot(dx / ax, dz / az)
    if (rho <= 1) return
    // A ball just past the slope is barely moved and the rim comes out ragged; one thrown well past it is
    // taken in full.
    // A projection becomes velocity on the next tick. Limit the slope's
    // correction so a high refill cannot kick a resting layer back out.
    const bite = Math.min(weight * held * Math.min(1, (rho - 1) / CONE_SOFT), 0.008 / (rho - 1))
    p[k] -= dx * (1 - 1 / rho) * bite
    p[k + 2] -= dz * (1 - 1 / rho) * bite
    const nx = -dx / (ax * ax)
    const nz = -dz / (az * az)
    const nl = Math.hypot(nx, nz)
    this.bounceOff(i, nx / nl, 0, nz / nl, -((v[k] * nx + v[k + 2] * nz) / nl) * 0.5 * bite)
    this.touched[i] ||= 1
  }

  /** After this small step, ball i moves along the unit normal at least at `speed` (the strongest contact wins). */
  private bounceOff(i: number, nx: number, ny: number, nz: number, speed: number) {
    const b = i * 4
    if (speed <= this.bounce[b + 3]) return
    this.bounce[b] = nx
    this.bounce[b + 1] = ny
    this.bounce[b + 2] = nz
    this.bounce[b + 3] = speed
  }

  /**
   * Lays the grid over the balls (cells a ball across) and counting-sorts every ball into it: cell c's balls
   * are cellItems[cellStart[c] .. cellStart[c + 1]). A ball outside the grid counts in the nearest cell.
   *
   * The cell is the biggest ball of this pour across and the grid covers only where the balls are, both taken
   * again here: held at the biggest ball ever added and laid over the whole stage, a pit of small balls scanned
   * cells several times the volume it needed and cleared cells it never used. At 10,000 that was a third of the
   * cost of settling. It reaches no further than the pit, however far a ball has got out of it: one escapee
   * sized the grid over its whole flight, and 30,000 cells became 500 million. A ball outside falls in an edge
   * cell, where `pairs` still finds it by distance like any other.
   */
  private sort(w: SwarmWorld) {
    const { p, r, count, cell, cellItems } = this
    let big = 0
    let x0 = Infinity
    let y0 = Infinity
    let z0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    let z1 = -Infinity
    for (let i = 0; i < count; i++) {
      if (r[i] > big) big = r[i]
      const k = i * 3
      if (p[k] < x0) x0 = p[k]
      if (p[k] > x1) x1 = p[k]
      if (p[k + 1] < y0) y0 = p[k + 1]
      if (p[k + 1] > y1) y1 = p[k + 1]
      if (p[k + 2] < z0) z0 = p[k + 2]
      if (p[k + 2] > z1) z1 = p[k + 2]
    }
    const size = (this.size = Math.max(1e-3, 2 * big))
    const edge = 2 * size
    this.gx = x0 = Math.max(x0, w.minX - edge)
    this.gy = y0 = Math.max(y0, w.floor - edge)
    this.gz = z0 = Math.max(z0, w.minZ - edge)
    x1 = Math.min(x1, w.maxX + edge)
    y1 = Math.min(y1, w.top + edge)
    z1 = Math.min(z1, w.maxZ + edge)
    const nx = (this.nx = Math.max(1, Math.ceil((x1 - x0) / size) + 1))
    const ny = (this.ny = Math.max(1, Math.ceil((y1 - y0) / size) + 1))
    const nz = (this.nz = Math.max(1, Math.ceil((z1 - z0) / size) + 1))
    if (this.cellStart.length < nx * ny * nz + 1) this.cellStart = new Int32Array(nx * ny * nz + 1)
    const cellStart = this.cellStart
    const cells = nx * ny * nz
    cellStart.fill(0, 0, cells + 1)
    for (let i = 0; i < count; i++) {
      const c = (this.at(p[i * 3], this.gx, nx) * ny + this.at(p[i * 3 + 1], this.gy, ny)) * nz + this.at(p[i * 3 + 2], this.gz, nz)
      cell[i] = c
      cellStart[c]++
    }
    // Running totals: cellStart[c] is where cell c ends, then each ball is put in from its cell's end back.
    for (let c = 1; c <= cells; c++) cellStart[c] += cellStart[c - 1]
    for (let i = 0; i < count; i++) cellItems[--cellStart[cell[i]]] = i
  }

  private at(x: number, from: number, n: number) {
    const c = Math.floor((x - from) / this.size)
    return c < 0 ? 0 : c >= n ? n - 1 : c
  }

  // Predicted positions are already sorted. Start sweeping at 80% of a radius
  // to catch glancing blows before a head-on swap becomes possible.
  // Expand the swept box by the longest other flight, then solve relative
  // motion against the summed radius. Stop closing motion at first impact.
  private sweep(travel: number, h: number) {
    const { p, p0, r, asleep, size, nx, ny, nz, cellItems, cellStart } = this
    const margin = size + travel
    for (let i = 0; i < this.count; i++) {
      if (asleep[i]) continue
      const a = 3 * i
      const ux = p[a] - p0[a], uy = p[a + 1] - p0[a + 1], uz = p[a + 2] - p0[a + 2]
      if (ux * ux + uy * uy + uz * uz <= SWEEP_RATIO2 * r[i] * r[i]) continue
      const x0 = this.at(Math.min(p[a], p0[a]) - margin, this.gx, nx)
      const x1 = this.at(Math.max(p[a], p0[a]) + margin, this.gx, nx)
      const y0 = this.at(Math.min(p[a + 1], p0[a + 1]) - margin, this.gy, ny)
      const y1 = this.at(Math.max(p[a + 1], p0[a + 1]) + margin, this.gy, ny)
      const z0 = this.at(Math.min(p[a + 2], p0[a + 2]) - margin, this.gz, nz)
      const z1 = this.at(Math.max(p[a + 2], p0[a + 2]) + margin, this.gz, nz)
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const row = (x * ny + y) * nz
          for (let e = cellStart[row + z0]; e < cellStart[row + z1 + 1]; e++) {
            const j = cellItems[e]
            if (i === j) continue
            const b = j * 3
            const start = asleep[j] ? p : p0
            const dx = start[b] - p0[a], dy = start[b + 1] - p0[a + 1], dz = start[b + 2] - p0[a + 2]
            const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2]
            const vx = dx - ex, vy = dy - ey, vz = dz - ez
            // Pairs still closing at the end of the interval belong to the discrete solver.
            if (ex * vx + ey * vy + ez * vz >= 0) continue
            const closing = dx * vx + dy * vy + dz * vz
            if (closing <= 0) continue
            const radius = r[i] + r[j]
            const gap = dx * dx + dy * dy + dz * dz - radius * radius
            const speed = vx * vx + vy * vy + vz * vz
            const disc = closing * closing - speed * gap
            if (disc <= 0) continue
            const t = Math.max(0, gap / (closing + Math.sqrt(disc)))
            const cx = dx - t * vx, cy = dy - t * vy, cz = dz - t * vz
            const length = Math.hypot(cx, cy, cz)
            if (length < 1e-6) continue
            const correction = (radius - (cx * ex + cy * ey + cz * ez) / length) / length
            if (correction <= 0) continue
            if (asleep[j]) {
              // Prior hits change the predicted path before velocities are rebuilt.
              const normalSpeed = (vx * cx + vy * cy + vz * cz) / (length * h)
              if (!wakesOnImpact(r[i], r[j], normalSpeed)) {
                // A sleeping neighbour takes none of the separation.
                p[a] -= cx * correction
                p[a + 1] -= cy * correction
                p[a + 2] -= cz * correction
                continue
              }
              this.rouse(j)
            }
            const share = r[j] ** 3 / (r[i] ** 3 + r[j] ** 3)
            p[a] -= cx * correction * share
            p[a + 1] -= cy * correction * share
            p[a + 2] -= cz * correction * share
            p[b] += cx * correction * (1 - share)
            p[b + 1] += cy * correction * (1 - share)
            p[b + 2] += cz * correction * (1 - share)
          }
        }
      }
    }
  }

  private grid(first: boolean, finish: boolean) {
    const { asleep, count, neighbours, offsets, cell, cellStart, cellItems, p, r } = this
    const { nx: gnx, ny: gny, nz: gnz } = this
    let used = 0
    this.reusable = true
    for (let i = 0; i < count; i++) {
      offsets[i] = used
      if (asleep[i]) continue
      const c = cell[i]
      const iz = c % gnz
      const iy = ((c - iz) / gnz) % gny
      const ix = (c - iz - iy * gnz) / (gny * gnz)
      const z0 = iz > 0 ? -1 : 0
      const z1 = iz < gnz - 1 ? 1 : 0
      // The 27 cells round it, as 9 runs of 3 side by side along z.
      for (let dx = ix > 0 ? -1 : 0; dx <= (ix < gnx - 1 ? 1 : 0); dx++) {
        for (let dy = iy > 0 ? -1 : 0; dy <= (iy < gny - 1 ? 1 : 0); dy++) {
          const row = ((ix + dx) * gny + iy + dy) * gnz + iz
          const end = cellStart[row + z1 + 1]
          for (let e = cellStart[row + z0]; e < end; e++) {
            const j = cellItems[e]
            // Awake pairs once (i < j); a sleeping neighbour always.
            if (j === i || (!asleep[j] && j < i)) continue
            // Reject distant cells before entering the contact solver.
            const dx0 = p[i * 3] - p[j * 3]
            const dy0 = p[i * 3 + 1] - p[j * 3 + 1]
            const dz0 = p[i * 3 + 2] - p[j * 3 + 2]
            const range = (r[i] + r[j]) * Math.max(NEAR, CROWD_REACH)
            if (dx0 * dx0 + dy0 * dy0 + dz0 * dz0 >= range * range) continue
            // A shell beyond contact catches neighbours pushed together by
            // earlier constraints. Rebuild on every 1/120 s substep.
            if (this.resolvePair(i, j, first, finish)) {
              if (used < neighbours.length) neighbours[used++] = j
              else this.reusable = false
            }
          }
        }
      }
    }
    offsets[count] = used
  }

  private replay(finish: boolean) {
    if (!this.reusable) return this.grid(false, finish)
    const { offsets, neighbours } = this
    for (let i = 0; i < this.count; i++) {
      const end = offsets[i + 1]
      for (let e = offsets[i]; e < end; e++) {
        this.resolvePair(i, neighbours[e], false, finish)
      }
    }
  }

  private resolvePair(i: number, j: number, first: boolean, finish: boolean) {
    const { p, v, r, asleep, touched, crowd } = this
    const k = i * 3
    const q = j * 3
    const ddx = p[q] - p[k]
    const ddy = p[q + 1] - p[k + 1]
    const ddz = p[q + 2] - p[k + 2]
    const min = r[i] + r[j]
    const d2 = ddx * ddx + ddy * ddy + ddz * ddz
    if (first && d2 < min * min * CROWD_REACH * CROWD_REACH) {
      if (crowd[i] < 255) crowd[i]++
      if (!asleep[j] && crowd[j] < 255) crowd[j]++
    }
    if (d2 >= min * min) return d2 < min * min * NEAR * NEAR
    const d = Math.sqrt(d2)
    // A shared spawn point has no normal. Use the previous separation if
    // available, then a deterministic axis for a perfectly coincident pair.
    let nx = ddx, ny = ddy, nz = ddz
    let scale = d
    if (d < 1e-6) {
      nx = this.p0[q] - this.p0[k]
      ny = this.p0[q + 1] - this.p0[k + 1]
      nz = this.p0[q + 2] - this.p0[k + 2]
      scale = Math.hypot(nx, ny, nz)
      if (scale < 1e-6) {
        // Position-based velocities come from p - p0. Two balls starting
        // together need space, not a launch impulse from the correction.
        const share = asleep[j] ? 1 : r[j] ** 3 / (r[i] ** 3 + r[j] ** 3)
        this.p0[k] -= (min - d) * share
        this.p0[q] += (min - d) * (1 - share)
        nx = scale = 1
        ny = nz = 0
      }
    }
    nx /= scale
    ny /= scale
    nz /= scale
    const pen = min - d
    // The last projection closes only deep seams and never adds friction.
    if (finish && pen < DEEP * Math.min(r[i], r[j])) return true
    if (!finish) touched[i] = touched[i] || 1
    if (asleep[j]) {
      // Hit hard, it wakes; otherwise it stands firm and this ball takes all of the correction.
      const closing = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz
      if (!finish && wakesOnImpact(r[i], r[j], closing)) {
        this.rouse(j)
        // The next substep rebuilds the neighbourhood around the awakened ball.
      } else {
        p[k] -= nx * pen
        p[k + 1] -= ny * pen
        p[k + 2] -= nz * pen
        if (!finish) this.rub(i, -1, nx, ny, nz, pen, 1, 0)
        return true
      }
    }
    if (!finish) touched[j] = touched[j] || 1
    const mi = r[i] * r[i] * r[i]
    const mj = r[j] * r[j] * r[j]
    const wi = mj / (mi + mj)
    const wj = mi / (mi + mj)
    p[k] -= nx * pen * wi
    p[k + 1] -= ny * pen * wi
    p[k + 2] -= nz * pen * wi
    p[q] += nx * pen * wj
    p[q + 1] += ny * pen * wj
    p[q + 2] += nz * pen * wj
    if (!finish) this.rub(i, j, nx, ny, nz, pen, wi, wj)
    return true
  }

  /**
   * Friction at the contact of i and j (j < 0: a sleeping ball, which stands still): the part of their
   * relative slide this small step that runs across the normal is undone in full when short, else cut by
   * `SLIDE` × the overlap. Shared as the overlap was, by `wi` and `wj`.
   */
  private rub(i: number, j: number, nx: number, ny: number, nz: number, pen: number, wi: number, wj: number) {
    const { p, p0 } = this
    const k = i * 3
    let sx = p[k] - p0[k]
    let sy = p[k + 1] - p0[k + 1]
    let sz = p[k + 2] - p0[k + 2]
    if (j >= 0) {
      const q = j * 3
      sx -= p[q] - p0[q]
      sy -= p[q + 1] - p0[q + 1]
      sz -= p[q + 2] - p0[q + 2]
    }
    const sn = sx * nx + sy * ny + sz * nz
    sx -= nx * sn
    sy -= ny * sn
    sz -= nz * sn
    const slide = Math.sqrt(sx * sx + sy * sy + sz * sz)
    if (slide < 1e-9) return
    const cut = slide < STICK * pen ? 1 : Math.min(1, (SLIDE * pen) / slide)
    p[k] -= sx * cut * wi
    p[k + 1] -= sy * cut * wi
    p[k + 2] -= sz * cut * wi
    if (j < 0) return
    const q = j * 3
    p[q] += sx * cut * wj
    p[q + 1] += sy * cut * wj
    p[q + 2] += sz * cut * wj
  }

  private rouse(i: number) {
    if (!this.asleep[i]) return
    this.asleep[i] = 0
    this.still[i] = 0
    this.calm[i] = 0
    this.held[i] = 0
    this.hung[i] = 0
    // It starts the small step where it lies.
    this.p0[i * 3] = this.p[i * 3]
    this.p0[i * 3 + 1] = this.p[i * 3 + 1]
    this.p0[i * 3 + 2] = this.p[i * 3 + 2]
  }

  private readonly n: Vec3 = [0, 0, 0]

  private collider(i: number, c: Collider) {
    const { p, v, r } = this
    const k = i * 3
    const ri = r[i]
    const bx = p[k] - c.centre[0]
    const by = p[k + 1] - c.centre[1]
    const bz = p[k + 2] - c.centre[2]
    const reach = c.reach + ri
    if (bx * bx + by * by + bz * bz > reach * reach) return
    const d = sdf(c, p[k], p[k + 1], p[k + 2], this.n)
    if (d >= ri) return
    const [nx, ny, nz] = this.n
    p[k] += nx * (ri - d)
    p[k + 1] += ny * (ri - d)
    p[k + 2] += nz * (ri - d)
    const vn = -(v[k] * nx + v[k + 1] * ny + v[k + 2] * nz)
    if (vn > c.hit) c.hit = vn
    this.bounceOff(i, nx, ny, nz, vn > BOUNCE_MIN ? vn * 0.5 * c.bounce : 0)
    this.touched[i] = 1
  }

  private mover(i: number, m: Mover) {
    const { p, v, r } = this
    const k = i * 3
    const ri = r[i]
    const dx = p[k] - m.c[0]
    const dy = p[k + 1] - m.c[1]
    const dz = p[k + 2] - m.c[2]
    const far = Math.max(m.half[0], m.half[1], m.half[2]) + ri
    if (dx * dx + dy * dy + dz * dz > far * far) return
    // Into the ellipsoid's unit sphere, grown by the ball: inside it is a touch.
    const ax = m.half[0] + ri
    const ay = m.half[1] + ri
    const az = m.half[2] + ri
    const l = Math.hypot(dx / ax, dy / ay, dz / az)
    // A ball resting on it, left on its surface by the last push, is not pushed again (or it could never sleep).
    if (l >= 1 - 1e-4) return
    // Out along the ellipsoid's normal there.
    let nx = dx / (ax * ax)
    let ny = dy / (ay * ay)
    let nz = dz / (az * az)
    const nl = Math.hypot(nx, ny, nz)
    if (l < 1e-6 || nl < 1e-9) {
      nx = 0; ny = 1; nz = 0
    } else {
      nx /= nl; ny /= nl; nz /= nl
    }
    const { p0 } = this
    const before = (p[k] - p0[k]) * nx + (p[k + 1] - p0[k + 1]) * ny + (p[k + 2] - p0[k + 2]) * nz
    const s = 1 / Math.max(l, 1e-3)
    p[k] = m.c[0] + dx * s
    p[k + 1] = m.c[1] + dy * s
    p[k + 2] = m.c[2] + dz * s
    this.touched[i] = 1
    const own = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz
    // A body whose surface comes at the ball no faster than a breath is resting there. A sleeping ball on it is moved out with it and sleeps on;
    // an awake one that comes at it gently stops on it, and being moved out with it gives it no speed (a
    // breath's swell, read as speed, kept a heap on Lim rolling for good).
    const mvn = m.v[0] * nx + m.v[1] * ny + m.v[2] * nz
    if (mvn < MOVER_REST && (this.asleep[i] || own > -PUSH_MIN)) {
      const after = (p[k] - p0[k]) * nx + (p[k + 1] - p0[k + 1]) * ny + (p[k + 2] - p0[k + 2]) * nz
      const shift = this.asleep[i] ? 0 : after - Math.max(0, before)
      p0[k] = this.asleep[i] ? p[k] : p0[k] + nx * shift
      p0[k + 1] = this.asleep[i] ? p[k + 1] : p0[k + 1] + ny * shift
      p0[k + 2] = this.asleep[i] ? p[k + 2] : p0[k + 2] + nz * shift
      return
    }
    this.rouse(i)
    // Bounce off it as off a wall moving with it, and push it back as hard.
    const vn = own - mvn
    // Only a ball flying into it pushes back. Balls resting on it weigh nothing on it, and a ball the body
    // itself runs into does not kick it either: that kick set Lim bouncing under a full pit, and the bounce
    // threw the pit back at him.
    if (vn < 0 && own < -PUSH_MIN) {
      const dv = -(1 + MOVER_BOUNCE) * vn
      const mass = BALL_MASS * (ri / REFERENCE_RADIUS) ** 3
      m.push[0] -= nx * dv * mass
      m.push[1] -= ny * dv * mass
      m.push[2] -= nz * dv * mass
    }
    this.bounceOff(i, nx, ny, nz, mvn + Math.max(0, -vn) * MOVER_BOUNCE)
    m.hit = true
  }
}
