import { ACTS, FACES, type ActName, type Mood, type Pose } from './acts'
import { COIL, DEPTH, facing, form, OLD_PLEATS, PART, PLEATS, TIE, TIPS } from './body'
import { Coat, type Morsel } from './coat'
import { all, apply, clamp, dot, lerp, move, norm, size, smooth, Spring, TAU, turn, type Mat4, type Vec3 } from './math'

export { PART }

/** The ages one creature grows through, as the app names them. */
export const AGES = ['pip', 'cub', 'scamp', 'grown', 'elder'] as const
export type Age = (typeof AGES)[number]

interface Build {
  size: number
  /** How tall its upper half stands. */
  tall: number
  eyes: number
  limbs: number
  /** The topknot, and how much of it has become an elder's rope. */
  knot: number
  rope: number
  /** How long the topknot's pile is. It goes through a tufty phase. */
  tuft: number
  shag: number
}
const BUILDS: readonly Build[] = [
  { size: 0.46, tall: 0.94, eyes: 1.16, limbs: 0.8, knot: 0.78, rope: 0, tuft: 1.1, shag: 1.12 },
  { size: 0.62, tall: 1.17, eyes: 1.1, limbs: 0.9, knot: 0.9, rope: 0, tuft: 1.15, shag: 1.05 },
  { size: 0.8, tall: 1.2, eyes: 1.04, limbs: 0.96, knot: 1, rope: 0, tuft: 2.3, shag: 1 },
  { size: 1, tall: 1.12, eyes: 1, limbs: 1, knot: 1.16, rope: 0, tuft: 1, shag: 1 },
  { size: 1.1, tall: 1.09, eyes: 0.98, limbs: 1.05, knot: 1.22, rope: 1, tuft: 1.15, shag: 1.12 },
]

const spring = (v: number, k: number, c: number) => new Spring(v, k, c)
const springs = () => ({
  hop: spring(0, 240, 14), sx: spring(1, 190, 10), sy: spring(1, 190, 10), yaw: spring(0, 60, 11), pitch: spring(0, 70, 12),
  roll: spring(0, 60, 9), age: spring(3, 34, 7), gx: spring(0, 110, 16), gy: spring(0, 110, 16), open: spring(0, 260, 20),
  smile: spring(1, 90, 13), close: spring(0, 200, 22), arc: spring(1, 90, 14), wince: spring(0, 160, 18), tilt: spring(0, 90, 14),
  pupil: spring(1, 120, 14), wet: spring(0, 40, 13), blush: spring(0, 40, 13), heart: spring(0, 160, 14), al: spring(0, 110, 13),
  ar: spring(0, 110, 13), ol: spring(0, 110, 11), or: spring(0, 110, 11), perk: spring(0, 120, 7), tip: spring(0, 90, 6), belly: spring(0, 50, 9),
  cheek: spring(0, 170, 13), decay: spring(0, 14, 8), fluff: spring(1, 90, 8), tongue: spring(0, 170, 20), foot: spring(0, 120, 12),
  mw: spring(1, 130, 14), skew: spring(0, 110, 14), melt: spring(0, 26, 8), lean: spring(0, 90, 7), nod: spring(0, 90, 7),
})
export type NibSprings = ReturnType<typeof springs>

/** Pose keys a spring follows under its own name, resting at zero. */
const FOLLOWED = [
  'smile', 'open', 'arc', 'wince', 'tilt', 'wet', 'blush', 'heart', 'al', 'ar', 'ol', 'or', 'perk', 'tip', 'roll', 'tongue', 'foot', 'cheek', 'skew', 'melt',
] as const

export interface Brush {
  p: Vec3
  v: Vec3
  w: number
}

/** Where a hat holds a loose end of the rope: up inside its crown. */
export function gather([x, y, z]: Vec3, lift: number): Vec3 {
  const r = Math.hypot(x, z)
  const w = smooth(0.02, 0.26, r)
  const k = 1 - (0.13 * w) / Math.max(r, 0.01)
  return [x * k, y + lift * w, z * k]
}

/** Where a touch lands: the point in the scene and the direction on the body. */
export interface Touch {
  at: Vec3
  d: Vec3
  /** Whether it is the topknot, clear of the body. */
  knot: boolean
}

export const EYE_AT: Vec3 = [0.3, 0.167, 0]
export const MOUTH_AT: Vec3 = [0, 0.112, 0]
const EYE_DIR = facing(EYE_AT[0], EYE_AT[1])
const EYE_SEAT = form(EYE_DIR)
const MOUTH_SEAT = form(facing(0, MOUTH_AT[1]))

/** Everything about how the creature stands and feels. Drawing it is the Painter's job. */
export class Nib {
  t = 0
  readonly coat = new Coat()
  readonly p = springs()
  mood: Mood = 'well'
  /** 0 to 1: how strong the arms look. */
  strength = 0
  plants = 0
  lookX = 0
  lookY = 0
  /** Set each frame by whoever is directing: beats the mood and the act. */
  over: Pose | null = null
  act: { name: ActName; len: number; t: number } | null = null
  chewSide = 1
  blink = 0
  spin = 0
  spinSpeed = 0
  brush: Brush[] = []
  /** The part matrices and radii, in `PART` order. */
  M: Mat4[] = []
  R: Vec3[] = []
  shag = 1
  /** How tall its upper half stands against the baked body. */
  tall = 1
  tuft = 1
  /** A hat holds the foot of its topknot upright. */
  hatted = false
  /** A scarf presses its fur down. */
  wrapped = false
  /** How far its pleats have become an elder's. */
  old = 0
  /** Holds still: every spring is where it is going, and nothing breathes. */
  calm: boolean
  private untilBlink = 2

  constructor(calm = false) {
    this.calm = calm
    this.pose()
  }

  wear(food: readonly Morsel[], growing: boolean) {
    this.coat.wear(food, growing && !this.calm)
  }

  /** 1 is thriving and 0 is as unwell as it gets. */
  feel(health: number, fullness = 0) {
    const decay = clamp((0.8 - health) / 0.62)
    this.p.decay.to = decay
    this.p.belly.to = clamp(fullness, 0, 1.5) * 0.12
  }

  do(name: ActName, len: number) {
    this.act = { name, len, t: 0 }
  }

  kick(hop = 4, squash = 3) {
    if (this.calm) return
    this.p.hop.speed += hop
    this.p.sy.speed -= squash
    this.p.sx.speed += squash * 0.8
  }

  stroke(p: Vec3, v: Vec3) {
    this.brush.unshift({ p, v, w: 1 })
    this.brush.length = Math.min(8, this.brush.length)
  }

  step(dt: number) {
    this.t += dt
    const { p } = this
    const o: Pose = { ...FACES[this.mood] }
    if (this.act) {
      this.act.t += dt
      if (this.act.t >= this.act.len) this.act = null
      else ACTS[this.act.name](o, this.act.t, this.act.t / this.act.len, this)
    }
    if (this.over) Object.assign(o, this.over)

    this.untilBlink -= dt
    if (this.untilBlink < 0) {
      this.blink = this.calm ? 0 : 1
      this.untilBlink = 1.6 + Math.random() * 3.4
    }
    this.blink = Math.max(0, this.blink - dt * 6)

    for (const k of FOLLOWED) p[k].to = o[k] ?? 0
    p.mw.to = o.mw ?? 1
    p.fluff.to = o.fluff ?? 1
    p.close.to = o.lid ?? 0
    p.hop.to = o.hop ?? 0
    p.sy.to = o.sy ?? 1
    p.sx.to = o.sy ? 2 - o.sy : 1
    p.yaw.to = clamp(this.lookX * 0.4 - 0.1 + (o.yaw ?? 0), -1.1, 1.1)
    p.pitch.to = clamp(this.lookY * 0.1 + (o.pitch ?? 0), -0.24, 0.3)
    p.gx.to = o.gx ?? this.lookX * 0.7
    p.gy.to = o.gy ?? -this.lookY * 0.6
    /* It is stuffed, so its top arrives after the rest of it. */
    p.lean.speed += clamp(-p.roll.speed * 0.5 - p.yaw.speed * 0.12, -4, 4) * dt * 14
    p.nod.speed += clamp(-p.pitch.speed * 0.6, -4, 4) * dt * 14
    p.tip.speed += clamp(-p.yaw.speed * 0.6 - p.roll.speed * 1.1 - this.spinSpeed * 0.3, -9, 9) * dt * 16
    p.perk.speed += clamp(-p.hop.speed * 0.9 + p.sy.speed * 0.5, -9, 9) * dt * 12
    for (const s of Object.values(p)) {
      if (this.calm) s.settle()
      else s.step(dt)
    }

    this.whirl(dt)
    const fade = Math.exp(-dt * 3.2)
    for (const b of this.brush) b.w *= fade
    this.brush = this.brush.filter((b) => b.w > 0.02)
    this.pose()
  }

  /** A swipe spins it; it always comes to rest facing front. */
  private whirl(dt: number) {
    if (!this.spinSpeed) return
    this.spin += this.spinSpeed * dt
    const front = Math.round(this.spin / TAU) * TAU
    if (Math.abs(this.spinSpeed) < 5 && Math.abs(this.spin - front) < 0.25) {
      this.p.yaw.v += this.spin - front
      this.spin = 0
      this.spinSpeed = 0
    } else {
      this.spinSpeed = Math.sign(this.spinSpeed) * Math.max(4.5, Math.abs(this.spinSpeed) - dt * 9)
    }
  }

  /** Settles straight into a pose, for still pictures and the first frame. */
  still(mood = this.mood) {
    this.mood = mood
    this.step(0.0001)
    for (const s of Object.values(this.p)) s.settle()
    this.blink = 0
    this.pose()
  }

  pose() {
    const { p, t, calm } = this
    const asleep = this.mood === 'sleep'
    const breath = calm ? 0 : Math.sin(t * (asleep ? 1.2 : 2.1)) * (asleep ? 0.03 : 0.012)
    const decay = p.decay.v
    const age = clamp(p.age.v, 0, BUILDS.length - 1)
    const from = Math.min(BUILDS.length - 2, Math.floor(age))
    const build = (k: keyof Build) => lerp(BUILDS[from][k], BUILDS[from + 1][k], age - from)
    const s = build('size')
    const limbs = build('limbs')
    this.shag = build('shag')
    this.tall = build('tall')
    this.tuft = build('tuft')
    const sy = p.sy.v + breath - decay * 0.05
    const sx = p.sx.v - breath * 0.5 + decay * 0.02

    const root = all(turn(0.05, 0, 0), move(0, 0.14 + p.hop.v - (1 - s) * 0.97, 0), size(s))
    const facingYaw = p.yaw.v + this.spin
    const away = smooth(0, 1, -Math.cos(facingYaw))
    const feet = all(root, turn(0, facingYaw * (this.spin ? 1 : 0.6), 0))
    /* It leans from the feet, all in one piece. */
    const body = all(root, move(0, -1, 0), turn(p.pitch.v + decay * 0.05, facingYaw, p.roll.v), size(sx, sy, sx), move(0, 1, 0))
    const { M, R } = this
    M[PART.body] = body
    R[PART.body] = [1, 1, DEPTH]
    const melt = this.melt
    M[PART.cast] = all(body, move(0, (this.tall - 1) / 2 - melt * 0.4, 0))
    R[PART.cast] = [1 + melt * 0.3, (this.tall + 1) / 2 - melt * 0.4, DEPTH + melt * 0.24]

    const arms = 1 + this.strength * 0.4
    const lift = Math.abs(p.foot.v) * 0.14
    for (const right of [0, 1]) {
      const g = right ? 1 : -1
      /* An arm this short can't cross the belly, so it slides round to the front. */
      const reach = clamp(right ? p.ar.v : p.al.v, -0.3, 1.2)
      const out = right ? p.or.v : p.ol.v
      /* The far one comes forward as it turns, and both go back when its back is to you, or the body would hide them. */
      const around = 1.3 - 0.7 * reach - 0.75 * clamp(g * Math.sin(facingYaw), 0, 0.6) * Math.max(0, Math.cos(facingYaw)) + 0.42 * away
      /* Under a scarf it hangs a little lower, so the cloth lies over its shoulder. */
      const high = (this.wrapped ? -0.2 : -0.13) - 0.1 * Math.max(0, reach) + 0.1 * smooth(0.6, 1.8, out) - 0.55 * melt
      const q = Math.sqrt(1 - high * high)
      const at = this.seat(form([Math.sin(around) * q * g, high, Math.cos(around) * q]))
      const set = 0.9 + (this.wrapped ? 0.17 * Math.max(0, reach) : 0)
      M[PART.armL + right] = all(
        body, move(at[0] * set, at[1] + 0.03, at[2] * set), turn(0, g * around, 0), turn(-0.3 - Math.max(-0.1, out) * 1.3 - melt * 0.75, 0, 0),
        turn(0, 0, -g * (reach * 0.78 + 0.04)), move(0, -0.2 * limbs, 0),
      )
      R[PART.armL + right] = [0.178 * limbs * arms, 0.275 * limbs, 0.17 * limbs * arms]
      const up = Math.max(0, g * p.foot.v)
      const step = all(
        move(g * (0.41 + up * 0.05), -1.03 - p.hop.v * 0.1 + up * lift * 0.5, 0.3 - away * 0.36 - melt * 0.4 + decay * 0.2 + up * 0.12),
        turn(-p.hop.v * 0.35, g * 0.2, g * up * 0.2 + (this.spin || up ? 0 : p.roll.v * 0.4)),
      )
      /* A planted foot stays on the ground, and a lifted one goes with the body. */
      const [down, off] = [all(feet, step), all(body, step)]
      const free = smooth(0, 0.5, up)
      M[PART.footL + right] = down.map((v, i) => lerp(v, off[i], free)) as Mat4
      R[PART.footL + right] = [0.235 * limbs, 0.15 * limbs, 0.29 * limbs]
    }

    const tied = this.seat(TIE)
    const knot = build('knot')
    const rope = build('rope')
    this.old = rope
    M[PART.tie] = all(body, move(...tied), turn(p.nod.v * 0.2, 0, -p.lean.v * 0.2), size(knot))
    R[PART.tie] = [1, 1, 1]
    M[PART.knot] = all(M[PART.tie], size(Math.max(0.001, 1 - rope)))
    R[PART.knot] = [0.24, 0.3, 0.24]
    M[PART.rope] = all(M[PART.tie], size(Math.max(0.001, rope)))
    R[PART.rope] = [0.34, 0.5, 0.3]

    const shut = this.shut
    const look = [clamp(p.gx.v, -1.4, 1.4), clamp(p.gy.v, -1.4, 1.4)]
    const eyes = build('eyes') * lerp(1, p.pupil.v, 0.7)
    for (const right of [0, 1]) {
      const g = right ? 1 : -1
      const at = this.seat([EYE_SEAT[0] * g + look[0] * 0.016, EYE_SEAT[1] + look[1] * 0.014, EYE_SEAT[2]])
      const i = right ? PART.eyeR : PART.eyeL
      M[i] = all(body, move(at[0], at[1], at[2] + 0.004), turn(-0.05, g * 0.33, 0))
      R[i] = [0.06 * eyes * (1 + shut * 0.25 + p.heart.v * 0.42), 0.09 * eyes * Math.max(0.02, 1 - shut * 1.05), 0.052 * eyes]
    }
  }

  /** Where the eyes have wandered to and how big they are, so the fur parts exactly around them. */
  get eyes(): readonly [number, number, number, number] {
    const { p, R } = this
    return [clamp(p.gx.v, -1.4, 1.4) * 0.016, clamp(p.gy.v, -1.4, 1.4) * 0.014, R[PART.eyeL][0], Math.max(0.012, R[PART.eyeL][1])]
  }

  /** How many pleats it has, or is growing. */
  get pleats() {
    return this.p.age.to > BUILDS.length - 1.5 ? OLD_PLEATS : PLEATS
  }

  get melt() {
    return clamp(this.p.melt.v, 0, 1.1)
  }

  /** Where a point of the body's surface goes when its cheeks fill, it melts or it leans. The shader's `live` does the same. */
  seat([x, y, z]: Vec3): Vec3 {
    const { melt, p } = this
    const g = Math.sign(x)
    const near = (x * g - 0.57) ** 2 + (y - 0.045) ** 2 + (z - 0.68) ** 2
    const full = Math.exp(-near * 13) * smooth(0.18, 0.42, x * g) * p.cheek.v * (0.95 + 0.05 * g * this.chewSide)
    x += g * 0.15 * full
    y += 0.02 * full
    z += 0.22 * full
    y *= y > 0 ? this.tall : 1
    const h = clamp((y + 1) / 2, 0, 1.3)
    const spread = 1 + melt * (0.5 * (1 - Math.min(1, h)) ** 1.4)
    return [x * spread + p.lean.v * h * h * 0.3, -1 + (y + 1) * (1 - 0.4 * melt), z * spread + p.nod.v * h * h * 0.3]
  }

  /** How closed the eyes are, blinks included. */
  get shut() {
    return clamp(Math.max(this.p.close.v, Math.sin(this.blink * Math.PI)))
  }

  /** What lies under a point given in body radii from the center, or null. The topknot stands clear of the body, so it counts too. */
  touch(x: number, y: number): Touch | null {
    const m = this.M[PART.cast]
    const c = apply(m, 0, 0, 0)
    const wide = Math.hypot(m[4], m[5], m[6])
    const eye: Vec3 = [0, 0, 7]
    const ray = norm([x, y, -7])
    const meet = (middle: Vec3, k: number): Vec3 | null => {
      const q = eye.map((v, i) => v - middle[i])
      const b = dot(q, ray)
      const h = b * b - dot(q, q) + k * k
      return h > 0 ? (eye.map((v, i) => v + ray[i] * (-b - Math.sqrt(h))) as Vec3) : null
    }
    const tuft = (part: number, middle: Vec3, k: number) => {
      const M = this.M[part]
      return meet(apply(M, ...middle), Math.hypot(M[4], M[5], M[6]) * k)
    }
    /* The coat hangs lower than the body it grows on, to between the feet, and the feet lower still. */
    const low = apply(this.M[PART.body], 0, -0.45, 0)
    const foot = (part: number) => meet(apply(this.M[part], 0, 0, 0), this.R[part][0] * wide * 0.8)
    const body = meet(c, wide * (1.05 + (this.tall - 1) / 2)) ?? meet(low, wide * 0.76) ?? foot(PART.footL) ?? foot(PART.footR)
    /* How far up from where the topknot is tied. The pleats below that are the body's. */
    const tie = this.M[PART.tie]
    const above = (at: Vec3) => ((at[0] - tie[12]) * tie[4] + (at[1] - tie[13]) * tie[5] + (at[2] - tie[14]) * tie[6]) / (tie[4] ** 2 + tie[5] ** 2 + tie[6] ** 2)
    /* An elder's rope rests on its pleats and its ends lie out over them, and all of it down to its fur is the topknot. */
    const rope = [
      ...COIL.map((at) => tuft(PART.rope, at, 0.18)),
      ...TIPS.map(({ at, lift }) => tuft(PART.rope, this.hatted ? gather(at, lift) : at, 0.135)),
    ].find((at) => at && (!body || (at[2] > -0.2 && above(at) > -0.16))) ?? null
    const at = rope ?? body ?? tuft(PART.tie, [0, 0.14, 0], 0.3)
    if (!at) return null
    const l = at.map((v, i) => v - c[i])
    return { at, knot: at !== body, d: norm([0, 1, 2].map((i) => l[0] * m[i * 4] + l[1] * m[i * 4 + 1] + l[2] * m[i * 4 + 2])) }
  }

  mouth(): Vec3 {
    const [x, y, z] = this.seat(MOUTH_SEAT)
    return apply(this.M[PART.body], x, y - 0.06, z + 0.05)
  }
  /** The middle of the topknot. */
  topknot(): Vec3 {
    return apply(this.M[PART.tie], 0, 0.14, 0)
  }
}
