export type Vec3 = [number, number, number]
export type Vec4 = [number, number, number, number]
/** A 4 × 4 matrix, column major. */
export type Mat4 = number[]

export const TAU = Math.PI * 2

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Hermite step from `a` to `b`. */
export const smooth = (a: number, b: number, x: number) => {
  const q = clamp((x - a) / (b - a))
  return q * q * (3 - 2 * q)
}
/** Eases in with a small overshoot. */
export const back = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2
export const mix3 = (a: readonly number[], b: readonly number[], t: number): Vec3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
]

export function random(seed: number): () => number {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

/* ── Color ───────────────────────────────────────────────────── */

/** `#rrggbb` as 0 to 255. */
export const rgb = (hex: string): Vec3 => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Vec3
/** `#rrggbb` as 0 to 1. */
export const unit = (hex: string): Vec3 => rgb(hex).map((v) => v / 255) as Vec3
export const hexOf = (color: readonly number[]) =>
  `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
/** Toward white above zero, toward black below it. */
export function shade(hex: string, k: number): string {
  const to = k > 0 ? 255 : 0
  return hexOf(rgb(hex).map((v) => lerp(v, to, Math.abs(k))))
}

/* ── Vectors and matrices ────────────────────────────────────── */

export function norm(v: readonly number[]): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
export const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function mul(a: Mat4, b: Mat4): Mat4 {
  const o: Mat4 = new Array<number>(16)
  for (let c = 0; c < 16; c += 4) {
    for (let r = 0; r < 4; r++) {
      o[c + r] = a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3]
    }
  }
  return o
}
export const move = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
export const size = (x: number, y = x, z = x): Mat4 => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]
/** Rotates about z, then x, then y. */
export function turn(x: number, y: number, z: number): Mat4 {
  const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]
  return mul(
    [c, 0, -d, 0, 0, 1, 0, 0, d, 0, c, 0, 0, 0, 0, 1],
    mul([1, 0, 0, 0, 0, a, b, 0, 0, -b, a, 0, 0, 0, 0, 1], [e, f, 0, 0, -f, e, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  )
}
export const all = (...m: Mat4[]): Mat4 => m.reduce(mul)
export const apply = (m: Mat4, x: number, y: number, z = 0): Vec3 => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
]

/* ── Springs ─────────────────────────────────────────────────── */

export class Spring {
  v: number
  to: number
  speed = 0
  readonly k: number
  readonly c: number

  constructor(v: number, k = 170, c = 22) {
    this.v = this.to = v
    this.k = k
    this.c = c
  }

  step(dt: number) {
    const n = Math.max(1, Math.ceil(dt / 0.008))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      this.speed += (this.k * (this.to - this.v) - this.c * this.speed) * h
      this.v += this.speed * h
    }
  }

  settle() {
    this.v = this.to
    this.speed = 0
  }
}
