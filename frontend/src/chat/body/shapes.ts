/**
 * The five jellies' bodies as signed distances, in the units the shaders draw (feet at y = 0, about 1.7
 * tall). `render/worlds/*.wgsl` holds the same formulas for the GPU: change one, change the other. These
 * build the soft lattice (`lattice.ts`), the fallback mesh and the picking shape, always in the rest pose
 * (arms down, no sway).
 */
import type { Vec3 } from '../../three/jelly'
import { CHARACTERS, type CharacterId } from './ids'

export { CHARACTERS, type CharacterId }
type Sdf = (x: number, y: number, z: number) => number

export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k)
const sat = (x: number) => Math.min(1, Math.max(0, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smoothstep = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const ball = (x: number, y: number, z: number, c: Vec3, r: number) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r
const egg = (x: number, y: number, z: number, c: Vec3, r: Vec3) => {
  const qx = (x - c[0]) / r[0]
  const qy = (y - c[1]) / r[1]
  const qz = (z - c[2]) / r[2]
  const a = Math.hypot(qx, qy, qz)
  return (a * (a - 1)) / Math.max(Math.hypot(qx / r[0], qy / r[1], qz / r[2]), 1e-4)
}
const stick = (x: number, y: number, z: number, a: Vec3, b: Vec3, ra: number, rb: number) => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const h = sat(((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz))
  return Math.hypot(x - a[0] - dx * h, y - a[1] - dy * h, z - a[2] - dz * h) - mix(ra, rb, h)
}

const mochi: Sdf = (x, y, z) => {
  const mx = Math.abs(x)
  let d = egg(x, y, z, [0, 0.7, 0], [0.9, 0.68, 0.86])
  d = smin(d, egg(mx, y, z, [0.42, 0.42, 0.16], [0.55, 0.42, 0.62]), 0.3)
  const cx = x + 0.02
  const cy = y - 1.32
  d = smin(d, stick(cx, cy, z, [0, -0.04, 0], [0, 0.14, 0], 0.17, 0.12), 0.2)
  d = smin(d, stick(cx, cy, z, [0, 0.14, 0], [0.1, 0.27, 0], 0.12, 0.1), 0.06)
  d = smin(d, stick(cx, cy, z, [0.1, 0.27, 0], [0.24, 0.27, 0.02], 0.1, 0.075), 0.06)
  d = smax(d, -y + 0.02, 0.22)
  d = smin(d, egg(mx, y, z, [0.34, 0.1, 0.7], [0.19, 0.115, 0.22]), 0.09)
  return smin(d, stick(mx, y, z, [0.84, 0.46, 0.36], [0.99, 0.43, 0.5], 0.13, 0.13), 0.08)
}

const soda: Sdf = (x, y, z) => {
  const mx = Math.abs(x)
  let d = egg(x, y, z, [0, 0.66, 0], [0.86, 0.68, 0.8])
  d = smin(d, stick(x, y, z, [0, 1.05, 0], [0.02, 1.5, 0], 0.4, 0.14), 0.36)
  d = smin(d, stick(x, y, z, [0.02, 1.5, 0], [0.17, 1.76, 0], 0.13, 0.065), 0.12)
  d = smin(d, ball(x, y, z, [0.22, 1.8, 0], 0.075), 0.07)
  d = smax(d, -y + 0.005, 0.11)
  return smin(d, stick(mx, y, z, [0.74, 0.5, 0.26], [0.9, 0.46, 0.36], 0.105, 0.105), 0.08)
}

const mold = (x: number, y: number, z: number, grow: number) => {
  const a = Math.atan2(x, z)
  const t = sat((y - 0.12) / 1.1)
  const front = smoothstep(0.95, 1.5, Math.abs(a))
  const r = mix(0.99, 0.74, t * t * 0.55 + t * 0.45) + 0.035 * Math.cos(a * 14) * mix(0.12, 1, front) * (1 - 0.4 * t)
  const dx = Math.hypot(x, z) - r + 0.2
  const dy = Math.abs(y - 0.62) - 0.6 + 0.2
  return (Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 0.2 - grow) * 0.86
}
const drip = (a: number) => 1 - 0.1 * Math.sin(a * 3 + 0.6) - 0.085 * Math.sin(a * 5 + 2) - 0.04 * Math.sin(a * 9)
const flan: Sdf = (x, y, z) => {
  const mx = Math.abs(x)
  let d = smin(mold(x, y, z, 0), smax(mold(x, y, z, 0.036), drip(Math.atan2(x, z)) - y, 0.05), 0.02)
  d = smin(d, stick(mx, y, z, [0.84, 0.48, 0.32], [0.99, 0.44, 0.42], 0.115, 0.115), 0.08)
  return smin(d, egg(mx, y, z, [0.32, 0.09, 0.86], [0.16, 0.1, 0.17]), 0.08)
}

const cub: Sdf = (x, y, z) => {
  const mx = Math.abs(x)
  let d = egg(x, y, z, [0, 0.99, 0], [0.74, 0.585, 0.64])
  d = smin(d, egg(mx, y, z, [0.3, 0.86, 0.14], [0.4, 0.36, 0.46]), 0.2)
  const b = smin(egg(x, y, z, [0, 0.36, 0], [0.56, 0.42, 0.52]), egg(x, y, z, [0, 0.32, 0.2], [0.42, 0.33, 0.4]), 0.12)
  d = smin(d, b, 0.15)
  const ex = mx - 0.5
  const ey = y - 1.49
  const ez = z + 0.03
  const ear = smax(egg(ex, ey, ez, [0, 0, 0], [0.225, 0.225, 0.13]), -egg(ex, ey, ez, [0, 0.01, 0.17], [0.135, 0.135, 0.12]), 0.05)
  d = smin(d, ear, 0.09)
  d = smin(d, stick(mx, y, z, [0.33, 0.17, 0.25], [0.43, 0.165, 0.68], 0.17, 0.165), 0.09)
  d = smin(d, stick(mx, y, z, [0.44, 0.58, 0.12], [0.5, 0.42, 0.5], 0.135, 0.125), 0.08)
  d = smin(d, ball(x, y, z, [0, 0.3, -0.56], 0.16), 0.08)
  d = smin(d, egg(x, y, z, [0, 0.865, 0.57], [0.215, 0.145, 0.13]), 0.11)
  return smax(d, -y + 0.01, 0.08)
}

const moon: Sdf = (x, y, z) => {
  const a = Math.atan2(x, z)
  let d = egg(x, y, z, [0, 1.12, 0], [0.95, 0.72, 0.92])
  d = smax(d, 0.86 - 0.075 * Math.abs(Math.cos(a * 5)) - y, 0.1)
  d = smax(d, -egg(x, y, z, [0, 0.76, 0], [0.7, 0.27, 0.68]), 0.1)
  for (let f = 0; f < 5; f++) {
    const g = f * 1.2566 + 0.63
    const r = 0.4 * (1 + 0.25 * sat(0.7 - y))
    const w = mix(0.07, 0.115, sat((y - 0.12) / 0.75)) * (1 + 0.1 * Math.sin(y * 11 + f * 2))
    const len = Math.max(0.2 + 0.1 * Math.sin(f * 2.6) - y, y - 0.95, 0)
    d = smin(d, (Math.hypot(x - Math.sin(g) * r, z - Math.cos(g) * r, len) - w) * 0.62, 0.12)
  }
  return smin(d, stick(Math.abs(x), y, z, [0.82, 1, 0.36], [0.98, 0.95, 0.46], 0.095, 0.095), 0.07)
}

export type Shape = {
  sdf: Sdf
  /** Top of the body (hats rest here), and the box that holds all of it. */
  top: number
  lo: Vec3
  hi: Vec3
  /** The face: the center its angles turn about, and how far out its skin sits. Eye, mouth: yaw, pitch. */
  face: { y: number; r: number; eye: [number, number]; mouth: number }
  /** Where a hat sits, and what stands up off the head: it whips, wilts in a sulk and perks up in a fright. */
  hat: number
  crown: readonly Vec3[]
  /** Slim parts the lattice grid would miss: each gets a node of its own, so it whips and trails. */
  tips: readonly Vec3[]
}

export const SHAPES: Record<CharacterId, Shape> = {
  mochi: {
    sdf: mochi, top: 1.66, hat: 1.34, crown: [[0.2, 1.59, 0.02]], lo: [-1.16, 0, -0.92], hi: [1.16, 1.72, 0.96],
    face: { y: 0.56, r: 0.98, eye: [0.375, 0.075], mouth: -0.055 },
    tips: [[-0.02, 1.4, 0], [0.04, 1.52, 0], [0.2, 1.59, 0.02], [0.96, 0.44, 0.47], [-0.96, 0.44, 0.47], [0.34, 0.08, 0.84], [-0.34, 0.08, 0.84]],
  },
  soda: {
    sdf: soda, top: 1.86, hat: 1.36, crown: [[0.2, 1.76, 0]], lo: [-1.04, 0, -0.86], hi: [1.04, 1.9, 0.86],
    face: { y: 0.62, r: 0.84, eye: [0.285, 0.035], mouth: -0.055 },
    tips: [[0.02, 1.36, 0], [0.04, 1.56, 0], [0.14, 1.72, 0], [0.22, 1.8, 0], [0.88, 0.46, 0.35], [-0.88, 0.46, 0.35]],
  },
  flan: {
    sdf: flan, top: 1.22, hat: 1.18, crown: [[0, 1.2, 0]], lo: [-1.14, 0, -1.1], hi: [1.14, 1.3, 1.1],
    face: { y: 0.62, r: 0.92, eye: [0.31, 0.015], mouth: -0.075 },
    tips: [[0.97, 0.44, 0.41], [-0.97, 0.44, 0.41], [0.32, 0.08, 0.96], [-0.32, 0.08, 0.96]],
  },
  cub: {
    sdf: cub, top: 1.55, hat: 1.54, crown: [[0.58, 1.6, -0.03], [-0.58, 1.6, -0.03]], lo: [-0.82, 0, -0.78], hi: [0.82, 1.76, 0.92],
    face: { y: 1, r: 0.7, eye: [0.285, 0.045], mouth: -0.125 },
    tips: [[0.52, 1.52, -0.04], [-0.52, 1.52, -0.04], [0.6, 1.62, -0.04], [-0.6, 1.62, -0.04], [0.5, 0.42, 0.52], [-0.5, 0.42, 0.52], [0.43, 0.16, 0.74], [-0.43, 0.16, 0.74], [0, 0.3, -0.66]],
  },
  moon: {
    sdf: moon, top: 1.83, hat: 1.8, crown: [[0, 1.82, 0]], lo: [-1.12, 0, -1], hi: [1.12, 1.88, 1],
    face: { y: 1.22, r: 0.88, eye: [0.315, -0.02], mouth: -0.115 },
    tips: [0, 1, 2, 3, 4].flatMap((f): Vec3[] =>
      [0.24, 0.5, 0.72].map((y) => {
        const r = 0.4 * (1 + 0.25 * Math.max(0, 0.7 - y))
        const g = f * 1.2566 + 0.63
        return [Math.sin(g) * r, y, Math.cos(g) * r]
      }),
    ).concat([[0.95, 0.96, 0.44], [-0.95, 0.96, 0.44]]),
  },
}

/** The outward normal of `sdf` at a point. */
export function sdfNormal(sdf: Sdf, p: Vec3, e = 0.004): Vec3 {
  const x = sdf(p[0] + e, p[1], p[2]) - sdf(p[0] - e, p[1], p[2])
  const y = sdf(p[0], p[1] + e, p[2]) - sdf(p[0], p[1] - e, p[2])
  const z = sdf(p[0], p[1], p[2] + e) - sdf(p[0], p[1], p[2] - e)
  const l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}

/** Slide a point near the skin onto it. */
export function toSkin(sdf: Sdf, p: Vec3): Vec3 {
  const out: Vec3 = [...p]
  for (let i = 0; i < 8; i++) {
    const d = sdf(out[0], out[1], out[2])
    if (Math.abs(d) < 1e-3) break
    const n = sdfNormal(sdf, out)
    for (let k = 0; k < 3; k++) out[k] -= n[k] * d * 0.9
  }
  return out
}

/** The skin where the face looks out at `yaw`, `pitch` (radians) from its center: eyes, mouth, nose. */
export function facePoint(shape: Shape, yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch)
  const d: Vec3 = [Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c]
  let t = 1.6
  for (let i = 0; i < 64; i++) {
    const s = shape.sdf(d[0] * t, shape.face.y + d[1] * t, d[2] * t)
    if (s < 1e-3) break
    t -= s * 0.7
  }
  return [d[0] * t, shape.face.y + d[1] * t, d[2] * t]
}
