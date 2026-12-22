import { clamp, lerp, unit, type Vec3, type Vec4 } from './math'

/** Everything the scene takes from the time of day, so fur, grass, trees and sky always agree. */
export interface Light {
  gloom: number
  /** The color type takes against this sky. */
  ink: string
  sun: Vec3
  key: Vec3
  sky: Vec3
  ground: Vec3
  rim: Vec3
  /** A soft warm light on the face, so its cream does not go gray under the moon. */
  fill: Vec3
  haze: Vec3
  top: Vec3
  mid: Vec3
  low: Vec3
  cloud: Vec3
  dark: Vec3
  /** The sun or moon: where, how big its disc is, and how much it glows. */
  orb: Vec4
  stars: number
  cover: number
}

type Key = Omit<Light, 'gloom'> & { hour: number }

export const INK = '#10243F'
export const CREAM_INK = '#FFF8EA'
const NIGHT_INK = '#F6F1E4'

const MIDNIGHT: Key = {
  hour: 0, ink: NIGHT_INK, sun: [-0.35, 0.8, 0.48], key: [0.42, 0.55, 0.95], sky: [0.15, 0.21, 0.42],
  ground: [0.05, 0.08, 0.14], rim: [0.35, 0.48, 0.85], fill: [0.5, 0.38, 0.28], haze: [0.035, 0.065, 0.15], top: unit('#0B1638'),
  mid: unit('#1C3264'), low: unit('#3B568C'), cloud: unit('#4A639B'), dark: unit('#1B2C58'),
  orb: [-0.95, 2.15, 0.15, 0.5], stars: 1, cover: 0.52,
}

const KEYS: readonly Key[] = [
  MIDNIGHT,
  {
    hour: 5, ink: NIGHT_INK, sun: [-0.35, 0.8, 0.48], key: [0.42, 0.55, 0.95], sky: [0.17, 0.23, 0.44],
    ground: [0.05, 0.08, 0.14], rim: [0.35, 0.48, 0.85], fill: [0.5, 0.38, 0.28], haze: [0.05, 0.08, 0.17], top: unit('#0F1C44'),
    mid: unit('#2B437A'), low: unit('#6A78A6'), cloud: unit('#5E74A8'), dark: unit('#25376A'),
    orb: [-0.95, 1.9, 0.15, 0.5], stars: 0.8, cover: 0.52,
  },
  {
    hour: 6.6, ink: INK, sun: [-0.72, 0.42, 0.55], key: [2.15, 1.35, 0.92], sky: [0.55, 0.62, 0.86],
    ground: [0.3, 0.26, 0.22], rim: [1.5, 0.8, 0.45], fill: [0, 0, 0], haze: [0.72, 0.54, 0.5], top: unit('#6F9BD6'),
    mid: unit('#B9C6E2'), low: unit('#FBCBA6'), cloud: unit('#FFE3CF'), dark: unit('#B79DB8'),
    orb: [-1.5, 0.75, 0, 1], stars: 0, cover: 0.47,
  },
  {
    hour: 9, ink: INK, sun: [-0.55, 0.68, 0.5], key: [2.45, 2.15, 1.75], sky: [0.66, 0.82, 1.08],
    ground: [0.34, 0.38, 0.24], rim: [0.9, 0.8, 0.6], fill: [0, 0, 0], haze: [0.5, 0.64, 0.78], top: unit('#62A8E6'),
    mid: unit('#8FC5EE'), low: unit('#D8ECF4'), cloud: unit('#FFFFFF'), dark: unit('#A9BFD8'),
    orb: [-1.9, 2.4, 0, 0.8], stars: 0, cover: 0.5,
  },
  {
    hour: 15, ink: INK, sun: [-0.48, 0.74, 0.48], key: [2.5, 2.3, 1.95], sky: [0.66, 0.84, 1.1],
    ground: [0.34, 0.4, 0.25], rim: [0.8, 0.75, 0.6], fill: [0, 0, 0], haze: [0.48, 0.64, 0.8], top: unit('#5AA2E4'),
    mid: unit('#84BFEC'), low: unit('#D4EAF3'), cloud: unit('#FFFFFF'), dark: unit('#A6BDD6'),
    orb: [-1.9, 2.9, 0, 0.7], stars: 0, cover: 0.5,
  },
  {
    hour: 17.4, ink: INK, sun: [-0.7, 0.44, 0.56], key: [2.6, 1.65, 0.9], sky: [0.6, 0.62, 0.82],
    ground: [0.36, 0.28, 0.16], rim: [2, 1.15, 0.5], fill: [0, 0, 0], haze: [0.8, 0.6, 0.47], top: unit('#7FB2E4'),
    mid: unit('#BCD0E8'), low: unit('#FFD9A2'), cloud: unit('#FFE9C9'), dark: unit('#B493A4'),
    orb: [-1.35, 0.95, 0, 1.1], stars: 0, cover: 0.46,
  },
  {
    hour: 18.9, ink: CREAM_INK, sun: [-0.62, 0.52, 0.58], key: [1.25, 0.78, 0.86], sky: [0.42, 0.42, 0.72],
    ground: [0.17, 0.13, 0.19], rim: [1.3, 0.55, 0.55], fill: [0.16, 0.12, 0.09], haze: [0.42, 0.25, 0.35], top: unit('#2F4483'),
    mid: unit('#8D77AE'), low: unit('#F59E88'), cloud: unit('#F4A79A'), dark: unit('#5F568F'),
    orb: [-1.2, 0.25, 0, 0.9], stars: 0.15, cover: 0.46,
  },
  {
    hour: 20.4, ink: NIGHT_INK, sun: [-0.35, 0.8, 0.48], key: [0.46, 0.58, 0.98], sky: [0.17, 0.23, 0.45],
    ground: [0.05, 0.08, 0.14], rim: [0.38, 0.5, 0.88], fill: [0.5, 0.38, 0.28], haze: [0.04, 0.07, 0.16], top: unit('#0D1A40'),
    mid: unit('#22386E'), low: unit('#4C6197'), cloud: unit('#52699F'), dark: unit('#1F3060'),
    orb: [-0.95, 1.8, 0.15, 0.5], stars: 1, cover: 0.52,
  },
  { ...MIDNIGHT, hour: 24 },
]

const COLORS = ['sun', 'key', 'sky', 'ground', 'rim', 'fill', 'haze', 'top', 'mid', 'low', 'cloud', 'dark'] as const
const luma = (c: Vec3) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11

/** The light at an hour of the day. Gloom, 0 to 1, clouds it over. */
export function lightAt(hour: number, gloom = 0): Light {
  const at = ((hour % 24) + 24) % 24
  const i = Math.max(0, KEYS.findIndex((k, j) => at >= k.hour && at < (KEYS[j + 1]?.hour ?? 25)))
  const a = KEYS[i]
  const b = KEYS[Math.min(KEYS.length - 1, i + 1)]
  const q = clamp((at - a.hour) / (b.hour - a.hour || 1))
  const t = q * q * (3 - 2 * q)
  const light: Light = {
    ...a,
    gloom,
    ink: gloom > 0.55 ? CREAM_INK : t < 0.5 ? a.ink : b.ink,
    orb: a.orb.map((v, k) => lerp(v, b.orb[k], t)) as Vec4,
    stars: lerp(a.stars, b.stars, t),
    cover: lerp(a.cover, b.cover, t),
  }
  for (const k of COLORS) light[k] = a[k].map((v, j) => lerp(v, b[k][j], t)) as Vec3
  const n = Math.hypot(...light.sun)
  light.sun = light.sun.map((v) => v / n) as Vec3
  if (gloom) {
    const dull = (c: Vec3, gray: number, dim: number) =>
      c.map((v) => (v + (luma(c) - v) * gray * gloom) * (1 - dim * gloom)) as Vec3
    light.key = dull(light.key, 0.6, 0.52)
    light.rim = dull(light.rim, 0.6, 0.6)
    light.sky = dull(light.sky, 0.5, 0.12)
    light.haze = dull(light.haze, 0.75, 0.22)
    light.top = dull(light.top, 0.72, 0.38)
    light.dark = dull(light.dark, 0.72, 0.38)
    light.mid = dull(light.mid, 0.72, 0.32)
    light.low = dull(light.low, 0.72, 0.2)
    light.cloud = dull(light.cloud, 0.72, 0.2)
  }
  return light
}
