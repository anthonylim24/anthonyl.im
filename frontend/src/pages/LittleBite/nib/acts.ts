import type { Nib } from './nib'

/** What a face and body can be asked to do. Anything left out rests at its usual place. */
export interface Pose {
  /** Mouth: how open, how it curves, how wide, how lopsided, teeth, tongue, and where the tongue licks. */
  open?: number
  smile?: number
  mw?: number
  skew?: number
  teeth?: number
  tongue?: number
  lick?: number
  /** Eyes: `lid` closes them and `arc` bends them, up for a smile and down for sleep. */
  lid?: number
  arc?: number
  tilt?: number
  low?: number
  pupil?: number
  wet?: number
  heart?: number
  gx?: number
  gy?: number
  brow?: number
  browY?: number
  blush?: number
  cheek?: number
  /** Arms: how far forward and how far out, left and right. */
  al?: number
  ar?: number
  ol?: number
  or?: number
  /** Ears. */
  el?: number
  er?: number
  wag?: number
  foot?: number
  /** Body: stretch, hop, turn, and how much the fur stands up. */
  sy?: number
  hop?: number
  yaw?: number
  pitch?: number
  roll?: number
  fluff?: number
}

export type Mood = 'thriving' | 'well' | 'off' | 'hungry' | 'sad' | 'rotten' | 'sleep'

/** Resting expressions. */
export const FACES: Record<Mood, Pose> = {
  thriving: { smile: 1.5, mw: 1.35, pupil: 1.12, blush: 0.9, el: -0.25, er: -0.25, wag: 0.8, fluff: 1.1, browY: 0.35, low: 0.16, ol: 0.1, or: 0.1 },
  well: { smile: 1, blush: 0.4, pupil: 1 },
  off: { smile: -0.1, mw: 0.8, skew: 0.35, tilt: 0.12, brow: 0.35, pupil: 0.92, el: 0.35, er: 0.35, low: 0.15 },
  hungry: { smile: -0.35, open: 0.12, mw: 0.6, teeth: 0, pupil: 1.35, brow: 0.7, browY: 0.2, wet: 0.35, al: 0.85, ar: 0.85, ol: -0.62, or: -0.62, el: 0.2, er: 0.2 },
  sad: { smile: -1, mw: 0.8, brow: 1, browY: 0.1, tilt: 0.55, low: 0.2, pupil: 1.25, wet: 1, el: 0.8, er: 0.8, pitch: 0.12 },
  rotten: { smile: -0.9, mw: 0.75, brow: 1.1, browY: 0.1, tilt: 0.6, lid: 0.16, arc: -0.4, low: 0.1, pupil: 1.2, wet: 0.7, el: 0.7, er: 0.75, pitch: 0.2, roll: 0.07, fluff: 0.92 },
  sleep: { lid: 1, arc: -1, smile: 0.5, mw: 0.7, el: 0.5, er: 0.5, pitch: 0.2, roll: 0.1, blush: 0.4 },
}

const beat = (t: number, f: number) => Math.sin(t * f)
const held = (u: number, e = 0.18) => Math.min(1, u / e, (1 - u) / e)

/** Writes into the pose for `t` seconds in, `u` of the way through. */
export type Act = (o: Pose, t: number, u: number, nib: Nib) => void

export const ACTS = {
  chew: (o, t, _u, n) => {
    const c = beat(t, 11)
    n.chewSide = Math.floor(t * 1.75) % 2 ? -1 : 1
    Object.assign(o, {
      open: t < 0.1 ? 0.5 : 0.03 + Math.max(0, c) * 0.07, smile: 0.5, mw: 0.62 + c * 0.12, skew: n.chewSide * 0.5, teeth: 0,
      cheek: 0.17 + Math.max(0, -c) * 0.05, sy: 1 + c * 0.03, lid: 0.12, tilt: 0, browY: 0.3 + c * 0.3, el: c * 0.12, er: c * 0.12, pupil: 1.2,
    })
  },
  gulp: (o, t, u) => {
    const down = u < 0.22
    const lick = u > 0.5 && u < 0.88
    Object.assign(o, {
      lid: down ? 0.5 : 1, arc: 1, smile: down ? 0 : 1.6, mw: down ? 0.4 : 1.4, open: down ? 0 : 0.42 * held(u, 0.3), lick: lick ? beat(t, 9) : 0,
      tongue: lick ? 0.22 : 0, pitch: down ? -0.2 : 0.02, sy: down ? 1.07 : 1, blush: 1.2, fluff: down ? 0.95 : 1.2, al: down ? 0.3 : 1.7,
      ar: down ? 0.3 : 1.7, ol: down ? 0 : 0.7, or: down ? 0 : 0.7, wag: 1, el: -0.4, er: -0.4, brow: 0, tilt: 0, browY: 0.5,
    })
  },
  bliss: (o, t) => {
    Object.assign(o, { lid: 1, arc: 1, smile: 1.7, mw: 1.5, open: 0, blush: 1.3, roll: beat(t, 2.2) * 0.13, wag: 1, tilt: 0, brow: 0, foot: beat(t, 8) * 0.8, fluff: 1.12, wet: 0, el: 0.25, er: 0.25 })
  },
  soothe: (o, t) => {
    Object.assign(o, { lid: 0.62, arc: 0.2, smile: 0.25, brow: 0.7, tilt: 0.2, roll: beat(t, 1.6) * 0.06, blush: 0.5 })
  },
  giggle: (o, t) => {
    Object.assign(o, { lid: 1, arc: 1, open: 0.72 + beat(t, 22) * 0.16, smile: 1.7, mw: 1.25, sy: 1 + beat(t, 24) * 0.035, al: 0.9, ar: 0.9, ol: -0.6, or: -0.6, foot: beat(t, 18), blush: 1.2, tilt: 0, brow: 0, pitch: -0.12, roll: beat(t, 6) * 0.08 })
  },
  wave: (o, t) => {
    Object.assign(o, { ar: 0.5, or: 1.9 + beat(t, 10) * 0.32, smile: 1.5, open: 0.62, mw: 1.15, roll: -0.14, browY: 0.8, er: -0.5, el: 0.1 })
  },
  yawn: (o, _t, u) => {
    const h = held(u, 0.3)
    Object.assign(o, { open: 1.15 * h, mw: 1 - 0.15 * h, smile: 0, teeth: 1 - h * 0.4, lid: 0.95 * h, arc: -0.6, al: 1.5 * h, ar: 1.5 * h, ol: 1.3 * h, or: 1.3 * h, pitch: -0.26 * h, sy: 1 + 0.06 * h, browY: 0.5 * h, el: 0.7 * h, er: 0.7 * h })
  },
  dance: (o, t) => {
    const b = beat(t, 7.8)
    Object.assign(o, { roll: b * 0.2, hop: Math.abs(b) * 0.13, ol: 0.8 + b * 0.8, or: 0.8 - b * 0.8, al: 0.6, ar: 0.6, foot: b, smile: 1.5, open: 0.5, mw: 1.2, wag: 1, yaw: beat(t, 3.9) * 0.4, el: b * 0.5, er: -b * 0.5 })
    if (Math.floor(t / 1.6) % 2) Object.assign(o, { lid: 1, arc: 1 })
  },
  sniff: (o, t) => {
    Object.assign(o, { pitch: -0.12 + beat(t, 15) * 0.025, yaw: beat(t, 1.8) * 0.45, gy: 0.2, sy: 1 + Math.max(0, beat(t, 15)) * 0.02, browY: 0.8, smile: 0.2, mw: 0.45, pupil: 1.25, el: -0.45, er: -0.45 })
  },
  peek: (o, _t, u) => {
    const s = u < 0.5 ? -1 : 1
    Object.assign(o, { yaw: 0.7 * s, gx: 0.42 * s, pupil: 0.8, lid: 0.3, low: 0.35, arc: 0, smile: -0.2, mw: 0.6, skew: 0.9 * s, brow: -0.45, browY: 0.1, roll: -0.08 * s, el: s < 0 ? -0.5 : 0.4, er: s < 0 ? 0.4 : -0.5 })
  },
  stretch: (o, _t, u) => {
    const h = held(u, 0.35)
    Object.assign(o, { sy: 1 + 0.13 * h, al: 2.3 * h, ar: 2.3 * h, ol: 1.1 * h, or: 1.1 * h, lid: h, arc: 0.8, smile: 1.2, mw: 1.1, open: 0.12 * h, teeth: 1, el: 0.4 * h, er: 0.4 * h })
  },
  flex: (o, t) => {
    const b = 0.5 + 0.5 * beat(t, 6)
    Object.assign(o, { ol: 1.35, or: 1.35, al: 1 + b * 0.5, ar: 1 + b * 0.5, brow: -1, browY: -0.1, tilt: -0.4, smile: 0.9, skew: 1, mw: 1.15, sy: 1.02 + b * 0.03, low: 0.3, pitch: -0.08, pupil: 0.9 })
  },
  rumble: (o, t) => {
    const b = beat(t, 7) * 0.12
    Object.assign(o, { al: 0.95, ar: 0.95, ol: -0.68 + b, or: -0.68 - b, gy: -0.45, brow: 0.9, smile: -0.5, sy: 1 + beat(t, 30) * 0.012 })
  },
  sigh: (o, _t, u) => {
    Object.assign(o, { sy: u < 0.35 ? 1.05 : 0.91, open: u > 0.35 && u < 0.8 ? 0.2 : 0, mw: 0.5, teeth: 0, smile: -0.8, gy: -0.45, brow: 1, pitch: 0.2, lid: u > 0.4 ? 0.4 : 0.1, arc: -0.5 })
  },
  sneeze: (o, t, u) => {
    if (u < 0.62) Object.assign(o, { pitch: -0.36 * u, lid: 0.6, arc: -0.3, open: 0.8 * u, mw: 0.7, smile: -0.2, browY: 1, brow: 0.9, skew: beat(t, 20) * 0.3 })
    else Object.assign(o, { pitch: 0.45, lid: 1, arc: 0.4, open: 0.2, mw: 1.5, smile: 0, fluff: 1.45, sy: 0.88, el: -0.6, er: -0.6 })
  },
  wow: (o) => {
    Object.assign(o, { pupil: 0.55, open: 0.62, mw: 0.42, teeth: 0, smile: 0, browY: 1.5, el: -0.6, er: -0.6, fluff: 1.28, al: 1.2, ar: 1.2, tilt: 0, brow: 0, ol: 0.5, or: 0.5, sy: 1.05 })
  },
  love: (o, t) => {
    Object.assign(o, { heart: 1, open: 0.55, mw: 1.1, smile: 1.6, blush: 1.5, al: 1.5, ar: 1.5, ol: -0.42, or: -0.42, wag: 1, tilt: 0, brow: 0.35, browY: 0.6, roll: beat(t, 3) * 0.1, el: 0.3, er: 0.3 })
  },
  proud: (o) => {
    Object.assign(o, { lid: 1, arc: 0.35, smile: 1.2, mw: 1.3, skew: 0.5, open: 0, ol: 0.62, or: 0.62, al: -0.25, ar: -0.25, pitch: -0.24, sy: 1.06, wag: 1, fluff: 1.2, brow: -0.3, browY: 0.7, el: -0.3, er: -0.3 })
  },
} satisfies Record<string, Act>

export type ActName = keyof typeof ACTS

/** How long each act runs when nobody says otherwise, in seconds. */
export const ACT_LENGTH: Partial<Record<ActName, number>> = {
  wave: 2.2, dance: 4.4, proud: 2, peek: 2.4, sniff: 2.2, stretch: 2.2, giggle: 1.4, sigh: 2.6, yawn: 2.6, rumble: 2, flex: 2.6,
}

/** What it gets up to when left alone. */
export const IDLE: Record<Mood, readonly ActName[]> = {
  thriving: ['wave', 'dance', 'proud', 'peek', 'sniff', 'stretch', 'giggle'],
  well: ['peek', 'sniff', 'wave', 'stretch', 'peek'],
  off: ['sigh', 'peek', 'yawn'],
  hungry: ['rumble', 'sniff', 'rumble', 'peek'],
  sad: ['sigh', 'sigh', 'peek'],
  rotten: ['sigh', 'sigh'],
  sleep: [],
}
