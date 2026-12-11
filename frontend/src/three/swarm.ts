/**
 * Many small rigid balls (a ball pit of gumballs), cheap enough for a thousand or more on the main thread.
 *
 * A Jelly soft body is a hundred-odd particles with its own shape matching; a ball here is one point and a
 * radius, kept struct-of-arrays in typed buffers (`p`, `v`, `r`), dense in `0..count`. Each step is split into
 * small steps (at most `MAX_STEPS`), and each small step:
 *
 * - moves the awake balls under gravity and damping;
 * - sorts every ball into a uniform grid by hashed cell (a counting sort into `cellStart` / `cellItems`, no
 *   allocation), so a ball meets only the balls in its own and the 26 cells round it, not all of them;
 * - pushes each awake ball out of the balls it overlaps (a sleeping one stands firm unless it is hit hard),
 *   the floor, the stage's walls, the static colliders (`physics.ts`) and the movers: the soft bodies on the
 *   stage (Lim, the toys), each an ellipsoid, which gather the impulse the balls give them in `push`.
 *
 * A ball that has stayed slow while touching something for `SLEEP_S` sleeps: it costs nothing until a mover,
 * a hard hit or `wake` stirs it, so a settled pile is free. When the pit is full, `add` recycles the oldest ball.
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
  colliders: readonly Collider[]
  movers: readonly Mover[]
}

const MAX_STEPS = 4
const SMALL_STEP = 1 / 120
/** Seconds slow and supported before a ball sleeps, and how slow is slow. */
const SLEEP_S = 0.4
const SLEEP_SPEED = 0.18
/** A sleeping ball hit harder than this wakes; softer, it stands firm. */
const WAKE_SPEED = 0.9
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

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)))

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
  /** Awake balls after the last step. */
  awake = 0
  /** Hardest approach into the floor since the owner last cleared it. */
  impact = 0
  private readonly still: Float32Array
  /** Where each ball began the small step. */
  private readonly p0: Float32Array
  /** Per ball, the contact that sets its bounce this small step: a unit normal and the least speed along it. */
  private readonly bounce: Float32Array
  private readonly touched: Uint8Array
  private readonly born: Float64Array
  private births = 0
  private readonly cell: Int32Array
  private readonly cellStart: Int32Array
  private readonly cellItems: Int32Array
  private readonly mask: number
  private size = 0.2
  private readonly near = new Int32Array(27)

  constructor(cap: number) {
    this.cap = cap
    this.p = new Float32Array(cap * 3)
    this.v = new Float32Array(cap * 3)
    this.r = new Float32Array(cap)
    this.tag = new Uint8Array(cap)
    this.asleep = new Uint8Array(cap)
    this.still = new Float32Array(cap)
    this.p0 = new Float32Array(cap * 3)
    this.bounce = new Float32Array(cap * 4)
    this.touched = new Uint8Array(cap)
    this.born = new Float64Array(cap)
    this.cell = new Int32Array(cap)
    const table = nextPow2(cap * 2)
    this.mask = table - 1
    this.cellStart = new Int32Array(table + 1)
    this.cellItems = new Int32Array(cap)
  }

  /** A new ball; when the pit is full it takes the oldest one's place. Returns its index. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, tag = 0): number {
    let i = this.count
    if (i < this.cap) this.count++
    else {
      i = 0
      for (let k = 1; k < this.cap; k++) if (this.born[k] < this.born[i]) i = k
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
    this.born[i] = this.births++
    // The grid's cells are a ball across: big enough for the biggest.
    this.size = Math.max(this.size, 2 * r)
    return i
  }

  clear() {
    this.count = 0
    this.awake = 0
  }

  /** Stir every ball (the floor moved, gravity changed, something under them went). */
  wake() {
    this.asleep.fill(0, 0, this.count)
    this.still.fill(0, 0, this.count)
  }

  step(dt: number, world: SwarmWorld) {
    if (!this.count || dt <= 0) return
    for (const m of world.movers) {
      m.push[0] = m.push[1] = m.push[2] = 0
      m.hit = false
    }
    const n = Math.min(MAX_STEPS, Math.ceil(dt / SMALL_STEP))
    const h = dt / n
    for (let s = 0; s < n; s++) this.small(h, world)
    let awake = 0
    for (let i = 0; i < this.count; i++) if (!this.asleep[i]) awake++
    this.awake = awake
  }

  private small(h: number, w: SwarmWorld) {
    const { p, v, r, p0, asleep, touched, bounce, count } = this
    const keep = Math.exp(-DAMPING * h)
    for (let i = 0; i < count; i++) {
      touched[i] = 0
      bounce[i * 4 + 3] = -Infinity
      if (asleep[i]) continue
      const k = i * 3
      p0[k] = p[k]
      p0[k + 1] = p[k + 1]
      p0[k + 2] = p[k + 2]
      v[k + 1] -= w.gravity * h
      p[k] += v[k] * keep * h
      p[k + 1] += v[k + 1] * keep * h
      p[k + 2] += v[k + 2] * keep * h
    }
    this.sort()
    this.pairs()
    for (let i = 0; i < count; i++) {
      if (asleep[i]) {
        // A sleeping ball still feels a body pushing into it, which wakes it.
        for (const m of w.movers) this.mover(i, m)
        if (asleep[i]) continue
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
      if (p[k] < w.minX + ri) {
        p[k] = w.minX + ri
        this.bounceOff(i, 1, 0, 0, -v[k] * 0.5)
      } else if (p[k] > w.maxX - ri) {
        p[k] = w.maxX - ri
        this.bounceOff(i, -1, 0, 0, v[k] * 0.5)
      }
      if (p[k + 2] < w.minZ + ri) {
        p[k + 2] = w.minZ + ri
        this.bounceOff(i, 0, 0, 1, -v[k + 2] * 0.5)
      } else if (p[k + 2] > w.maxZ - ri) {
        p[k + 2] = w.maxZ - ri
        this.bounceOff(i, 0, 0, -1, v[k + 2] * 0.5)
      }
      if (p[k + 1] > w.top - ri) {
        p[k + 1] = w.top - ri
        this.bounceOff(i, 0, -1, 0, v[k + 1] * 0.5)
      }
      for (const c of w.colliders) if (c.on) this.collider(i, c)
      for (const m of w.movers) this.mover(i, m)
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
      const slow = vx * vx + vy * vy + vz * vz < SLEEP_SPEED * SLEEP_SPEED
      this.still[i] = slow && touched[i] ? this.still[i] + h : 0
      if (this.still[i] > SLEEP_S) {
        asleep[i] = 1
        v[k] = v[k + 1] = v[k + 2] = 0
      }
    }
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

  private hash(ix: number, iy: number, iz: number) {
    return (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & this.mask
  }

  /** Counting sort of every ball into its hashed cell: cell c's balls are cellItems[cellStart[c] .. cellStart[c + 1]). */
  private sort() {
    const { p, count, cell, cellStart, cellItems, size } = this
    cellStart.fill(0)
    for (let i = 0; i < count; i++) {
      const c = this.hash(Math.floor(p[i * 3] / size), Math.floor(p[i * 3 + 1] / size), Math.floor(p[i * 3 + 2] / size))
      cell[i] = c
      cellStart[c]++
    }
    // Running totals: cellStart[c] is where cell c ends, then each ball is put in from its cell's end back.
    for (let c = 1; c < cellStart.length; c++) cellStart[c] += cellStart[c - 1]
    for (let i = 0; i < count; i++) cellItems[--cellStart[cell[i]]] = i
  }

  private pairs() {
    const { p, v, r, asleep, touched, count, cellStart, cellItems, size, near } = this
    for (let i = 0; i < count; i++) {
      if (asleep[i]) continue
      const k = i * 3
      const ix = Math.floor(p[k] / size)
      const iy = Math.floor(p[k + 1] / size)
      const iz = Math.floor(p[k + 2] / size)
      // The 27 cells round it, each bucket once (two cells can hash to the same bucket).
      let seen = 0
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const c = this.hash(ix + dx, iy + dy, iz + dz)
            let dup = false
            for (let s = 0; s < seen; s++) if (near[s] === c) dup = true
            if (dup) continue
            near[seen++] = c
            const end = cellStart[c + 1]
            for (let e = cellStart[c]; e < end; e++) {
              const j = cellItems[e]
              // Awake pairs once (i < j); a sleeping neighbour always.
              if (j === i || (!asleep[j] && j < i)) continue
              const q = j * 3
              const ddx = p[q] - p[k]
              const ddy = p[q + 1] - p[k + 1]
              const ddz = p[q + 2] - p[k + 2]
              const min = r[i] + r[j]
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz
              if (d2 >= min * min || d2 < 1e-12) continue
              const d = Math.sqrt(d2)
              const nx = ddx / d
              const ny = ddy / d
              const nz = ddz / d
              const pen = min - d
              touched[i] = touched[i] || 1
              if (asleep[j]) {
                // Hit hard, it wakes; otherwise it stands firm and this ball takes all of the correction.
                const closing = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz
                if (closing > WAKE_SPEED) this.rouse(j)
                else {
                  p[k] -= nx * pen
                  p[k + 1] -= ny * pen
                  p[k + 2] -= nz * pen
                  continue
                }
              }
              touched[j] = touched[j] || 1
              const mi = r[i] ** 3
              const mj = r[j] ** 3
              const wi = mj / (mi + mj)
              const wj = mi / (mi + mj)
              p[k] -= nx * pen * wi
              p[k + 1] -= ny * pen * wi
              p[k + 2] -= nz * pen * wi
              p[q] += nx * pen * wj
              p[q + 1] += ny * pen * wj
              p[q + 2] += nz * pen * wj
            }
          }
        }
      }
    }
  }

  private rouse(i: number) {
    if (!this.asleep[i]) return
    this.asleep[i] = 0
    this.still[i] = 0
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
    this.rouse(i)
    const s = 1 / Math.max(l, 1e-3)
    p[k] = m.c[0] + dx * s
    p[k + 1] = m.c[1] + dy * s
    p[k + 2] = m.c[2] + dz * s
    // Bounce off it as off a wall moving with it, and push it back as hard.
    const mvn = m.v[0] * nx + m.v[1] * ny + m.v[2] * nz
    const vn = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz - mvn
    if (vn < 0) {
      const dv = -(1 + MOVER_BOUNCE) * vn
      m.push[0] -= nx * dv * BALL_MASS
      m.push[1] -= ny * dv * BALL_MASS
      m.push[2] -= nz * dv * BALL_MASS
    }
    this.bounceOff(i, nx, ny, nz, mvn + Math.max(0, -vn) * MOVER_BOUNCE)
    m.hit = true
    this.touched[i] = 1
  }
}
