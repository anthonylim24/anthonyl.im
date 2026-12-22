import { ACTS, FACES, type ActName, type Mood, type Pose } from './acts'
import { Coat, type Morsel } from './coat'
import { all, apply, clamp, dot, lerp, move, norm, size, Spring, TAU, turn, type Mat4, type Vec3 } from './math'

/** The ages one creature grows through, as the app names them. */
export const AGES = ['pip', 'cub', 'scamp', 'grown', 'elder'] as const
export type Age = (typeof AGES)[number]

interface Build {
  size: number
  ears: number
  eyes: number
  limbs: number
  tail: number
  /** How long the coat hangs. */
  shag: number
}
const BUILDS: readonly Build[] = [
  { size: 0.58, ears: 0.62, eyes: 1.1, limbs: 0.78, tail: 0.5, shag: 0.86 },
  { size: 0.72, ears: 0.8, eyes: 1.06, limbs: 0.88, tail: 0.7, shag: 0.94 },
  { size: 0.86, ears: 1.12, eyes: 1.02, limbs: 1, tail: 0.9, shag: 1 },
  { size: 1, ears: 1, eyes: 1, limbs: 1, tail: 1, shag: 1 },
  { size: 1.07, ears: 1.04, eyes: 0.97, limbs: 1.06, tail: 1.16, shag: 1.2 },
]

const spring = (v: number, k: number, c: number) => new Spring(v, k, c)
const springs = () => ({
  hop: spring(0, 240, 14), sx: spring(1, 190, 10), sy: spring(1, 190, 10), yaw: spring(0, 60, 11), pitch: spring(0, 70, 12),
  roll: spring(0, 60, 9), age: spring(3, 34, 7), gx: spring(0, 110, 16), gy: spring(0, 110, 16), open: spring(0, 260, 18),
  smile: spring(1, 90, 13), close: spring(0, 200, 22), arc: spring(1, 90, 14), tilt: spring(0, 90, 14), low: spring(0, 90, 14),
  brow: spring(0, 90, 13), browY: spring(0, 120, 13), pupil: spring(1, 120, 14), wet: spring(0, 40, 13), blush: spring(0, 40, 13),
  heart: spring(0, 160, 14), al: spring(0, 110, 11), ar: spring(0, 110, 11), ol: spring(0, 110, 12), or: spring(0, 110, 12),
  el: spring(0, 120, 9), er: spring(0, 120, 9), wag: spring(0, 60, 12), belly: spring(0, 50, 9), cheek: spring(0, 170, 12),
  decay: spring(0, 14, 8), fluff: spring(1, 90, 8), wilt: spring(0, 14, 8), tongue: spring(0, 170, 16), foot: spring(0, 120, 12),
  mw: spring(1, 130, 14), skew: spring(0, 110, 14), teeth: spring(1, 160, 20), lick: spring(0, 90, 13),
})
export type NibSprings = ReturnType<typeof springs>

/** Pose keys a spring follows under its own name, resting at zero. */
const FOLLOWED = [
  'smile', 'open', 'arc', 'tilt', 'low', 'brow', 'browY', 'pupil', 'wet', 'blush', 'heart', 'al', 'ar', 'ol', 'or', 'el', 'er', 'wag',
  'roll', 'tongue', 'foot', 'cheek', 'skew', 'lick',
] as const

export interface Brush {
  p: Vec3
  v: Vec3
  w: number
}

/** Where a touch lands: the point in the scene and the direction on the body. */
export interface Touch {
  at: Vec3
  d: Vec3
}

/** A part's index in the shader's matrices. */
export const PART = { body: 0, earL: 1, earR: 2, armL: 3, armR: 4, footL: 5, footR: 6, tail: 7, eyeL: 8, nose: 9, crown: 10, eyeR: 11 } as const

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
  /** A food's color running from the mouth to where it settles. */
  flow: { t: number; x: number; a: number; color: Vec3; d: Vec3 } | null = null
  /** The part matrices and radii, in `PART` order. */
  M: Mat4[] = []
  R: Vec3[] = []
  shag = 1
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
    this.p.wilt.to = decay
    this.p.belly.to = clamp(fullness, 0, 1.5) * 0.2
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
    p.teeth.to = o.teeth ?? 1
    p.fluff.to = o.fluff ?? 1
    p.close.to = o.lid ?? 0
    p.hop.to = o.hop ?? 0
    p.sy.to = o.sy ?? 1
    p.sx.to = o.sy ? 2 - o.sy : 1
    p.yaw.to = clamp(this.lookX * 0.4 - 0.16 + (o.yaw ?? 0), -1.1, 1.1)
    p.pitch.to = clamp(this.lookY * 0.2 + (o.pitch ?? 0), -0.4, 0.5)
    p.gx.to = o.gx ?? this.lookX * 0.46
    p.gy.to = o.gy ?? -this.lookY * 0.34
    for (const s of Object.values(p)) {
      if (this.calm) s.settle()
      else s.step(dt)
    }

    if (this.flow) {
      this.flow.t += dt
      this.flow.x = Math.min(1.5, this.flow.t * 1.9)
      this.flow.a = clamp(1 - (this.flow.t - 0.75) / 0.6)
      if (!this.flow.a) this.flow = null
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
    const breath = calm ? 0 : Math.sin(t * (asleep ? 1.2 : 2.1)) * (asleep ? 0.028 : 0.014)
    const decay = p.decay.v
    const age = clamp(p.age.v, 0, BUILDS.length - 1)
    const low = BUILDS[Math.min(BUILDS.length - 2, Math.floor(age))]
    const high = BUILDS[Math.min(BUILDS.length - 1, Math.floor(age) + 1)]
    const part = age - Math.min(BUILDS.length - 2, Math.floor(age))
    const build = (k: keyof Build) => lerp(low[k], high[k], part)
    const s = build('size')
    const limbs = build('limbs')
    const eyes = build('eyes')
    this.shag = build('shag')
    const sy = p.sy.v + breath - decay * 0.07
    const sx = p.sx.v - breath * 0.5

    const root = all(turn(0.09, 0, 0), move(0, 0.07 + p.hop.v - (1 - s) * 0.95, 0), size(s))
    const feet = all(root, turn(0, (p.yaw.v + this.spin) * (this.spin ? 1 : 0.55), 0))
    const body = all(root, move(0, (sy - 1) * 0.9, 0), turn(p.pitch.v + decay * 0.1, p.yaw.v + this.spin, p.roll.v), size(sx, sy, sx))
    const { M, R } = this
    M[PART.body] = body
    R[PART.body] = [1, 1, 1]

    const arms = 1 + this.strength * 0.75
    const ears = build('ears')
    for (const right of [0, 1]) {
      const g = right ? 1 : -1
      const ear = (right ? p.er.v : p.el.v) + decay
      const arm = right ? p.ar.v : p.al.v
      const out = right ? p.or.v : p.ol.v
      M[PART.earL + right] = all(body, move(g * 0.56, 0.7, 0.02), turn(0.05 + ear * 0.3, g * 0.22, -g * (0.46 + ear * 1.05)), move(0, 0.29 * ears, 0))
      R[PART.earL + right] = [0.29 * Math.sqrt(ears), 0.385 * ears, 0.12]
      M[PART.armL + right] = all(body, move(g * 0.71, -0.24, 0.3), turn(-0.22 - arm * 1.55, 0, g * (0.62 + out * 1.3)), move(0, -0.33 * limbs, 0))
      R[PART.armL + right] = [0.165 * arms, 0.37 * limbs, 0.165 * arms]
      M[PART.footL + right] = all(
        feet,
        move(g * 0.42, -0.965 - p.hop.v * 0.12, 0.66 + (right ? -1 : 1) * p.foot.v * 0.12),
        turn(-p.hop.v * 0.5 + Math.max(0, g * p.foot.v) * 0.5, g * 0.28, 0),
      )
      R[PART.footL + right] = [0.25 * limbs, 0.17 * limbs, 0.36 * limbs]
    }

    const wag = calm ? 0 : Math.sin(t * 9) * p.wag.v * 0.3 + Math.sin(t * 1.3) * 0.08
    const tail = build('tail')
    M[PART.tail] = all(body, move(0.52, -0.8, -0.5), turn(0, 0.25, -0.98 - decay * 0.55 + wag), move(0, 0.52 * tail, 0))
    R[PART.tail] = [0.21 * Math.sqrt(tail), 0.6 * tail, 0.21 * Math.sqrt(tail)]

    const shut = this.shut
    for (const right of [0, 1]) {
      const g = right ? 1 : -1
      const at = right ? PART.eyeR : PART.eyeL
      M[at] = all(body, move(g * 0.325, 0.222, 0.775 - shut * 0.012), turn(-0.12, g * 0.24, 0))
      R[at] = [(0.19 + shut * 0.012) * eyes, (0.2 - shut * 0.018) * eyes, 0.155 - shut * 0.055]
    }
    M[PART.nose] = all(body, move(0, 0.045, 1.115))
    R[PART.nose] = [0.088, 0.062, 0.06]
    M[PART.crown] = all(body, move(0, 0.94, -0.02))
    R[PART.crown] = [1, 1, 1]
  }

  /** How closed the eyes are, blinks included. */
  get shut() {
    return clamp(Math.max(this.p.close.v, Math.sin(this.blink * Math.PI)))
  }

  /** What lies under a point given in body radii from the center, or null. */
  touch(x: number, y: number): Touch | null {
    const m = this.M[PART.body]
    const eye: Vec3 = [0, 0, 7]
    const ray = norm([x, y, -7])
    const c = apply(m, 0, 0, 0)
    const k = Math.hypot(m[4], m[5], m[6]) * 1.09
    const q = eye.map((v, i) => v - c[i])
    const b = dot(q, ray)
    const h = b * b - dot(q, q) + k * k
    if (h <= 0) return null
    const s = -b - Math.sqrt(h)
    const at = eye.map((v, i) => v + ray[i] * s) as Vec3
    const l = at.map((v, i) => v - c[i])
    return { at, d: norm([0, 1, 2].map((i) => l[0] * m[i * 4] + l[1] * m[i * 4 + 1] + l[2] * m[i * 4 + 2])) }
  }

  mouth(): Vec3 {
    return apply(this.M[PART.body], 0, -0.2, 1.05)
  }
  nose(): Vec3 {
    return apply(this.M[PART.nose], 0, 0, 0)
  }
}
