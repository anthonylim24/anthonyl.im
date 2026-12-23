/**
 * The light Lim is seen in: the character's home by day or night, or the place it is in, with the rig
 * (`scene/rig.ts`) dialing it to what Lim is doing. Pure arithmetic, read by both painters.
 */
import * as THREE from 'three'
import type { PlaceUniforms } from '../scene/env'
import { FOLLOW, RATE, createLevels, drift, easeRig, flashed, rigTarget, sweepYaw, type Levels, type RigInput } from '../scene/rig'
import type { CharacterId } from '../body/shapes'
import { THEMES, type Theme } from './themes'

const FIELDS = ['sun', 'sunCol', 'skyTop', 'skyMid', 'skyLow', 'fog', 'box', 'rim'] as const
const DIALS = ['exposure', 'bloom', 'dof', 'vignette', 'practicals'] as const
type Loose = Record<(typeof FIELDS)[number], number[]> & Record<(typeof DIALS)[number], number>
/** A theme as it is right now, plus the light behind Lim during a reveal (color, strength). */
export type Light = Loose & { glow: number[] }

export type Lighting = {
  readonly light: Light
  /**
   * Dial the rig toward `input`, `dt` wall seconds on, at scene time `t`. `still` (reduced motion) snaps to
   * the end state. True while a dial is still turning: a frame that moves the light is no calm frame.
   */
  update(input: RigInput, dt: number, t: number, still: boolean): boolean
}

const loose = (t: Theme): Light => ({
  ...(Object.fromEntries(FIELDS.map((k) => [k, [...t[k]]])) as Pick<Loose, (typeof FIELDS)[number]>),
  exposure: t.exposure, bloom: t.bloom, dof: t.dof, vignette: t.vignette, practicals: t.practicals, glow: [1, 0.8, 0.6, 0],
})
function blend(out: Loose, a: Loose | Theme, b: Loose | Theme, k: number) {
  for (const f of FIELDS) for (let i = 0; i < out[f].length; i++) out[f][i] = a[f][i] + (b[f][i] - a[f][i]) * k
  for (const f of DIALS) out[f] = a[f] + (b[f] - a[f]) * k
}

const a = new THREE.Color()
const b = new THREE.Color()
/** One channel of a dial against where the calm room has it, kept inside what the exposure can take. */
const ratio = (x: number, y: number) => THREE.MathUtils.clamp(x / Math.max(y, 1e-3), 0.4, 2.2)

/** A place's own light, from its colors: its sun or moon, its sky, and what its floor throws back up. */
function placeLight(pu: PlaceUniforms, night: number, home: Theme, out: Loose) {
  const orb = pu.orbColor.value
  a.set('#FFF1DC').lerp(orb, 0.45).multiplyScalar(3.5)
  b.set('#9DB8FF').lerp(orb, 0.4).multiplyScalar(1.25)
  a.lerp(b, night)
  out.sunCol[0] = a.r; out.sunCol[1] = a.g; out.sunCol[2] = a.b
  const sky = (into: number[], c: THREE.Color, k: number, lift: number) => {
    into[0] = c.r * k + lift; into[1] = c.g * k + lift; into[2] = c.b * k + lift * 1.15
  }
  sky(out.skyTop, pu.skyTop.value, 0.62 + 0.5 * night, 0.10 + 0.05 * night)
  sky(out.skyMid, pu.skyBottom.value, 0.5 + 0.35 * night, 0.10 + 0.03 * night)
  sky(out.skyLow, pu.floor.value, 0.42, 0.02)
  const l = Math.hypot(0.5, 0.74, 0.1)
  out.sun[0] = 0.5 / l; out.sun[1] = 0.74 / l; out.sun[2] = 0.1 / l
  const deep = pu.deep.value
  out.fog[0] = out.skyMid[0]; out.fog[1] = out.skyMid[1]; out.fog[2] = out.skyMid[2]
  out.fog[3] = 0.024 * deep
  for (let i = 0; i < 3; i++) out.box[i] = home.box[i]
  out.box[3] = 6 - 2.8 * night
  a.set('#FFFFFF').lerp(orb, 0.5)
  out.rim[0] = a.r; out.rim[1] = a.g; out.rim[2] = a.b
  out.rim[3] = 1.4
  out.exposure = 0.78 + 0.34 * night
  out.bloom = 0.11 + 0.07 * night
  out.dof = 0.55
  out.vignette = 0.2 + 0.2 * night
  out.practicals = 0.5
}

export function createLighting(id: CharacterId, pu: PlaceUniforms): Lighting {
  const theme = THEMES[id]
  const light = loose(theme.day)
  const home = loose(theme.day)
  const place = loose(theme.day)
  const target = createLevels()
  const cur = createLevels()
  const shown = createLevels()
  const calm = createLevels()
  const calmIn = {} as RigInput
  let first = true
  /** Light `l` over the calm room's, per channel. */
  const over = (l: Levels, level: 'key' | 'fill' | 'rim', color: 'keyColor' | 'fillColor' | 'rimColor', i: 'r' | 'g' | 'b') =>
    ratio(l[level] * l[color][i], calm[level] * calm[color][i])

  return {
    light,
    update(input, dt, t, still) {
      rigTarget(input, target)
      const snap = first || still
      const moving = easeRig(cur, target, snap ? 1 : 1 - Math.exp(-RATE * dt), snap ? 1 : 1 - Math.exp(-FOLLOW * dt))
      first = false
      const l = flashed(cur, shown)
      Object.assign(calmIn, input)
      calmIn.cue = 'calm'
      calmIn.pop = calmIn.flash = 0
      calmIn.focus = null
      rigTarget(calmIn, calm)

      blend(home, theme.day, theme.night, input.night)
      if (input.place > 0.002) {
        placeLight(pu, input.night, theme.day, place)
        blend(light, home, place, input.place)
      } else blend(light, home, home, 0)

      ;(['r', 'g', 'b'] as const).forEach((c, i) => {
        const key = over(l, 'key', 'keyColor', c)
        const room = ratio(l.env * l.sky[c] + 0.5 * l.fill * l.fillColor[c], calm.env * calm.sky[c] + 0.5 * calm.fill * calm.fillColor[c])
        light.sunCol[i] *= key
        light.skyTop[i] *= room
        light.skyMid[i] *= room * (0.75 + 0.25 * ratio(l.front, calm.front))
        light.skyLow[i] *= room
        light.rim[i] *= over(l, 'rim', 'rimColor', c)
        light.glow[i] = l.backColor[c]
      })
      light.box[3] *= ratio(l.key, calm.key)
      light.glow[3] = l.back * 2.4
      // The sun drifts a little, swings while a reply is made and leans after the action.
      const [yaw, pitch] = still ? [0, 0] : drift(t)
      const turn = yaw + (still ? 0 : sweepYaw(t, l.sweep)) + l.follow * l.lean * 0.6
      for (const v of [light.sun, light.box]) {
        const x = v[0] * Math.cos(turn) + v[2] * Math.sin(turn)
        v[2] = v[2] * Math.cos(turn) - v[0] * Math.sin(turn)
        v[0] = x
        v[1] += pitch
        const n = Math.hypot(v[0], v[1], v[2])
        for (let i = 0; i < 3; i++) v[i] /= n
      }
      return moving || (!still && (l.sweep > 0.001 || input.pop > 0 || l.flash > 0))
    },
  }
}
