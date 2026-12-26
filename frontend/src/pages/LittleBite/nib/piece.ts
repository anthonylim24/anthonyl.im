import type { Pose } from './acts'
import type { MiniArt, MiniDraw } from './mini'
import { all, back, clamp, lerp, mix3, move, size, smooth, TAU, turn, type Mat4, type Vec3 } from './math'

/** The meadow's floor under the creature, in body radii. */
export const GROUND = -1.03

/** What a food needs from whoever is eating it. */
export interface Eater {
  calm: boolean
  /** Where a food is held, in front of the mouth, for its height. */
  hold(high: number): Vec3
  look(at: Vec3): void
  /** Eyes on the visitor's side of the mouth, mid-bite. */
  lookNear(): void
  crunch(bite: number, crumbs: readonly Vec3[]): void
}

export type Phase =
  /** On a photo, or not there yet. The scene that owns it moves it. */
  | 'kept'
  | 'sprout'
  | 'stand'
  | 'held'
  | 'return'
  | 'swell'
  | 'fly'
  | 'bite'
  | 'sink'
  | 'gone'

const LEAN = -0.24
const FIT = 0.52

/** One food: a flat picture that swells into a solid thing, stands in the grass, and is eaten in bites. */
export class Piece {
  readonly id: string
  readonly art: MiniArt
  readonly crumbs: readonly Vec3[]
  readonly inside: Vec3
  phase: Phase = 'kept'
  t = 0
  /** Where it stands and how big it is there. */
  home: Vec3 = [0, GROUND, 2.2]
  size = 0.6
  at: Vec3 = [0, GROUND, 2.2]
  scale = 0
  turn: Vec3 = [LEAN, 0, 0]
  puff = 1
  glow = 0
  back = 1
  /** Set when it should rest as a flat picture until it is chosen. */
  flat = false
  held: Vec3 | null = null
  /** 1 eats at an easy pace; less hurries. */
  pace = 1
  M: Mat4 | null = null
  private readonly bites = new Float32Array(12)
  private bitten = 0
  private squash = 0
  private readonly seed: number
  private from: { at: Vec3; scale: number; yaw: number } = { at: [0, 0, 0], scale: 0, yaw: 0 }

  constructor(id: string, art: MiniArt, crumbs: readonly Vec3[], seed: number) {
    this.id = id
    this.art = art
    this.crumbs = crumbs
    this.inside = crumbs[1]
    this.seed = seed * 1.7
  }

  begin(phase: Phase) {
    this.phase = phase
    this.t = 0
    this.from = { at: [...this.at], scale: this.scale, yaw: this.turn[1] }
  }

  /** Comes up out of the grass, whole again. */
  sprout() {
    this.bites.fill(0)
    this.bitten = 0
    this.puff = this.flat ? 0 : 1
    this.glow = 0
    this.back = 1
    this.begin('sprout')
  }

  /** Takes it from wherever it is to the mouth. */
  serve() {
    if (this.phase === 'swell' || this.phase === 'fly' || this.phase === 'bite') return
    this.begin(this.puff < 0.9 ? 'swell' : 'fly')
  }

  /** Out of the scene, until it sprouts again. */
  clear() {
    this.begin('kept')
    this.M = null
  }

  /** Goes back down into the grass. */
  sink() {
    if (this.phase === 'stand' || this.phase === 'sprout' || this.phase === 'return') this.begin('sink')
  }

  /** Thrown straight at the mouth from anywhere, already solid. */
  toss(from: Vec3, scale: number) {
    this.at = from
    this.scale = scale
    this.puff = 1
    this.begin('fly')
  }

  get eaten() {
    return this.phase === 'gone'
  }

  private standing(): Vec3 {
    return [this.home[0], this.home[1] + this.art.h * this.size * 0.435, this.home[2]]
  }

  /** Moves it on. While it is being eaten, `o` is where the creature's pose is written. */
  step(dt: number, now: number, eater: Eater, o: Pose) {
    this.t += dt
    const { calm } = eater
    const stand = this.standing()
    const sway = calm ? 0 : Math.sin(now * 1.5 + this.seed)
    if (this.phase === 'sprout') {
      const u = calm ? 1 : clamp(this.t / 0.5)
      this.at = [stand[0], stand[1] - (1 - smooth(0, 0.7, u)) * 0.3, stand[2]]
      this.scale = this.size * Math.max(0.001, back(u))
      this.turn = [LEAN, (1 - u) * 1.6, 0]
      if (u === 1) this.settle()
    }
    if (this.phase === 'stand') {
      this.squash *= Math.exp(-dt * 5)
      this.at = stand
      this.scale = this.size
      this.turn = [LEAN, sway * (this.flat ? 0.1 : 0.2), sway * 0.02]
      this.glow = Math.max(0, this.glow - dt * 3)
    }
    if (this.phase === 'held' && this.held) {
      const pulled = this.held[0] - this.at[0]
      this.at = mix3(this.at, this.held, calm ? 1 : 1 - Math.exp(-dt * 26))
      this.scale = lerp(this.scale, this.size * 1.12, Math.min(1, dt * 12))
      this.turn = [-0.1, clamp(pulled * 3, -0.7, 0.7), clamp(-pulled * 1.2, -0.4, 0.4)]
      this.puff = Math.min(1, this.puff + dt * 4)
    }
    if (this.phase === 'return') {
      const u = calm ? 1 : smooth(0, 0.32, this.t)
      this.at = mix3(this.from.at, stand, u)
      this.at[1] += Math.sin(u * Math.PI) * 0.2
      this.scale = lerp(this.from.scale, this.size, u)
      if (this.flat) this.puff = 1 - u
      if (u === 1) this.settle()
    }
    if (this.phase === 'sink') {
      const u = calm ? 1 : clamp(this.t / 0.3)
      this.at = [stand[0], stand[1] - u * 0.35, stand[2]]
      this.scale = this.size * (1 - u * u)
      if (u === 1) this.clear()
    }
    if (this.phase === 'swell') this.swell(calm, stand)
    else if (this.phase === 'fly') this.fly(eater, o)
    else if (this.phase === 'bite') this.bite(eater, o)
    if (this.phase !== 'kept') {
      const q = this.squash * Math.sin(this.t * 26) * 0.22
      this.M = all(
        move(this.at[0], this.at[1] - this.art.h * this.scale * 0.5 * q, this.at[2]),
        turn(...this.turn),
        size(this.scale * (1 + q * 0.6), this.scale * (1 - q), this.scale),
      )
    }
  }

  private settle() {
    this.begin('stand')
    this.squash = 1
  }

  /** The picture fills out: it lifts, turns to show its side, and shines while it does. */
  private swell(calm: boolean, stand: Vec3) {
    const u = calm ? 1 : clamp(this.t / 0.62)
    this.puff = clamp(back(smooth(0.05, 0.8, u)), 0, 1.25)
    this.glow = Math.sin(u * Math.PI) * 0.35
    this.at = [stand[0], stand[1] + Math.sin(u * Math.PI * 0.5) * 0.3, stand[2]]
    this.scale = this.size * (1 + Math.sin(u * Math.PI) * 0.18)
    this.turn = [LEAN * (1 - u), Math.sin(smooth(0, 1, u) * Math.PI) * 0.95, 0]
    if (u === 1) {
      this.puff = 1
      this.begin('fly')
    }
  }

  private fly(eater: Eater, o: Pose) {
    const { art } = this
    const fit = this.fit()
    const hold = eater.hold(art.h * this.size)
    const u = eater.calm ? 1 : clamp(this.t / (0.56 * this.pace))
    const e = smooth(0, 1, u)
    const arc = Math.sin(e * Math.PI)
    this.at = mix3(this.from.at, hold, e)
    this.at[0] += arc * 0.34 * (this.from.at[0] < 0 ? -1 : 1)
    this.at[1] += arc * 0.16
    this.at[2] += arc * 0.35
    this.scale = lerp(this.from.scale, this.size * fit, e)
    this.turn = [-arc * 0.5, this.from.yaw + e * TAU, 0]
    this.glow *= 0.9
    eater.look(this.at)
    Object.assign(o, {
      open: 0.2 + e * 0.7, smile: 0.6 * (1 - e), mw: 1, pupil: 1.18, perk: 1.3, al: 0.35 + e * 0.6, ar: 0.35 + e * 0.6, ol: lerp(0.4, 0, e), or: lerp(0.4, 0, e),
    })
    if (u === 1) this.begin('bite')
  }

  private fit() {
    return Math.min(1, FIT / (this.size * Math.max(this.art.w, this.art.h) * 0.8)) * 0.78
  }

  /** Two proper bites out of it, and the rest goes in. */
  private bite(eater: Eater, o: Pose) {
    const { art } = this
    const beat = 0.27 * this.pace
    const k = Math.floor(this.t / beat)
    const v = (this.t % beat) / beat
    const last = k >= 2
    const hold = eater.hold(art.h * this.size)
    const gulp = last ? smooth(0, 1, v) : 0
    this.at = [hold[0], hold[1] + gulp * 0.22, hold[2] - gulp * 0.2]
    this.turn = [-0.1, Math.sin(this.t * 9) * 0.1, Math.sin(this.t * 17) * 0.05]
    eater.lookNear()
    Object.assign(o, {
      open: last ? 0.9 * (1 - v) : v < 0.45 ? 0.9 - v * 1.9 : 0.06 + (v - 0.45) * 1.5, mw: 1.05, smile: 0.1, al: 0.95, ar: 0.95, ol: 0.05,
      or: 0.05, pupil: 1.1, lid: last ? v : v > 0.45 ? 0.5 : 0, arc: 1, cheek: 0.15 + k * 0.42, perk: 0.9,
    })
    if (k > this.bitten - 1 && this.bitten < 3 && v > 0.36) {
      const j = this.bitten++
      const r = Math.max(art.w, art.h) * 0.24
      if (j === 0) {
        this.bites.set([0.33, 0.05, r, 0], 0)
        this.bites.set([0.08, 0.1, r * 0.8, 0], 8)
      } else if (j === 1) {
        this.bites.set([0.7, 0.13, r, 0], 4)
      }
      eater.crunch(j, this.crumbs)
    }
    if (last) this.scale = this.size * this.fit() * (1 - smooth(0.1, 1, v))
    if (k >= 3 || eater.calm) this.begin('gone')
  }

  /** How near it is to where it stands, for its shadow. */
  get nearness() {
    return this.phase === 'kept' || this.phase === 'gone' ? 0 : clamp(1 - (this.at[1] - this.standing()[1]) / 0.7)
  }

  get drawn(): MiniDraw | null {
    if (!this.M || this.phase === 'gone') return null
    return { art: this.art, M: this.M, puff: this.puff, glow: this.glow, back: this.back, inside: this.inside, bites: this.bites }
  }
}
