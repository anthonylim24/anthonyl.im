import { clamp, dot, lerp, mix3, norm, random, smooth, TAU, type Vec3 } from './math'

/** A part's index in the shader's matrices. `cast` is the body as its shadow sees it, and `tie` is where the topknot stands, whichever it has. */
export const PART = { body: 0, knot: 1, rope: 2, armL: 3, armR: 4, footL: 5, footR: 6, cast: 7, eyeL: 8, eyeR: 9, tie: 10 } as const
export const PARTS = 11

/** Folds around the body, gathered at the top. */
export const PLEATS = 12
/** An elder has more of them. They wind the same way, so a place on pleat `p` is on `p * OLD_PLEATS / PLEATS` of these. */
export const OLD_PLEATS = 14
/** How deep the body is for its width. */
export const DEPTH = 0.88
/** Where the topknot is tied. */
export const TIE: Vec3 = [0, 1.02, 0]

/** One place on the surface. */
export interface Spot {
  at: Vec3
  n: Vec3
  /** The way the pile lies. */
  comb: Vec3
  /** 0 in a crease and 1 on a ridge. */
  fold: number
  /** Which pleat it belongs to, as a number that runs around the body. */
  pleat: number
  /** 0 at the top of the topknot and 1 underneath: how far a new color has to run. */
  run: number
  /** The same place on an elder, whose pleats fall elsewhere: `swell` is how much farther out it is. */
  old?: { n: Vec3; fold: number; swell: number }
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const less = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** How far around the tie a direction falls, in turns. The pleats wind a little as they climb to it. */
function woundAt(d: Vec3) {
  const around = Math.atan2(d[0], d[2])
  return (around + 0.62 * smooth(0.15, 1, d[1]) ** 1.4 + 0.07 * Math.sin(around * 3 + 1) + 0.05 * Math.sin(around * 5)) / TAU
}
const ridge = (pleat: number) => Math.abs(Math.cos(pleat * Math.PI)) ** 0.62
/** The folds are deepest under the tie and gone by the middle, sooner over the face. */
function foldsAt(d: Vec3) {
  const front = smooth(0.35, 0.9, d[2])
  return smooth(lerp(-0.35, 0.18, front), lerp(0.75, 0.86, front), d[1])
}
const FOLD = 0.23
/** An elder's are deeper. */
const OLD_FOLD = 0.26

/** The body's surface in a direction, before and after it is an elder: round, wider below, drawn up into folds at the top. */
function forms(d: Vec3): readonly [Vec3, Vec3] {
  const [x, y, z] = d
  const [wound, folds] = [woundAt(d), foldsAt(d)]
  const girth = 0.98 + 0.12 * smooth(0.1, -0.7, y) - 0.06 * smooth(0.05, 0.6, y) - 0.36 * smooth(0.72, 1, y) ** 1.6
  const up = y < 0 ? -(1 - (1 + y) ** 1.16) : y + 0.1 * smooth(0.8, 1, y)
  const at = (deep: number, pleats: number): Vec3 => {
    const wide = girth * (1 + deep * folds * (ridge(wound * pleats) - 0.68))
    return [x * wide, up, z * wide * DEPTH]
  }
  return [at(FOLD, PLEATS), at(OLD_FOLD, OLD_PLEATS)]
}
export const form = (d: Vec3): Vec3 => forms(d)[0]

function bodySpot(d: Vec3): Spot {
  const a = norm(cross(d, Math.abs(d[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0]))
  const b = cross(a, d)
  const e = 0.004
  const step = (v: Vec3, k: number) => forms(norm([d[0] + v[0] * k, d[1] + v[1] * k, d[2] + v[2] * k]))
  const [up, low, left, right] = [step(b, e), step(b, -e), step(a, e), step(a, -e)]
  const normal = (old: 0 | 1) => {
    const n = norm(cross(less(up[old], low[old]), less(left[old], right[old])))
    return dot(n, d) < 0 ? (n.map((v) => -v) as Vec3) : n
  }
  const [wound, folds] = [woundAt(d), foldsAt(d)]
  const [at, old] = forms(d)
  /* The pile falls from the tie, and fans out from between the eyes over the face. */
  const down = less(low[0], up[0])
  const fan: Vec3 = [d[0], d[1] - 0.12, 0]
  const front = smooth(0.6, 0.9, d[2]) * smooth(0.55, 0.2, d[1])
  const comb = norm(mix3(norm(down), norm(fan), front * 0.4))
  const fold = (pleats: number) => 1 - folds * (1 - ridge(wound * pleats))
  return {
    at, n: normal(0), comb, fold: fold(PLEATS), pleat: wound * PLEATS, run: 0.3 + 0.7 * (1 - (at[1] + 1) / 2),
    old: { n: normal(1), fold: fold(OLD_PLEATS), swell: Math.hypot(old[0], old[2]) / Math.max(1e-6, Math.hypot(at[0], at[2])) },
  }
}

/* ── The topknot ─────────────────────────────────────────────── */

/** A soft roll of cloth: a path, how thick it is along it, and which color it takes. */
interface Roll {
  path: (v: number) => Vec3
  thick: (v: number) => number
  pleat: number
  /** What it presses against, which is where it is dark. A strand has its rope's core. */
  core?: (v: number) => Vec3
  rows?: number
  /** How far a hat lifts it to clear the rim. */
  lift?: number
}
/** A curve through four points. */
const curve = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => (v: number) => {
  const u = 1 - v
  return [0, 1, 2].map((i) => u * u * u * a[i] + 3 * u * u * v * b[i] + 3 * u * v * v * c[i] + v * v * v * d[i]) as Vec3
}
const round = (v: number, sharp = 0.12) => Math.sqrt(clamp(1 - Math.max(0, Math.abs(v * 2 - 1) - 1 + sharp * 2) ** 2 / (sharp * 2) ** 2))

/** A gather of the cloth that rises from the tie, folds over and tucks back. `way` is its heading and `wind` its twist. */
function loop(way: number, out: number, tall: number, thick: number, wind: number, pleat: number, lift = 0): Roll {
  const to = (a: number, r: number, y: number): Vec3 => [Math.sin(a) * r, y + lift, Math.cos(a) * r]
  return {
    path: curve(to(way - wind, 0.045, -0.05), to(way - wind * 0.4, out * 0.35, tall * 1.35), to(way + wind * 0.3, out * 1.25, tall * 1.3), to(way + wind, out * 0.92, tall * 0.18)),
    thick: (v) => thick * round(v, 0.16) * (0.82 + 0.3 * Math.sin(v * Math.PI)),
    pleat,
  }
}
/** The band of cloth that crosses in front and holds it all. */
const tie = (r: number, thick: number, y: number, tilt: number): Roll => ({
  path: (v) => {
    const a = v * TAU * 1.12 + 0.5
    return [Math.sin(a) * r, y + Math.sin(a) * tilt + v * 0.03, Math.cos(a) * r]
  },
  thick: (v) => thick * round(v, 0.07),
  pleat: 0,
})
/** A curve laid through any number of points. */
const through = (points: readonly Vec3[]) => (v: number) => {
  const p = (i: number) => points[clamp(i, 0, points.length - 1)]
  const s = clamp(v, 0, 0.9999) * (points.length - 1)
  const i = Math.floor(s)
  const t = s - i
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)]
  return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)) as Vec3
}
const laid = (points: readonly Vec3[], thick: number, pleat: number): Roll => ({
  path: through(points),
  thick: (v) => thick * round(v, 0.1) * (0.84 + 0.26 * smooth(0.1, 0.75, v)),
  pleat,
})
/** One of the three strands wound round each other to make a rope. */
function strand(core: (v: number) => Vec3, i: number): Roll {
  const full = (v: number) => lerp(0.72, 1, smooth(0, 0.3, v) * smooth(1, 0.7, v))
  return {
    path: (v) => {
      const c = core(v)
      const along = norm(less(core(v + 0.01), core(v - 0.01)))
      const x = norm(cross(along, [0.12, 0.1, 1]))
      const y = cross(x, along)
      const a = v * 12.5 + (i * TAU) / 3
      return c.map((at, k) => at + (x[k] * Math.cos(a) + y[k] * Math.sin(a)) * 0.072 * full(v)) as Vec3
    },
    thick: (v) => 0.067 * full(v) * round(v, 0.05),
    pleat: i,
    core,
    rows: 72,
  }
}
/** A loose end of cloth: which way it lies, how far out, how high it bows and ends, and how thick it is. */
const end = (way: number, out: number, bow: number, last: number, thick: number, pleat: number): Roll => ({
  path: (v) => {
    const u = 1 - v
    const r = 2 * u * v * out * 0.55 + v * v * out + u * u * 0.03
    return [Math.sin(way) * r, 2 * u * v * bow + v * v * last, Math.cos(way) * r]
  },
  thick: (v) => thick * round(v, 0.16) * lerp(1, 0.95, v * v),
  pleat,
  rows: 24,
  lift: last > 0.1 ? 0.08 : 0.24,
})

const KNOT: readonly Roll[] = [
  /* The last fold goes over the front, from low on one side to a loop on the other, and is what closes it. */
  laid([[-0.15, -0.03, 0.03], [-0.085, 0.005, 0.125], [0.03, 0.055, 0.155], [0.145, 0.125, 0.1], [0.225, 0.15, 0], [0.19, 0.06, -0.06]], 0.06, 2),
  laid([[0.02, 0, 0.05], [-0.045, 0.12, 0.09], [-0.03, 0.235, 0.075], [0.055, 0.255, 0.02], [0.07, 0.12, -0.03]], 0.078, 0),
  laid([[-0.03, 0, 0.04], [-0.12, 0.08, 0.07], [-0.215, 0.16, 0.04], [-0.2, 0.15, -0.05], [-0.09, 0.05, -0.05]], 0.068, 1),
  loop(2.35, 0.17, 0.17, 0.076, 0.6, 3), loop(-2.45, 0.16, 0.18, 0.076, 0.6, 4), tie(0.12, 0.046, 0.005, 0.03),
]
const CORE = through([
  [-0.22, -0.03, 0.05], [-0.08, 0.05, 0.15], [0.1, 0.13, 0.14], [0.19, 0.25, 0.03], [0.1, 0.385, -0.02],
  [-0.06, 0.385, 0], [-0.15, 0.26, 0], [-0.1, 0.12, -0.06], [0.06, 0.02, -0.09],
])
const ENDS: readonly Roll[] = [
  end(-1.4, 0.42, 0.22, 0.01, 0.094, 3), end(1.35, 0.43, 0.2, -0.02, 0.09, 4), end(1.75, 0.36, 0.46, 0.24, 0.092, 5),
  end(-1.85, 0.34, 0.48, 0.26, 0.092, 6), end(3.14, 0.38, 0.2, 0, 0.092, 7),
]
/** An elder's topknot, in place of the first: one thick rope turned over on itself, with its loose ends fanned out under it.
 * `ropePoints` and `ends` in the app's `NibShape.h` are the same curves. */
const ROPE: readonly Roll[] = [strand(CORE, 0), strand(CORE, 1), strand(CORE, 2), ...ENDS]
/** Places along the middles of the loose ends, for touch. */
export const TIPS: readonly { at: Vec3; lift: number }[] = ENDS.flatMap(({ path, lift = 0 }) => [0.35, 0.65, 0.95].map((v) => ({ at: path(v), lift })))
/** Places along the middle of the rope itself. */
export const COIL: readonly Vec3[] = Array.from({ length: 11 }, (_, i) => CORE(0.04 + i * 0.092))
/** Hairs go to a rope's strands and ends by how much of each shows. */
const ropeTurn = (i: number) => (i % 20 < 13 ? (i % 20) % 3 : 3 + (((i % 20) - 13) % 5))

function rollSpot(roll: Roll, u: number, v: number): Spot {
  const e = 0.006
  const c = roll.path(v)
  const t = norm(less(roll.path(v + e), roll.path(v - e)))
  const s = norm(cross(t, Math.abs(t[1]) > 0.96 ? [0, 0, 1] : [0, 1, 0]))
  const r = cross(s, t)
  const a = u * TAU
  const thick = roll.thick(v)
  const swell = (roll.thick(Math.min(1, v + e)) - roll.thick(Math.max(0, v - e))) / (e * 4)
  const side = [0, 1, 2].map((i) => s[i] * Math.cos(a) + r[i] * Math.sin(a)) as Vec3
  const n = norm([0, 1, 2].map((i) => side[i] - t[i] * clamp(swell, -3, 3)))
  const at = [0, 1, 2].map((i) => c[i] + side[i] * thick) as Vec3
  /* Rolls press together toward the middle, which is where it is dark. */
  const lit = dot(n, norm(less(at, roll.core?.(v) ?? [0, 0.05, 0])))
  const open = roll.core ? smooth(0.6, 0.96, lit) : smooth(-0.3, 0.75, lit)
  return { at, n, comb: t, fold: open, pleat: roll.pleat, run: 0.24 * (1 - clamp(at[1] / 0.35)) }
}

/* ── Arms and feet ───────────────────────────────────────────── */

/** A stub that hangs from its top end, a little fuller at the paw. */
function armSpot(d: Vec3): Spot {
  const wide = 1 + 0.06 * smooth(0, -0.6, d[1]) + 0.34 * smooth(-0.1, 0.8, d[1])
  return { at: [d[0] * wide, d[1], d[2] * wide], n: d, comb: norm([-d[1] * d[0] * 0.2, -1, -d[1] * d[2] * 0.2]), fold: 1, pleat: 0, run: 0.62 + 0.2 * (1 - d[1]) * 0.5 }
}
/** A flat-soled foot. */
function footSpot(d: Vec3): Spot {
  const y = d[1] < 0 ? -(1 - (1 + d[1]) ** 1.7) : d[1]
  return { at: [d[0], y, d[2]], n: norm([d[0], d[1] * 1.3, d[2]]), comb: norm([d[0] * 0.4, -0.2, d[2] + 0.2]), fold: 1, pleat: 0, run: 1 }
}

/* ── Laying it all out ───────────────────────────────────────── */

/** Everything a hair or a corner of the skin needs, four numbers to a slot. */
export interface Surface {
  count: number
  /** Position and part. The fraction is how far a hat lifts a loose end. */
  at: Float32Array<ArrayBuffer>
  /** Normal and fold. */
  n: Float32Array<ArrayBuffer>
  /** The way the pile lies, and how long it is. */
  comb: Float32Array<ArrayBuffer>
  /** Four random numbers. */
  tone: Float32Array<ArrayBuffer>
  /** Where the lock it belongs to gathers. */
  lock: Float32Array<ArrayBuffer>
  pleat: Float32Array
  run: Float32Array
  /** An elder's normal. The whole part of the last number is its fold, of 63, and the fraction is half its swell. */
  old: Float32Array<ArrayBuffer>
}

const surface = (count: number): Surface => {
  const four = () => new Float32Array(count * 4)
  return { count, at: four(), n: four(), comb: four(), tone: four(), lock: new Float32Array(count * 3), pleat: new Float32Array(count), run: new Float32Array(count), old: four() }
}
function put(s: Surface, i: number, spot: Spot, part: number, long: number) {
  s.at.set([...spot.at, part], i * 4)
  s.n.set([...spot.n, spot.fold], i * 4)
  s.comb.set([...spot.comb, long], i * 4)
  s.pleat[i] = spot.pleat
  s.run[i] = spot.run
  if (spot.old) s.old.set([...spot.old.n, Math.round(spot.old.fold * 63) + spot.old.swell / 2], i * 4)
}

/** Points spread evenly over a sphere. `part` of it when `low` is above −1. */
const seat = (i: number, of: number, twist: number): Vec3 => {
  const y = 1 - (2 * (i + 0.5)) / of
  const a = i * 2.399963 + twist
  const q = Math.sqrt(1 - y * y)
  return [q * Math.cos(a), y, q * Math.sin(a)]
}
/** The face gets more than its share, because its pile is short. */
const faceward = (d: Vec3): Vec3 => norm([d[0], d[1] * 0.92 + 0.02, d[2] + 0.5])

/** Each group's share of the hairs, and its pile's length. */
const SHARES: readonly (readonly [part: number, share: number, long: number])[] = [
  [PART.body, 0.656, 1], [PART.knot, 0.096, 0.5], [PART.rope, 0.138, 0.5], [PART.armL, 0.035, 0.72], [PART.armR, 0.035, 0.72],
  [PART.footL, 0.02, 0.5], [PART.footR, 0.02, 0.5],
]
const spotOn = (part: number, d: Vec3) => (part === PART.body ? bodySpot(d) : part === PART.armL || part === PART.armR ? armSpot(d) : footSpot(d))

/** Hairs are laid out evenly and then shuffled, so drawing fewer of them thins the coat evenly. */
export function layHairs(count: number): Surface {
  const s = surface(count)
  const r = random(9)
  const order = Uint32Array.from({ length: count }, (_, i) => i)
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  let k = 0
  SHARES.forEach(([part, share, long], group) => {
    const n = group === SHARES.length - 1 ? count - k : Math.round(count * share)
    const rolls = part === PART.knot ? KNOT : part === PART.rope ? ROPE : null
    if (rolls) {
      for (let i = 0; i < n; i++, k++) {
        const roll = rolls[rolls === ROPE ? ropeTurn(i) : i % rolls.length]
        const cells = roll.core ? 40 : 11
        const o = order[k]
        const [u, v] = [r(), 0.02 + r() * 0.96]
        const spot = rollSpot(roll, u, v)
        put(s, o, spot, part + (roll.lift ?? 0), long)
        s.tone.set([r(), r(), r(), r()], o * 4)
        s.lock.set(rollSpot(roll, Math.round(u * 9) / 9, Math.min(0.98, (Math.floor(v * cells) + 0.9) / cells)).at, o * 3)
      }
      return
    }
    const locks = Math.round(n / 22)
    const centers = Array.from({ length: locks }, (_, i) => norm(seat(i, locks, 0).map((v) => v + (r() - 0.5) * 0.05)))
    const homes = centers.map((d) => spotOn(part, d).at)
    const reach = Math.ceil(Math.sqrt(locks) * 2.2)
    for (let i = 0; i < n; i++, k++) {
      const o = order[k]
      const even = seat(i, n, r() * 0.5)
      const d = part === PART.body && i % 3 === 0 ? faceward(even) : even
      put(s, o, spotOn(part, d), part, long)
      s.tone.set([r(), r(), r(), r()], o * 4)
      const near = clamp(((1 - d[1]) / 2) * locks, 0, locks - 1)
      let best = 0
      let least = 9
      for (let j = Math.max(0, Math.floor(near - reach)); j < Math.min(locks, near + reach); j++) {
        const far = (centers[j][0] - d[0]) ** 2 + (centers[j][1] - d[1]) ** 2 + (centers[j][2] - d[2]) ** 2
        if (far < least) {
          least = far
          best = j
        }
      }
      s.lock.set(homes[best], o * 3)
    }
  })
  return s
}

/** The skin under the hair, as triangles. */
export function laySkin(): Surface & { index: Uint16Array<ArrayBuffer> } {
  const spots: [Spot, number][] = []
  const index: number[] = []
  const sheet = (part: number, around: number, down: number, at: (u: number, v: number) => Spot) => {
    const start = spots.length
    for (let j = 0; j <= down; j++) for (let i = 0; i <= around; i++) spots.push([at(i / around, j / down), part])
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < around; i++) {
        const a = start + j * (around + 1) + i
        const b = a + around + 1
        index.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
  const ball = (u: number, v: number): Vec3 => {
    const q = Math.sin(clamp(v, 0.002, 0.998) * Math.PI)
    return [q * Math.sin(u * TAU), Math.cos(v * Math.PI), q * Math.cos(u * TAU)]
  }
  sheet(PART.body, 168, 72, (u, v) => bodySpot(norm(ball(u, v))))
  for (const part of [PART.armL, PART.armR, PART.footL, PART.footR]) sheet(part, 20, 16, (u, v) => spotOn(part, norm(ball(u, v))))
  for (const roll of KNOT) sheet(PART.knot, 12, roll === KNOT[KNOT.length - 1] ? 44 : 18, (u, v) => rollSpot(roll, u, v))
  for (const roll of ROPE) sheet(PART.rope + (roll.lift ?? 0), 14, roll.rows ?? 18, (u, v) => rollSpot(roll, u, v))
  const s = surface(spots.length)
  spots.forEach(([spot, part], i) => put(s, i, spot, part, 0))
  return { ...s, index: new Uint16Array(index) }
}

/** The front of the body as a flat sheet for the face to be painted on, as position and normal. */
export const FACE_SPAN = 0.52
export function layFace(cells: number): Float32Array<ArrayBuffer> {
  const v: number[] = []
  const corner = (i: number, j: number) => {
    const [x, y] = [(i / cells) * 2 - 1, (j / cells) * 2 - 1]
    const { at, n } = bodySpot(norm([x * FACE_SPAN, y * FACE_SPAN, 1]))
    v.push(...at, x, ...n, y)
  }
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) corner(i + a, j + b)
  }
  return new Float32Array(v)
}
/** The direction whose surface has this `x` and `y` at the front. */
export function facing(x: number, y: number): Vec3 {
  let d = norm([x, y, Math.sqrt(Math.max(0.01, 1 - x * x - y * y))])
  for (let i = 0; i < 6; i++) {
    const at = form(d)
    d = norm([d[0] + x - at[0], d[1] + y - at[1], d[2]])
  }
  return d
}
