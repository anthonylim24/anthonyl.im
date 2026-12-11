/**
 * The studio's lighting designer: what Lim and the stage are doing, mapped to how the four studio lights
 * (key, front, fill, rim) and the room's ambient are dialled. Pure data and arithmetic, so the mapping is
 * tested without a renderer; `lighting.ts` applies the result to the lights and the analytic proxies.
 *
 * Gels are soft (a share of a colour normalised to its brightest channel, so a gel tints and never dims),
 * and every change eases: the rig is a person turning dials, never a switch.
 */
import * as THREE from 'three/webgpu'

/** What the rig answers, strongest first (`cueOf`). */
export type Cue = 'calm' | 'thinking' | 'talking' | 'happy' | 'sad' | 'sleepy'

export type RigInput = {
  cue: Cue
  /** 0 by day, 1 by night (`u.night`, already eased). */
  night: number
  /** A place's share of the stage (`pu.amount`): 0 in the studio. */
  place: number
  /** The place's sun (or its low sky): the key's gel there. */
  placeKey: THREE.Color
  /** The place's high sky: the fill's gel and the room's ambient there. */
  placeSky: THREE.Color
  /** The mean colour of the toys in play, or null with none: the fill picks it up as a bounce. */
  toys: THREE.Color | null
  /** A reveal's swell, 0 to 1 and back (`swell`). */
  pop: number
}

export type Levels = {
  env: number
  key: number
  front: number
  fill: number
  rim: number
  keyColor: THREE.Color
  frontColor: THREE.Color
  fillColor: THREE.Color
  rimColor: THREE.Color
  /** The room's light as the proxies' bounce and occlusion see it, before `env`. */
  sky: THREE.Color
  /** How far the thinking sweep swings the key, 0 to 1. */
  sweep: number
  /** The glow on the stage behind Lim (0 none), in `backColor`: a reveal's backlight. */
  back: number
  backColor: THREE.Color
  /**
   * How far the rig is off its calm studio, 0 to 1: 1 under a cue or a reveal. The jelly's gelled edge light
   * takes this share, and at 0 the stage skips the rig's terms (`rigged` in `proxies.ts`).
   */
  off: number
}

// Bright and cartoonish: a strong ambient and fill keep the shadow sides light, as an animated short would.
const DAY = { env: 0.78, key: 1.6, front: 0.55, fill: 0.38, rim: 0.8 }
const NIGHT = { env: 0.34, key: 0.85, front: 0.5, fill: 0.35, rim: 1.4 }
const BASE = {
  key: '#FFF3E6',
  // Moonlight: cool, never violet.
  nightKey: '#C4D2F2',
  front: '#FFF4E8',
  fill: '#E4ECFF',
  rim: '#FFFFFF',
  // The studio's environment, averaged over the upper hemisphere: what lights a body's sides.
  sky: '#FFF1E8',
}

type Gel = readonly [hex: string, share: number]
type Dial = { key: number; front: number; fill: number; rim: number; env: number; keyGel?: Gel; fillGel?: Gel; rimGel?: Gel; sweep: number }

/**
 * Each cue as a multiplier on the day/night level and a gel on some lights. Bold enough that the cue
 * reads with the face hidden (in the jelly's colour, its edge and the floor's pool), never a coloured room:
 * a gel is a tint by `gel`'s rule, and the room's ambient only steps.
 */
export const CUES: Record<Cue, Dial> = {
  calm: { key: 1, front: 1, fill: 1, rim: 1, env: 1, sweep: 0 },
  // The key leans back, cools and swings across Lim while a reply is made; a cyan rim picks out the edge.
  thinking: { key: 0.82, front: 0.86, fill: 1.08, rim: 1.8, env: 0.9, keyGel: ['#C6DAFF', 0.55], fillGel: ['#C8B8FF', 0.6], rimGel: ['#8CD6FF', 0.85], sweep: 1 },
  // A speaking light: the front lifts onto the face, a touch warmer.
  talking: { key: 1.06, front: 1.26, fill: 1, rim: 1.1, env: 1, keyGel: ['#FFDDBE', 0.45], sweep: 0 },
  // Warm gold key, a rosy fill and a pink rim.
  happy: { key: 1.22, front: 1.1, fill: 1.08, rim: 1.7, env: 1.03, keyGel: ['#FFC488', 0.85], fillGel: ['#FFC4DA', 0.6], rimGel: ['#FF9CC4', 0.9], sweep: 0 },
  // The key dims and cools, the fill turns blue, the room steps down.
  sad: { key: 0.62, front: 0.78, fill: 1.3, rim: 1.25, env: 0.8, keyGel: ['#BCCEFF', 0.85], fillGel: ['#9DB6FF', 0.9], rimGel: ['#A8BEFF', 0.8], sweep: 0 },
  // A low warm night-light.
  sleepy: { key: 0.8, front: 0.8, fill: 0.95, rim: 0.9, env: 0.88, keyGel: ['#FFD2B0', 0.5], sweep: 0 },
}

/** The key's lift at the top of a reveal's swell (front gets two thirds of it), and its gel there. */
const POP = 0.7
const POP_GEL = '#FFD9A8'
const POP_RIM = '#FFB2D4'
/** How brightly the stage glows behind Lim at the top of a reveal's swell (`back`). */
const POP_BACK = 0.6
/** How long a reveal's swell lasts, rise and fall, in seconds. */
export const POP_S = 1.4
/** A place's sun tints the key this far, its sky the fill and the room. */
const PLACE_KEY = 0.55
const PLACE_SKY = 0.4
/** The toys' mean colour on the fill. */
const TOY_BOUNCE = 0.18

/**
 * The cue for what Lim is doing: a reply in the making first, then the mood, then the face. A face lingers
 * after its mood has moved on (a beam holds for seconds), so the mood outranks it: a sad mood under a
 * happy face still showing is sad.
 */
export function cueOf(s: { mood: string; face: string; conjuring: boolean; sleeping: boolean }): Cue {
  if (s.conjuring || s.mood === 'thinking') return 'thinking'
  if (s.mood === 'sad') return 'sad'
  if (s.mood === 'happy') return 'happy'
  if (s.face === 'happy') return 'happy'
  if (s.face === 'sad') return 'sad'
  if (s.mood === 'talking') return 'talking'
  if (s.sleeping || s.face === 'sleepy' || s.face === 'asleep') return 'sleepy'
  return 'calm'
}

/** A reveal's swell `s` seconds in: a smooth hump, 0 at both ends, never a step. */
export const swell = (s: number) => (s <= 0 || s >= POP_S ? 0 : Math.sin((Math.PI * s) / POP_S) ** 2)

const scratch = new THREE.Color()
/** `c` tinted `share` of the way to `hex` with its brightest channel at 1, so a gel never dims a light. */
function gel(c: THREE.Color, hex: string | THREE.Color, share: number) {
  if (share <= 0) return c
  scratch.set(hex)
  const top = Math.max(scratch.r, scratch.g, scratch.b, 1e-4)
  scratch.multiplyScalar(1 / top)
  return c.lerp(scratch, share)
}

export function createLevels(): Levels {
  return {
    env: 0, key: 0, front: 0, fill: 0, rim: 0, sweep: 0, back: 0, off: 0,
    keyColor: new THREE.Color(), frontColor: new THREE.Color(), fillColor: new THREE.Color(), rimColor: new THREE.Color(), sky: new THREE.Color(), backColor: new THREE.Color(),
  }
}

/** Where the rig should be for `input`, written into `out`. */
export function rigTarget(input: RigInput, out: Levels): Levels {
  const n = THREE.MathUtils.clamp(input.night, 0, 1)
  const d = CUES[input.cue]
  // Gels show less at night, where the moonlight and the violet room would turn them mauve.
  const g = 1 - 0.5 * n
  const k = (a: number, b: number) => a + (b - a) * n
  const pop = THREE.MathUtils.clamp(input.pop, 0, 1)
  out.env = k(DAY.env, NIGHT.env) * d.env
  out.key = k(DAY.key, NIGHT.key) * d.key * (1 + POP * pop)
  out.front = k(DAY.front, NIGHT.front) * d.front * (1 + POP * 0.66 * pop)
  out.fill = k(DAY.fill, NIGHT.fill) * d.fill
  out.rim = k(DAY.rim, NIGHT.rim) * d.rim * (1 + 0.5 * pop)
  out.sweep = d.sweep
  out.back = POP_BACK * pop
  out.off = input.cue !== 'calm' || pop > 0 ? 1 : 0

  const place = THREE.MathUtils.clamp(input.place, 0, 1)
  out.keyColor.set(BASE.key).lerp(scratch.set(BASE.nightKey), n)
  gel(out.keyColor, input.placeKey, PLACE_KEY * place)
  // A place's sun already colours the key: the cue's gel gives way to it a little, or gold on gold turns orange.
  if (d.keyGel) gel(out.keyColor, d.keyGel[0], d.keyGel[1] * g * (1 - 0.35 * place))
  gel(out.keyColor, POP_GEL, 0.6 * pop)
  out.frontColor.set(BASE.front)
  if (d.keyGel) gel(out.frontColor, d.keyGel[0], d.keyGel[1] * g * 0.5)
  gel(out.frontColor, POP_GEL, 0.4 * pop)
  out.fillColor.set(BASE.fill)
  gel(out.fillColor, input.placeSky, PLACE_SKY * place)
  if (input.toys) gel(out.fillColor, input.toys, TOY_BOUNCE * g)
  if (d.fillGel) gel(out.fillColor, d.fillGel[0], d.fillGel[1] * g)
  out.rimColor.set(BASE.rim)
  if (d.rimGel) gel(out.rimColor, d.rimGel[0], d.rimGel[1] * g)
  gel(out.rimColor, POP_RIM, 0.7 * pop)
  out.backColor.copy(out.rimColor).lerp(scratch.set(POP_GEL), 0.5)
  out.sky.set(BASE.sky)
  gel(out.sky, input.placeSky, PLACE_SKY * place)
  return out
}

const SCALARS = ['env', 'key', 'front', 'fill', 'rim', 'sweep', 'back', 'off'] as const
const COLORS = ['keyColor', 'frontColor', 'fillColor', 'rimColor', 'sky', 'backColor'] as const

/** Ease `cur` toward `target` by `k` (1 snaps). True while anything is still visibly on its way. */
export function easeRig(cur: Levels, target: Levels, k: number): boolean {
  let far = 0
  for (const name of SCALARS) {
    cur[name] += (target[name] - cur[name]) * k
    far = Math.max(far, Math.abs(target[name] - cur[name]) / Math.max(0.2, Math.abs(target[name])))
  }
  for (const name of COLORS) {
    const c = cur[name]
    const t = target[name]
    c.lerp(t, k)
    far = Math.max(far, Math.abs(t.r - c.r), Math.abs(t.g - c.g), Math.abs(t.b - c.b))
  }
  // Under half a percent the rest is invisible: snap it, so a settled stage counts as still.
  if (far < 0.005) {
    for (const name of SCALARS) cur[name] = target[name]
    for (const name of COLORS) cur[name].copy(target[name])
    return false
  }
  return true
}

/** How fast the dials turn: about 1.4 s to 90%. */
export const RATE = 1.6

/** The softbox's slow drift (yaw, pitch in radians) at `t`: under a pixel a frame on Lim even at 15 fps, as a breath is. */
export function drift(t: number): [number, number] {
  return [0.05 * Math.sin((2 * Math.PI * t) / 23), 0.03 * Math.sin((2 * Math.PI * t) / 31 + 1)]
}

/**
 * The thinking sweep's yaw at `t` for a sweep amount (0 to 1): a slow swing across Lim, 4.4 s a pass, wide
 * enough that the softbox's highlight travels across the jelly and the floor's pool across the mat.
 */
export function sweepYaw(t: number, sweep: number): number {
  return sweep * 0.45 * Math.sin((2 * Math.PI * t) / 4.4)
}
