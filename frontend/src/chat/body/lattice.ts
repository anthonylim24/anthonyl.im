/**
 * The jellies' soft body: a lattice of nodes through the whole volume, held together by overlapping
 * neighborhoods that each keep their own shape (Müller et al. 2005, §4.4 "cluster based deformation").
 *
 * `Jelly` alone matches one shape for the whole body, so everything it does is a lean, a squash or a
 * stretch. Here that pull is weak and only brings the pose home, while the neighborhoods carry the jelly:
 * a poke dents and rings outward, a landing sends a wave up to the crown, a dragged side necks out like
 * taffy, and slim parts (a curl, ears, arms) whip after the rest.
 *
 * The renderer draws a distance field, not a mesh, so what it needs is the way back: for a point in the
 * drawn body, which rest point is there. `field` holds that on a small grid in the body's own frame, as
 * what is left once the body's turn, lean and squash are taken out. `attach` runs it forward, so eyes and
 * hats sit exactly on the drawn skin.
 */
import { Jelly, extractRotation, type Vec3 } from '../../three/jelly'
import { SHAPES, sdfNormal, toSkin, type CharacterId } from './shapes'

/** The feet, below the body's origin: the stage has always stood Lim this way. */
export const BASE = -0.8
/** Cells a side. `bake` picks a cell's row out of its index by bits, so it stays 16. */
export const FIELD = 16
/** How far the field reaches past the body at rest, so a stretched one is still inside. */
const MARGIN = 0.3
const NEAR = 6

export type Feel = {
  /** Pull of the whole-body pose, and of each neighborhood (fractions per 1/60 s). */
  whole: number
  local: number
  /** Share of a neighborhood's stretch it keeps instead of undoing (0 firm, 1 goo). */
  give: number
  damping: number
  beta: number
  stray: number
  /** Share of its own weight a standing body carries inside, so soft legs and a tall crown do not sag. */
  bones: number
  /** Rides this high above its standing height on a soft cushion, instead of on its feet. */
  hover?: number
}

/** Each jelly's own wobble. */
export const FEEL: Record<CharacterId, Feel> = {
  mochi: { whole: 0.05, local: 0.34, give: 0.45, damping: 0.8, beta: 0.34, stray: 0.46, bones: 0.55 },
  soda: { whole: 0.036, local: 0.24, give: 0.6, damping: 0.55, beta: 0.4, stray: 0.52, bones: 0.65 },
  flan: { whole: 0.045, local: 0.4, give: 0.3, damping: 0.45, beta: 0.24, stray: 0.42, bones: 0.4 },
  cub: { whole: 0.06, local: 0.5, give: 0.3, damping: 0.9, beta: 0.3, stray: 0.4, bones: 0.4 },
  moon: { whole: 0.075, local: 0.42, give: 0.45, damping: 0.9, beta: 0.4, stray: 0.55, bones: 0, hover: 0.16 },
}

const lattices = new Map<CharacterId, Float32Array>()

/** Rest nodes (feet at `BASE`): a grid through the body, its outer layer slid onto the skin. */
export function latticeRest(id: CharacterId, pitch = 0.27): Float32Array {
  const known = lattices.get(id)
  if (known) return known.slice()
  const { sdf, lo, hi, tips } = SHAPES[id]
  const nodes: Vec3[] = []
  const add = (p: Vec3, gap: number) => {
    if (nodes.every((n) => Math.hypot(n[0] - p[0], n[1] - p[1], n[2] - p[2]) > gap)) nodes.push(p)
  }
  for (const t of tips) add(t, 0.02)
  // Mirrored grid, so the body never drifts to one side by its own build.
  const nx = Math.ceil(hi[0] / pitch)
  const nz = Math.ceil(Math.max(hi[2], -lo[2]) / pitch)
  for (let j = 0; j * pitch <= hi[1] + pitch; j++) {
    for (let k = -nz; k <= nz; k++) {
      for (let i = -nx; i <= nx; i++) {
        const p: Vec3 = [i * pitch, j * pitch, k * pitch]
        const d = sdf(...p)
        if (d > pitch * 0.62) continue
        const at = d < -pitch * 0.5 ? p : toSkin(sdf, p)
        if (sdf(...at) < 0.02) add(at, pitch * 0.5)
      }
    }
  }
  const out = new Float32Array(nodes.length * 3)
  nodes.forEach((n, i) => out.set([n[0], n[1] + BASE, n[2]], i * 3))
  lattices.set(id, out)
  return out.slice()
}

export class LatticeBody extends Jelly {
  readonly feel: Feel
  /** Rest point minus own-frame point on a `FIELD`³ grid (x fastest), xyz + a spare. */
  readonly field = new Float32Array(FIELD ** 3 * 4)
  /** The grid's corner and size, measured from the rest centroid. */
  readonly fieldLo: Vec3
  readonly fieldSize: Vec3
  /** Steepest slope of `field`: how far a ray may trust the rest distance (see `lipschitz`). */
  slope = 0
  /** World → own frame, row-major, for the renderer. */
  readonly back = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  /** Firmness of the neighborhoods, 1 as made. A hard shake raises it. */
  firm = 1

  // Neighborhoods, flat: members[start[i] .. start[i + 1]] around node i.
  private readonly start: Uint32Array
  private readonly members: Uint16Array
  /** Members' rest offsets from the neighborhood's rest center, and Aqq⁻¹ per neighborhood. */
  private readonly offs: Float32Array
  private readonly inv: Float32Array
  private readonly turns: [number, number, number, number][]
  private readonly sum: Float32Array
  private readonly share: Float32Array
  private readonly residual: Float32Array
  private readonly cellNode: Uint16Array
  private readonly cellWeight: Float32Array
  private readonly first: Float32Array
  /** Cells near enough the skin for a ray to read closely. */
  private readonly close: Uint8Array
  private readonly a = [0, 0, 0, 0, 0, 0, 0, 0, 0]

  constructor(id: CharacterId, opts: { gravity: Vec3; friction?: number }) {
    const feel = FEEL[id]
    super(latticeRest(id), {
      fixedElastic: true, stiffness: feel.whole, beta: feel.beta, damping: feel.damping,
      gravity: opts.gravity, floor: 0, friction: opts.friction ?? 0.45, maxStray: feel.stray,
    })
    this.feel = feel
    const { q, count } = this
    const dist = (i: number, j: number) => Math.hypot(q[i * 3] - q[j * 3], q[i * 3 + 1] - q[j * 3 + 1], q[i * 3 + 2] - q[j * 3 + 2])
    const lists = Array.from({ length: count }, (_, i) => {
      const all = Array.from({ length: count }, (_, j) => j).sort((a, b) => dist(i, a) - dist(i, b))
      return all.filter((j, n) => n < 10 || (n < 22 && dist(i, j) < 0.48))
    })
    this.start = new Uint32Array(count + 1)
    lists.forEach((l, i) => (this.start[i + 1] = this.start[i] + l.length))
    this.members = Uint16Array.from(lists.flat())
    this.offs = new Float32Array(this.members.length * 3)
    this.inv = new Float32Array(count * 9)
    this.turns = lists.map(() => [0, 0, 0, 1])
    this.share = new Float32Array(count)
    this.sum = new Float32Array(count * 3)
    lists.forEach((l, i) => {
      const c = [0, 0, 0]
      for (const j of l) for (let k = 0; k < 3; k++) c[k] += q[j * 3 + k] / l.length
      const s = [0, 0, 0, 0, 0, 0, 0, 0, 0]
      l.forEach((j, n) => {
        this.share[j]++
        const o = [0, 1, 2].map((k) => q[j * 3 + k] - c[k])
        this.offs.set(o, (this.start[i] + n) * 3)
        for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) s[r * 3 + k] += o[r] * o[k]
      })
      // A little of the identity keeps a flat neighborhood (a fringe, an ear) invertible.
      for (let k = 0; k < 9; k += 4) s[k] += 0.004 * l.length
      this.inv.set(inverse(s), i * 9)
    })

    const { lo, hi } = SHAPES[id]
    const c = this.rest0
    this.fieldLo = [lo[0] - MARGIN - c[0], lo[1] - MARGIN + BASE - c[1], lo[2] - MARGIN - c[2]]
    this.fieldSize = [hi[0] - lo[0] + 2 * MARGIN, hi[1] - lo[1] + 2 * MARGIN, hi[2] - lo[2] + 2 * MARGIN]
    this.residual = new Float32Array(count * 3)
    this.close = new Uint8Array(FIELD ** 3)
    this.first = new Float32Array(FIELD ** 3 * 4)
    this.cellNode = new Uint16Array(FIELD ** 3 * NEAR)
    this.cellWeight = new Float32Array(FIELD ** 3 * NEAR)
    this.bindField(id)
  }

  protected override relax(p: Float32Array, h: number) {
    const { start, members, offs, inv, turns, sum, share, a, count } = this
    const [sx, sy, sz] = [this.squash[0] * this.scale, this.squash[1] * this.scale, this.squash[2] * this.scale]
    const give = this.feel.give
    sum.fill(0)
    for (let i = 0; i < count; i++) {
      const from = start[i]
      const to = start[i + 1]
      const n = to - from
      let cx = 0
      let cy = 0
      let cz = 0
      for (let m = from; m < to; m++) {
        const j = members[m] * 3
        cx += p[j]
        cy += p[j + 1]
        cz += p[j + 2]
      }
      cx /= n
      cy /= n
      cz /= n
      a.fill(0)
      for (let m = from, o = from * 3; m < to; m++, o += 3) {
        const j = members[m] * 3
        // The asked-for squash is taken out first, so a neighborhood never fights it.
        const x = (p[j] - cx) / sx
        const y = (p[j + 1] - cy) / sy
        const z = (p[j + 2] - cz) / sz
        a[0] += x * offs[o]; a[1] += x * offs[o + 1]; a[2] += x * offs[o + 2]
        a[3] += y * offs[o]; a[4] += y * offs[o + 1]; a[5] += y * offs[o + 2]
        a[6] += z * offs[o]; a[7] += z * offs[o + 1]; a[8] += z * offs[o + 2]
      }
      const turn = turns[i]
      extractRotation(a, turn, 2)
      const [qx, qy, qz, qw] = turn
      const r0 = 1 - 2 * (qy * qy + qz * qz), r1 = 2 * (qx * qy - qz * qw), r2 = 2 * (qx * qz + qy * qw)
      const r3 = 2 * (qx * qy + qz * qw), r4 = 1 - 2 * (qx * qx + qz * qz), r5 = 2 * (qy * qz - qx * qw)
      const r6 = 2 * (qx * qz - qy * qw), r7 = 2 * (qy * qz + qx * qw), r8 = 1 - 2 * (qx * qx + qy * qy)
      const v = i * 9
      let l0 = a[0] * inv[v] + a[1] * inv[v + 3] + a[2] * inv[v + 6], l1 = a[0] * inv[v + 1] + a[1] * inv[v + 4] + a[2] * inv[v + 7], l2 = a[0] * inv[v + 2] + a[1] * inv[v + 5] + a[2] * inv[v + 8]
      let l3 = a[3] * inv[v] + a[4] * inv[v + 3] + a[5] * inv[v + 6], l4 = a[3] * inv[v + 1] + a[4] * inv[v + 4] + a[5] * inv[v + 7], l5 = a[3] * inv[v + 2] + a[4] * inv[v + 5] + a[5] * inv[v + 8]
      let l6 = a[6] * inv[v] + a[7] * inv[v + 3] + a[8] * inv[v + 6], l7 = a[6] * inv[v + 1] + a[7] * inv[v + 4] + a[8] * inv[v + 7], l8 = a[6] * inv[v + 2] + a[7] * inv[v + 5] + a[8] * inv[v + 8]
      // Jelly does not compress: a stretch one way is paid for the other two. Turned inside out, it gets none.
      const det = l0 * (l4 * l8 - l5 * l7) - l1 * (l3 * l8 - l5 * l6) + l2 * (l3 * l7 - l4 * l6)
      const k = det > 0.05 ? give : 0
      const e = (det > 0.05 ? 1 / Math.cbrt(det) : 0) * k
      const f = 1 - k
      l0 = l0 * e + r0 * f; l1 = l1 * e + r1 * f; l2 = l2 * e + r2 * f
      l3 = l3 * e + r3 * f; l4 = l4 * e + r4 * f; l5 = l5 * e + r5 * f
      l6 = l6 * e + r6 * f; l7 = l7 * e + r7 * f; l8 = l8 * e + r8 * f
      for (let m = from, o = from * 3; m < to; m++, o += 3) {
        const j = members[m] * 3
        const x = offs[o]
        const y = offs[o + 1]
        const z = offs[o + 2]
        sum[j] += cx + sx * (l0 * x + l1 * y + l2 * z)
        sum[j + 1] += cy + sy * (l3 * x + l4 * y + l5 * z)
        sum[j + 2] += cz + sz * (l6 * x + l7 * y + l8 * z)
      }
    }
    const lift = (this.contacts > 0 ? -this.gravity[1] * this.feel.bones : 0) * h * h + this.cushion(h)
    // Afloat there is no floor to rub on: the water holds it in place instead.
    const still = lift > 0 && this.feel.hover ? 3 * h * h : 0
    // The step length is fixed (1/120 s), so a plain fraction per 1/60 s is enough here.
    const pull = 1 - Math.pow(1 - Math.min(0.96, this.feel.local * this.firm), h * 60)
    for (let i = 0, j = 0; i < count; i++, j += 3) {
      p[j] += (sum[j] / share[i] - p[j]) * pull - this.drift[0] * still
      p[j + 1] += (sum[j + 1] / share[i] - p[j + 1]) * pull + lift
      p[j + 2] += (sum[j + 2] / share[i] - p[j + 2]) * pull - this.drift[2] * still
    }
  }

  /** The push of the water under a hovering jelly over a step, as a distance: a spring that only pushes up. */
  private cushion(h: number) {
    const { hover } = this.feel
    if (!hover) return 0
    const under = this.ride - this.center[1]
    if (under <= -0.12) return 0
    // Fades in over the last of the fall, so a jump leaves it and a landing meets it without a knock.
    const near = Math.min(1, (under + 0.12) / 0.12)
    this.velocity(this.drift)
    return near * Math.max(0, -this.gravity[1] + 46 * under - 7 * this.drift[1]) * h * h
  }

  /** Height of the middle when hovering at rest. */
  private get ride() {
    return this.rest0[1] - BASE * this.scale + (this.feel.hover ?? 0) + (this.floor ?? 0)
  }

  override step(dt: number) {
    const falling = this.velocity(this.drift)[1]
    const above = this.center[1] - this.ride
    super.step(dt)
    if (!this.feel.hover) return
    // The stage asks what a body stands on by its contacts, and how hard it came down by the floor's knock.
    if (this.center[1] < this.ride + 0.1) {
      this.contacts = Math.max(this.contacts, 1)
      if (above >= 0.1) this.floorImpact = Math.max(this.floorImpact, -falling)
    }
  }

  /** Each grid cell's nearest nodes and their weights: fixed at rest, so a frame only sums. */
  private bindField(id: CharacterId) {
    const { q, count, fieldLo, fieldSize } = this
    const near = Array.from({ length: count }, (_, i) => ({ i, d: 0 }))
    for (let c = 0; c < FIELD ** 3; c++) {
      const at = [c % FIELD, Math.floor(c / FIELD) % FIELD, Math.floor(c / FIELD ** 2)].map((g, k) => fieldLo[k] + (fieldSize[k] * (g + 0.5)) / FIELD)
      for (const n of near) n.d = Math.hypot(q[n.i * 3] - at[0], q[n.i * 3 + 1] - at[1], q[n.i * 3 + 2] - at[2])
      near.sort((a, b) => a.d - b.d)
      this.close[c] = SHAPES[id].sdf(at[0] + this.rest0[0], at[1] + this.rest0[1] - BASE, at[2] + this.rest0[2]) < 0.3 ? 1 : 0
      let total = 0
      for (let k = 0; k < NEAR; k++) total += 1 / (near[k].d ** 2 + 0.012)
      for (let k = 0; k < NEAR; k++) {
        this.cellNode[c * NEAR + k] = near[k].i
        this.cellWeight[c * NEAR + k] = 1 / (near[k].d ** 2 + 0.012) / total
      }
    }
  }

  /** Bring `field`, `back` and `slope` up to date. Once a frame, after the last `step`. */
  bake() {
    const { m, squash, scale, center, x, q, residual, back, count } = this
    const f = [0, 1, 2].flatMap((r) => [0, 1, 2].map((k) => m[r * 3 + k] * squash[r] * scale))
    const inv = inverse(f)
    for (let k = 0; k < 9; k++) back[k] = inv[k]
    for (let i = 0; i < count * 3; i += 3) {
      const dx = x[i] - center[0]
      const dy = x[i + 1] - center[1]
      const dz = x[i + 2] - center[2]
      residual[i] = q[i] - (inv[0] * dx + inv[1] * dy + inv[2] * dz)
      residual[i + 1] = q[i + 1] - (inv[3] * dx + inv[4] * dy + inv[5] * dz)
      residual[i + 2] = q[i + 2] - (inv[6] * dx + inv[7] * dy + inv[8] * dz)
    }
    const { first, field, cellNode, cellWeight, fieldLo, fieldSize } = this
    for (let c = 0; c < FIELD ** 3; c++) {
      let ex = 0
      let ey = 0
      let ez = 0
      for (let k = c * NEAR; k < (c + 1) * NEAR; k++) {
        const j = cellNode[k] * 3
        const w = cellWeight[k]
        ex += residual[j] * w
        ey += residual[j + 1] * w
        ez += residual[j + 2] * w
      }
      first[c * 4] = ex
      first[c * 4 + 1] = ey
      first[c * 4 + 2] = ez
    }
    // Those sums are by rest position; read once more from where each cell's own rest point turned out to be.
    const s = this.sample
    let c = 0
    for (let iz = 0; iz < FIELD; iz++) {
      for (let iy = 0; iy < FIELD; iy++) {
        for (let ix = 0; ix < FIELD; ix++, c += 4) {
          if (!this.close[c >> 2]) {
            field[c] = first[c]
            field[c + 1] = first[c + 1]
            field[c + 2] = first[c + 2]
            continue
          }
          readField(first, fieldLo, fieldSize, fieldLo[0] + (fieldSize[0] * (ix + 0.5)) / FIELD + first[c], fieldLo[1] + (fieldSize[1] * (iy + 0.5)) / FIELD + first[c + 1], fieldLo[2] + (fieldSize[2] * (iz + 0.5)) / FIELD + first[c + 2], s)
          field[c] = s[0]
          field[c + 1] = s[1]
          field[c + 2] = s[2]
        }
      }
    }
    let steep = 0
    const strides = [4, FIELD * 4, FIELD * FIELD * 4]
    for (let k = 0; k < 3; k++) {
      const perStep = (FIELD / fieldSize[k]) ** 2
      const stride = strides[k]
      for (let i = 0, cell = 0; i < field.length; i += 4, cell++) {
        const g = (cell >> (k * 4)) & 15
        if (g === FIELD - 1) continue
        const dx = field[i + stride] - field[i]
        const dy = field[i + stride + 1] - field[i + 1]
        const dz = field[i + stride + 2] - field[i + 2]
        const d = (dx * dx + dy * dy + dz * dz) * perStep
        if (d > steep) steep = d
      }
    }
    this.slope = Math.sqrt(steep)
  }
  private readonly sample: Vec3 = [0, 0, 0]
  private readonly drift: Vec3 = [0, 0, 0]

  /** World length one unit of rest distance is sure to be worth: what a ray may step by. */
  get lipschitz() {
    const b = this.back
    // The largest row sum bounds how much `back` can lengthen a step.
    const grow = Math.sqrt(b.reduce((s, v) => s + v * v, 0) / 3)
    const most = Math.max(Math.hypot(b[0], b[3], b[6]), Math.hypot(b[1], b[4], b[7]), Math.hypot(b[2], b[5], b[8]), grow)
    return 1 / (most * (1 + Math.min(1.2, this.slope)))
  }

  /** The rest point drawn at a world point. */
  toRest(p: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
    const { back: b, center: c, rest0 } = this
    const dx = p[0] - c[0]
    const dy = p[1] - c[1]
    const dz = p[2] - c[2]
    const x = b[0] * dx + b[1] * dy + b[2] * dz
    const y = b[3] * dx + b[4] * dy + b[5] * dz
    const z = b[6] * dx + b[7] * dy + b[8] * dz
    readField(this.field, this.fieldLo, this.fieldSize, x, y, z, out)
    out[0] += x + rest0[0]
    out[1] += y + rest0[1]
    out[2] += z + rest0[2]
    return out
  }

  /** Where a rest point is drawn now: `toRest` run backwards, so what it carries never leaves the skin. */
  override attach(restPoint: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
    const { rest0, m, squash, scale, center } = this
    const x = restPoint[0] - rest0[0]
    const y = restPoint[1] - rest0[1]
    const z = restPoint[2] - rest0[2]
    const e: Vec3 = [0, 0, 0]
    let ax = x
    let ay = y
    let az = z
    for (let i = 0; i < 6; i++) {
      readField(this.field, this.fieldLo, this.fieldSize, ax, ay, az, e)
      // Half steps: a deep dent folds the field enough that whole ones would hunt.
      ax += (x - e[0] - ax) * 0.8
      ay += (y - e[1] - ay) * 0.8
      az += (z - e[2] - az) * 0.8
    }
    out[0] = center[0] + squash[0] * scale * (m[0] * ax + m[1] * ay + m[2] * az)
    out[1] = center[1] + squash[1] * scale * (m[3] * ax + m[4] * ay + m[5] * az)
    out[2] = center[2] + squash[2] * scale * (m[6] * ax + m[7] * ay + m[8] * az)
    return out
  }
}

/** Trilinear read, held at the edge: the GPU's sampler does the same. */
function readField(f: Float32Array, lo: Vec3, size: Vec3, x: number, y: number, z: number, out: Vec3) {
  const top = FIELD - 1
  const u = Math.min(top, Math.max(0, ((x - lo[0]) / size[0]) * FIELD - 0.5))
  const v = Math.min(top, Math.max(0, ((y - lo[1]) / size[1]) * FIELD - 0.5))
  const w = Math.min(top, Math.max(0, ((z - lo[2]) / size[2]) * FIELD - 0.5))
  const i = Math.min(top - 1, Math.floor(u))
  const j = Math.min(top - 1, Math.floor(v))
  const k = Math.min(top - 1, Math.floor(w))
  const fx = u - i
  const fy = v - j
  const fz = w - k
  const at = (i + (j + k * FIELD) * FIELD) * 4
  const dy = FIELD * 4
  const dz = FIELD * dy
  const gx = 1 - fx
  const w00 = gx * (1 - fy) * (1 - fz), w10 = fx * (1 - fy) * (1 - fz), w01 = gx * fy * (1 - fz), w11 = fx * fy * (1 - fz)
  const v00 = gx * (1 - fy) * fz, v10 = fx * (1 - fy) * fz, v01 = gx * fy * fz, v11 = fx * fy * fz
  for (let c = 0; c < 3; c++) {
    const n = at + c
    out[c] =
      f[n] * w00 + f[n + 4] * w10 + f[n + dy] * w01 + f[n + dy + 4] * w11 +
      f[n + dz] * v00 + f[n + dz + 4] * v10 + f[n + dz + dy] * v01 + f[n + dz + dy + 4] * v11
  }
}

function inverse(m: ArrayLike<number>): number[] {
  const a = m[4] * m[8] - m[5] * m[7]
  const b = m[5] * m[6] - m[3] * m[8]
  const c = m[3] * m[7] - m[4] * m[6]
  const d = m[0] * a + m[1] * b + m[2] * c
  const i = Math.abs(d) < 1e-9 ? 0 : 1 / d
  if (!i) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return [
    a * i, (m[2] * m[7] - m[1] * m[8]) * i, (m[1] * m[5] - m[2] * m[4]) * i,
    b * i, (m[0] * m[8] - m[2] * m[6]) * i, (m[2] * m[3] - m[0] * m[5]) * i,
    c * i, (m[1] * m[6] - m[0] * m[7]) * i, (m[0] * m[4] - m[1] * m[3]) * i,
  ]
}

/** The skin normal at a rest point given from `BASE`. */
export const skinNormal = (id: CharacterId, p: Vec3) => sdfNormal(SHAPES[id].sdf, [p[0], p[1] - BASE, p[2]])
