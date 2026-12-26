import type { Nib } from './nib'

/** What a face and body can be asked to do. Anything left out rests at its usual place. */
export interface Pose {
  /** Mouth: how open, how it curves, how wide, how lopsided, and the tongue. */
  open?: number
  smile?: number
  mw?: number
  skew?: number
  tongue?: number
  /** Eyes: `lid` closes them, `arc` bends the line they close to, up for a smile and down for sleep, and `wince` pinches it. */
  lid?: number
  arc?: number
  wince?: number
  tilt?: number
  pupil?: number
  wet?: number
  heart?: number
  gx?: number
  gy?: number
  blush?: number
  cheek?: number
  /** Arms: how far round to the front they reach, and how far out they lift, left and right. */
  al?: number
  ar?: number
  ol?: number
  or?: number
  /** The topknot: standing up or drooping, and which way it leans. */
  perk?: number
  tip?: number
  foot?: number
  /** Body: stretch, hop, turn, how much the fur stands up, and how far it has melted into a puddle. */
  sy?: number
  hop?: number
  yaw?: number
  pitch?: number
  roll?: number
  fluff?: number
  melt?: number
}

export type Mood = 'thriving' | 'well' | 'off' | 'hungry' | 'sad' | 'rotten' | 'sleep'

/** Resting expressions. */
export const FACES: Record<Mood, Pose> = {
  thriving: { smile: 1.35, mw: 1.2, pupil: 1.06, blush: 0.8, perk: 0.5, fluff: 1.06, ol: 0.12, or: 0.12 },
  well: { smile: 1, blush: 0.4, perk: 0.1 },
  off: { smile: -0.15, mw: 0.8, skew: 0.35, tilt: 0.2, pupil: 0.96, perk: -0.35, tip: 0.2 },
  hungry: { smile: -0.3, open: 0.1, mw: 0.7, pupil: 1.14, tilt: 0.2, wet: 0.3, al: 0.8, ar: 0.8, perk: -0.2, pitch: 0.05 },
  sad: { smile: -1, mw: 0.9, tilt: 0.7, pupil: 1.08, wet: 1, perk: -1, tip: 0.4, pitch: 0.09, sy: 0.95 },
  rotten: { smile: -0.9, mw: 0.85, tilt: 0.8, lid: 0.1, arc: -0.4, wet: 0.7, perk: -1.1, tip: 0.6, pitch: 0.12, roll: 0.05, sy: 0.92 },
  sleep: { lid: 1, arc: -1, smile: 0.8, mw: 0.85, perk: -0.35, tip: 0.15, blush: 0.5, melt: 1, al: 0.75, ar: 0.75 },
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
      open: t < 0.1 ? 0.4 : 0, smile: 0.1, mw: 0.8 + c * 0.16, skew: n.chewSide * 0.4, cheek: 1 + Math.max(0, -c) * 0.22, sy: 0.96 + c * 0.03,
      lid: 1, arc: 1, tilt: 0, perk: 0.2 + c * 0.3, tip: n.chewSide * 0.12, al: 0.45, ar: 0.45, ol: 0.1, or: 0.1, roll: n.chewSide * 0.03,
    })
  },
  gulp: (o, t, u) => {
    const down = u < 0.22
    Object.assign(o, {
      lid: 1, arc: 1, wince: down ? 0.8 : 0, smile: down ? 0 : 1.5, mw: down ? 0.5 : 1.2, open: down ? 0 : 0.5 * held(u, 0.3), tongue: down ? 0 : 1,
      pitch: down ? -0.1 : 0, sy: down ? 1.1 : 1 + beat(t, 9) * 0.02, blush: 1.1, fluff: down ? 0.95 : 1.12, al: 0.2, ar: 0.2, ol: down ? 0 : 1.1, or: down ? 0 : 1.1,
      hop: down ? 0 : Math.abs(beat(t, 7)) * 0.05, perk: down ? -0.3 : 1.2, tip: 0, tilt: 0,
    })
  },
  bliss: (o, t) => {
    Object.assign(o, { lid: 1, arc: 1, smile: 1.5, mw: 1.2, open: 0, blush: 1.2, roll: beat(t, 2.2) * 0.1, sy: 0.96, tilt: 0, foot: beat(t, 8) * 0.7, fluff: 1.08, wet: 0, perk: 0.4, tip: beat(t, 2.2) * 0.3 })
  },
  soothe: (o, t) => {
    Object.assign(o, { lid: 0.5, arc: 0.2, smile: 0.3, tilt: 0.4, roll: beat(t, 1.6) * 0.05, blush: 0.5, perk: -0.4 })
  },
  giggle: (o, t) => {
    Object.assign(o, { lid: 1, wince: 1, open: 0.62 + beat(t, 22) * 0.14, smile: 1.4, mw: 1.1, tongue: 1, sy: 1 + beat(t, 24) * 0.035, al: 0.5, ar: 0.5, ol: 0.3, or: 0.3, foot: beat(t, 18), blush: 1.1, tilt: 0, roll: beat(t, 6) * 0.07, perk: 0.6, tip: beat(t, 12) * 0.3 })
  },
  wave: (o, t) => {
    Object.assign(o, { ar: 0.1, or: 1.75 + beat(t, 10) * 0.3, ol: 0.25, smile: 1.4, open: 0.4, tongue: 1, mw: 1.05, roll: -0.12, perk: 0.8, tip: beat(t, 5) * 0.2 })
  },
  yawn: (o, _t, u) => {
    const h = held(u, 0.3)
    Object.assign(o, { open: 0.95 * h, mw: 1 - 0.25 * h, smile: 0.2, tongue: 1, lid: h, arc: -0.6, ol: 1.5 * h, or: 1.5 * h, sy: 1 + 0.09 * h, perk: -0.5 * h, tip: 0.3 * h, wet: 0.25 * h })
  },
  dance: (o, t) => {
    const b = beat(t, 7.8)
    Object.assign(o, { roll: b * 0.17, hop: Math.abs(b) * 0.12, sy: 0.95 + Math.abs(b) * 0.1, ol: 0.9 + b * 0.7, or: 0.9 - b * 0.7, foot: b, smile: 1.4, open: 0.4, tongue: 1, mw: 1.1, yaw: beat(t, 3.9) * 0.4, perk: 0.6, tip: -b * 0.6 })
    if (Math.floor(t / 1.6) % 2) Object.assign(o, { lid: 1, arc: 1 })
  },
  sniff: (o, t) => {
    Object.assign(o, { pitch: 0.07 + beat(t, 15) * 0.012, yaw: beat(t, 1.8) * 0.45, gy: 0.2, sy: 1.02 + Math.max(0, beat(t, 15)) * 0.015, smile: 0.3, mw: 0.6, pupil: 1.12, perk: 0.7 })
  },
  peek: (o, _t, u) => {
    const s = u < 0.5 ? -1 : 1
    Object.assign(o, { yaw: 0.3 * s, gx: 1.25 * s, gy: 0, smile: 0.8, mw: 0.9, skew: 0.8 * s, roll: -0.2 * s, foot: -s * 1.5, ol: s < 0 ? 0.3 : 1, or: s < 0 ? 1 : 0.3, perk: 0.3, tip: s * 0.35 })
  },
  stretch: (o, _t, u) => {
    const h = held(u, 0.35)
    Object.assign(o, { sy: 1 + 0.16 * h, ol: 1.9 * h, or: 1.9 * h, lid: h, arc: 0.8, wince: 0.5 * h, smile: 1.1, mw: 1, perk: h, hop: 0.02 * h })
  },
  flex: (o, t) => {
    const b = 0.5 + 0.5 * beat(t, 6)
    Object.assign(o, { ol: 1.15 + b * 0.35, or: 1.15 + b * 0.35, al: 0.15, ar: 0.15, tilt: -0.5, smile: 0.9, skew: 0.8, mw: 1.05, sy: 1.02 + b * 0.04, perk: 0.8 })
  },
  rumble: (o, t) => {
    const b = beat(t, 7) * 0.08
    Object.assign(o, { al: 0.85 + b, ar: 0.85 - b, gy: -0.6, tilt: 0.45, smile: -0.5, sy: 0.98 + beat(t, 30) * 0.012, perk: -0.4 })
  },
  sigh: (o, _t, u) => {
    Object.assign(o, { sy: u < 0.35 ? 1.05 : 0.86, open: u > 0.35 && u < 0.8 ? 0.14 : 0, mw: 0.6, smile: -0.7, gy: -0.5, tilt: 0.6, lid: u > 0.4 ? 0.35 : 0, arc: -0.5, perk: u < 0.35 ? -0.2 : -1.1 })
  },
  sneeze: (o, t, u) => {
    if (u < 0.62) Object.assign(o, { pitch: -0.2 * u, sy: 1 + 0.12 * u, lid: 0.8, arc: -0.3, open: 0.5 * u, mw: 0.7, smile: 0, skew: beat(t, 20) * 0.3, perk: 0.9 * u })
    else Object.assign(o, { pitch: 0.24, lid: 1, wince: 1, open: 0.12, mw: 1.2, smile: 0, fluff: 1.4, sy: 0.8, perk: 1.4 })
  },
  wow: (o) => {
    Object.assign(o, { pupil: 1.18, open: 0.42, mw: 0.62, smile: 0, perk: 1.5, fluff: 1.2, al: 0.4, ar: 0.4, ol: 0.9, or: 0.9, tilt: 0, sy: 1.08 })
  },
  love: (o, t) => {
    Object.assign(o, { heart: 1, open: 0.4, tongue: 1, mw: 1.1, smile: 1.5, blush: 1.4, al: 0.75, ar: 0.75, ol: 0.1, or: 0.1, tilt: 0, roll: beat(t, 3) * 0.08, perk: 0.7, tip: beat(t, 3) * 0.25 })
  },
  proud: (o) => {
    Object.assign(o, { lid: 1, arc: 0.8, smile: 1.2, mw: 1.1, skew: 0.3, ol: 0.55, or: 0.55, al: -0.1, ar: -0.1, pitch: -0.1, sy: 1.07, fluff: 1.12, perk: 1.2 })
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
