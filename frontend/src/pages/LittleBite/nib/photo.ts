import type { Pose } from './acts'
import type { Minis, PrintDraw } from './mini'
import { all, apply, back, clamp, lerp, move, size, smooth, turn, type Mat4, type Vec3 } from './math'
import { GROUND, Piece, type Eater } from './piece'

/** One food found in a photo. */
export interface Found {
  /** Which food it is: a photo can hold two of one. */
  id: string
  /** Its place in the photo, 0 to 1. */
  box: readonly [left: number, top: number, right: number, bottom: number]
  image: CanvasImageSource
  piece: Piece
}

const DEPTH = -0.9
const TRAY_DEPTH = 2.18
const FLAT = -Math.PI / 2
/** How long the meal waits to be served before it helps itself, in seconds. */
const PATIENCE = 7

/** What the photo needs to know about the screen, in body radii. */
export interface Room {
  /** The photo's place standing behind the creature. */
  x: number
  y: number
  w: number
  /** Half the width there is for foods in the grass. */
  half: number
}

export type PhotoStep = 'look' | 'lift' | 'serve' | 'ready' | 'feed' | 'done'

/**
 * A scan as it happens in the meadow: the photo stands behind the creature, foods swell out of it, it lies down as their
 * tray, and they are eaten.
 */
export class Photo {
  step: PhotoStep = 'look'
  t = 0
  readonly found: readonly Found[]
  private readonly minis: Minis
  private readonly picture: WebGLTexture
  private readonly holes = document.createElement('canvas')
  private readonly hole: WebGLTexture
  private readonly aspect: number
  private readonly on: (step: PhotoStep) => void
  private show = 0
  private lay = 0
  private dim = 0
  private M: Mat4 = move(0, 0, DEPTH)
  private w = 1
  private h = 1
  private edge = 0.05
  private scale = 1
  private casts: [number, number, number, number][] = []
  private queue: Piece[] = []
  private now: Piece | null = null
  private gap = 0
  private wanted = false
  private tray = { w: 1, h: 1 }
  private from: { at: Vec3; w: number; h: number } | null = null
  private readonly states: { start: number; phase: 'wait' | 'swell' | 'ride' | 'rise' | 'free'; t: number; p0: Vec3; s0: number; s1: number }[]

  constructor(minis: Minis, image: HTMLImageElement, found: readonly Found[], on: (step: PhotoStep) => void) {
    this.minis = minis
    this.on = on
    this.found = found
    this.aspect = image.naturalWidth / image.naturalHeight
    this.picture = minis.texture(image)
    this.holes.width = this.holes.height = 512
    this.hole = minis.live(this.holes)
    this.states = found.map((_, i) => ({ start: 0.15 + i * 0.16, phase: 'wait', t: 0, p0: [0, 0, 0], s0: 1, s1: 1 }))
  }

  private go(step: PhotoStep) {
    this.step = step
    this.t = 0
    this.on(step)
  }

  /** Places for the foods in the grass, the biggest in the middle. */
  seat(room: Room) {
    const n = this.found.length
    const rows = n > 4 ? 2 : 1
    const area = (f: Found) => (f.box[2] - f.box[0]) * (f.box[3] - f.box[1])
    const biggest = Math.max(...this.found.map(area))
    const order = [...this.found].sort((a, b) => area(b) - area(a))
    const front = rows > 1 ? Math.floor(n / 2) : 0
    const deep = Math.min(1.72, (1.86 * room.half) / this.aspect)
    this.tray = { w: deep * this.aspect, h: deep }
    for (const row of [0, 1]) {
      const list = order.filter((_, i) => (i >= n - front ? 1 : 0) === row)
      const cell = Math.min((room.half * 2) / Math.max(1, list.length), rows > 1 ? 0.86 : 1.05)
      list.forEach((f, i) => {
        const slot = (i % 2 ? -(i + 1) / 2 : i / 2) + (list.length % 2 ? 0 : 0.5)
        const z = rows > 1 ? TRAY_DEPTH + (row ? 0.46 : -0.42) : TRAY_DEPTH + 0.05
        f.piece.home = [slot * cell, GROUND + 0.03, z + 0.05 * Math.abs(slot)]
        f.piece.size = Math.min(cell * 1.02, rows > 1 ? 0.66 : 0.82) * clamp((area(f) / biggest) ** 0.32, 0.54, 1)
      })
    }
  }

  /** Everything at once, for a still picture: foods in the grass, nothing eaten yet. */
  skip(room: Room) {
    this.seat(room)
    this.show = 1
    this.found.forEach((f, i) => {
      this.punch(f)
      this.states[i].phase = 'free'
      f.piece.puff = 1
      f.piece.scale = f.piece.size
      f.piece.begin('stand')
    })
    this.go('ready')
  }

  /** Eats the meal. Asked early, it hurries the show along and eats as soon as the food is down. */
  feed() {
    if (this.step === 'feed' || this.step === 'done') return
    if (this.step !== 'ready') {
      this.wanted = true
      return
    }
    this.queue = this.found.map((f) => f.piece)
    for (const p of this.queue) p.pace = 0.72
    this.go('feed')
  }

  private punch({ box, image }: Found) {
    const g = this.holes.getContext('2d')
    const W = this.holes.width
    g?.drawImage(image, box[0] * W, box[1] * W, (box[2] - box[0]) * W, (box[3] - box[1]) * W)
    this.minis.fill(this.hole, this.holes)
  }

  /** The sweep of the reading light down the photo, or -1. */
  private get sweep() {
    return this.step === 'look' ? this.t * 0.8 - 0.1 : -1
  }

  update(dt: number, now: number, room: Room, eater: Eater, o: Pose) {
    const { calm } = eater
    if (this.wanted && this.step !== 'feed') dt *= 1.8
    this.t += dt
    const leaving = this.step === 'feed' && !this.queue.length && !this.now && this.found.every((f) => f.piece.eaten)
    this.show = calm ? Number(!leaving) : clamp(this.show + dt * (leaving ? -2.6 : 2.6))
    this.dim += ((this.step === 'look' ? 0.4 : 0) - this.dim) * Math.min(1, dt * 4)
    this.seat(room)
    if (this.step === 'look' && this.t > (calm ? 0 : 1.5)) this.go('lift')
    this.place(room, calm)
    this.pieces(dt, now, eater, o)

    if (this.step === 'lift' && this.states.every((s) => s.phase === 'ride') && this.t > 0.6) this.go('serve')
    if (this.step === 'serve' && this.t > (calm ? 0 : 1.75) && this.states.every((s) => s.phase === 'free')) this.go('ready')
    if (this.step === 'ready' && (this.wanted || this.t > PATIENCE)) this.feed()
    if (this.step === 'feed') this.eatNext(dt)
    if (leaving && this.show === 0) this.go('done')
    this.watch(eater, o)
  }

  private eatNext(dt: number) {
    if (this.now?.eaten) {
      const done = this.now
      this.now = null
      this.gap = 0.12
      this.onAte?.(done)
    }
    this.gap -= dt
    if (!this.now && this.gap <= 0 && this.queue.length) {
      this.now = this.queue.shift() ?? null
      this.now?.serve()
    }
  }
  /** Called with each food as the last of it goes. */
  onAte: ((piece: Piece) => void) | null = null

  /** Stands the photo up behind, then takes it round the side and lays it in the grass, never across the face. */
  private place(room: Room, calm: boolean) {
    const e = back(this.show)
    const at: Vec3 = [room.x, room.y - (1 - e) * 0.8, DEPTH]
    const idle = calm ? 0 : 1
    const lying = this.step === 'serve' || this.step === 'ready' || this.step === 'feed' || this.step === 'done'
    let tilt = -0.04 + Math.sin(this.t * 0.9) * 0.012 * idle
    let yaw = Math.sin(this.t * 0.7) * 0.03 * idle
    let roll = (Math.sin(this.t * 0.55) * 0.008 + (1 - e) * 0.12) * idle
    let scale = lerp(0.8, 1, e)
    this.w = room.w
    this.h = room.w / this.aspect
    this.edge = Math.min(0.055, this.w * 0.02) + 0.02
    if (lying) {
      this.from ??= { at: [...at], w: this.w, h: this.h }
      const u = calm || this.step !== 'serve' ? 1 : clamp(this.t / 1.15)
      const g = smooth(0, 1, u)
      const q = 1 - g
      const side = Math.min(2.5, room.half + 0.6)
      const land: Vec3 = [0, GROUND, TRAY_DEPTH]
      const a = this.from.at
      const b: Vec3 = [lerp(a[0], side, 1.05), lerp(a[1], lerp(a[1], 0.4, 0.75), 1.05), lerp(a[2], 0.5, 1.05)]
      const c: Vec3 = [side * 0.95, -0.35, 2.3]
      for (const i of [0, 1, 2]) at[i] = q ** 3 * a[i] + 3 * q * q * g * b[i] + 3 * q * g * g * c[i] + g ** 3 * land[i]
      tilt = lerp(-0.04, FLAT, smooth(0.12, 0.85, u))
      yaw = Math.sin(g * Math.PI) * -0.45
      roll = Math.sin(g * Math.PI) * -0.3
      scale = lerp(1, this.tray.w / this.w, smooth(0.05, 0.9, u)) * (1 - Math.sin(g * Math.PI) * 0.5)
      this.lay = smooth(0.5, 1, u)
      if (this.step === 'feed') {
        scale *= 0.7 + 0.3 * this.show
        at[1] -= (1 - this.show) * 0.15
      }
    }
    this.scale = scale
    this.M = all(move(...at), turn(tilt, 0, 0), turn(0, 0, lying ? yaw * 0.6 + roll : roll), turn(0, lying ? 0 : yaw, 0), size(scale))
  }

  private pieces(dt: number, now: number, eater: Eater, o: Pose) {
    const { calm } = eater
    const casts: typeof this.casts = []
    this.found.forEach((f, i) => {
      const { piece } = f
      const s = this.states[i]
      s.t += dt
      const w = this.w - 2 * this.edge
      const h = this.h - 2 * this.edge
      const spot: Vec3 = [((f.box[0] + f.box[2]) / 2 - 0.5) * w, (0.5 - (f.box[1] + f.box[3]) / 2) * h, 0.05]
      if (s.phase !== 'free' && s.phase !== 'rise') {
        s.s0 = ((f.box[2] - f.box[0]) * w) / piece.art.w
        piece.at = apply(this.M, ...spot)
        piece.scale = s.s0 * this.scale
      }
      if (s.phase === 'wait' && this.step === 'lift' && this.t > s.start) {
        Object.assign(s, { phase: 'swell', t: 0 })
        this.punch(f)
      }
      if (s.phase === 'swell' || s.phase === 'ride') {
        const u = calm ? 1 : clamp(s.t / 0.46)
        const wave = s.phase === 'swell' ? Math.sin(u * Math.PI) : 0
        piece.puff = s.phase === 'swell' ? clamp(back(smooth(0, 0.8, u)), 0, 1.25) : 1
        piece.glow = wave * 0.9
        piece.back = 0
        spot[2] = 0.05 * u + wave * 0.1
        piece.M = all(this.M, move(...spot), size(s.s0 * (1 + wave * 0.12)))
        if (s.phase === 'swell' && u === 1) s.phase = 'ride'
        const landed = this.step === 'serve' && this.t > (calm ? 0 : 1.15 + i * 0.05)
        if (s.phase === 'ride' && landed) Object.assign(s, { phase: 'rise', t: 0, p0: [...piece.at], s1: piece.scale })
      }
      if (s.phase === 'rise') {
        const u = calm ? 1 : clamp(s.t / 0.46)
        const e = smooth(0, 1, u)
        const home: Vec3 = [piece.home[0], piece.home[1] + piece.art.h * piece.size * 0.435, piece.home[2]]
        piece.at = s.p0.map((v, k) => lerp(v, home[k], e)) as Vec3
        piece.at[1] += Math.sin(e * Math.PI) * 0.3
        piece.back = e
        piece.puff = 1
        piece.scale = lerp(s.s1, piece.size, back(e))
        piece.turn = [lerp(FLAT, -0.24, e), Math.sin(e * Math.PI) * 0.7 * (piece.home[0] < 0 ? -1 : 1), 0]
        piece.M = all(move(...piece.at), turn(...piece.turn), size(piece.scale))
        if (u === 1) {
          s.phase = 'free'
          piece.begin('stand')
        }
      }
      if (s.phase === 'free') piece.step(dt, now, eater, o)
      const near = s.phase === 'free' ? piece.nearness : 0
      if (near > 0.02) casts.push([piece.at[0], piece.at[2], Math.max(0.1, piece.art.w * piece.scale * 0.5), near])
    })
    this.casts = casts
  }

  /** What the creature makes of it while nothing is in its mouth. */
  private watch(eater: Eater, o: Pose) {
    if (this.now) return
    if (this.step === 'look') {
      eater.look(apply(this.M, Math.sin(this.t * 1.7) * 0.32 * this.w, (0.5 - clamp(this.sweep)) * this.h))
      Object.assign(o, { open: 0.1, mw: 0.8, pupil: 1.1, perk: 0.8, al: 0.3, ar: 0.3 })
    } else if (this.step === 'lift' || this.step === 'serve') {
      const i = this.states.map((s) => s.phase).lastIndexOf('swell')
      eater.look(i >= 0 ? this.found[i].piece.at : apply(this.M, 0, 0))
      const thrilled = this.step === 'serve'
      Object.assign(o, {
        open: thrilled ? 0.5 : 0.18, pupil: 1.18, al: thrilled ? 0.1 : 0.6, ar: thrilled ? 0.1 : 0.6,
        ol: thrilled ? 1.5 : 0.1, or: thrilled ? 1.5 : 0.1, foot: thrilled ? Math.sin(this.t * 16) : 0, perk: 1.2, tongue: thrilled ? 1 : 0,
      })
    } else if (this.step === 'ready') {
      const f = this.found[Math.floor(this.t * 0.55) % this.found.length]
      eater.look(f.piece.at)
      const lick = this.t % 3.4 > 2 && this.t % 3.4 < 2.9
      Object.assign(o, {
        smile: 1.4, mw: 1.1, pupil: 1.12, al: 0.6, ar: 0.6, blush: 0.8, perk: 0.8, tongue: lick ? 1 : 0,
        foot: Math.sin(this.t * 7) * 0.35,
      })
    }
  }

  /** The grass it flattens. */
  get mat(): [number, number, number, number] {
    return this.lay > 0.02 ? [TRAY_DEPTH, this.tray.w * 0.5 * this.show, this.tray.h * 0.5 * this.show, this.lay * this.show] : [0, 0, 0, 0]
  }

  /** Whether the photo is behind the creature or in front of it. */
  get behind() {
    return this.M[14] < 0.2
  }

  get print(): PrintDraw | null {
    if (this.show < 0.01) return null
    return {
      M: this.M, w: this.w, h: this.h, picture: this.picture, hole: this.hole, round: 0.1, edge: this.edge, sweep: this.sweep, dim: this.dim,
      show: this.show, lay: this.lay, scale: this.scale, casts: this.casts,
    }
  }

  close() {
    this.minis.drop(this.picture)
    this.minis.drop(this.hole)
    for (const { piece } of this.found) {
      this.minis.drop(piece.art.picture)
      this.minis.drop(piece.art.relief)
    }
  }
}
