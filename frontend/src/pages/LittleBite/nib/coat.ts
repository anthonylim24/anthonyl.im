import { clamp, norm, rgb, type Vec3 } from './math'

/** The fur a food grows. The order is the shader's. */
export type FurKind = 'plant' | 'silk' | 'curl' | 'sleek' | 'fluff'
const FUR_INDEX: Record<FurKind, number> = { plant: 1, silk: 2, curl: 3, sleek: 4, fluff: 5 }

/** One thing eaten, as the coat sees it. */
export interface Morsel {
  id: string
  /** The food's own color. */
  coat: string
  fur: FurKind
  kcal: number
}

export interface Patch {
  id: string
  kind: number
  color: Vec3
  weight: number
  /** Where on the body it settles, on the right-hand side; the left mirrors it. */
  d: Vec3
  r: number
  /** Counts up for each new marking, so a hair can tell when its food changes. */
  serial: number
}

export type Pigments = [Vec3, Vec3, Vec3]

/** Fur never takes a food's full brightness. It settles into the range that dyed wool and real pelts have. */
export function pigment(hex: string): Vec3 {
  const c = rgb(hex)
  const max = Math.max(...c)
  const min = Math.min(...c)
  const s = max ? (max - min) / max : 0
  const green = c[1] === max && c[1] - Math.max(c[0], c[2]) > 8
  const S = Math.min(s * 0.8, green ? 0.46 : 0.62)
  const V = clamp(max / 255, 0.34, 0.9) * (green ? 0.82 : 1)
  return c.map((v) => Math.round(255 * V * (1 - S * (s ? (max - v) / (max - min) : 0)))) as Vec3
}

/* Markings mirror like a real animal's. The first foods take the places that define a face and coat; later ones fill in. */
const PLACES = [
  [0.25, 0.95, 0.1], [0.8, 0.35, 0.35], [0.95, -0.35, 0.1], [0.5, 0.5, -0.75], [0.5, 0.42, 0.72],
  [0.62, -0.72, 0.4], [0.72, 0, 0.66], [0, 0.8, 0.6], [0.8, -0.5, -0.4], [0.85, 0.3, -0.4],
].map(norm)

function place(i: number): Vec3 {
  if (i < PLACES.length) return PLACES[i]
  const y = 1 - 2 * ((0.37 + i * 0.7548776662) % 1)
  const a = ((0.2 + i * 0.569840291) % 1) * Math.PI
  const q = Math.sqrt(1 - y * y)
  return [Math.abs(Math.sin(a)) * q, y, Math.cos(a) * q]
}

const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const saturation = (c: Vec3) => (Math.max(...c) - Math.min(...c)) / 255
const NO_COAT: Vec3 = [241, 228, 207]

/** What one creature is wearing, from everything it has eaten this week. */
export class Coat {
  patches: Patch[] = []
  pigments: Pigments = [NO_COAT, NO_COAT, NO_COAT]
  /** Goes up whenever the coat changes. */
  version = 0
  /** Whether the last change grows in, rather than being there at once. */
  growing = false
  private serial = 0

  wear(food: readonly Morsel[], growing: boolean) {
    const old = new Map(this.patches.map((p) => [p.id, p]))
    const k = clamp(1.3 - food.length * 0.016, 0.66, 1.2)
    /* The first few foods have a whole creature to cover, so each reaches further. */
    const few = 1 + Math.max(0, 5 - food.length) * 0.22
    this.patches = food.slice(-64).map((f, i) => {
      const r = clamp((0.3 + Math.sqrt(f.kcal) * 0.0165) * k, 0.3, 0.86) * few
      const kept = old.get(f.id)
      if (kept) return { ...kept, r }
      return { id: f.id, kind: FUR_INDEX[f.fur], color: pigment(f.coat), weight: Math.sqrt(f.kcal) + 6, d: place(i), r, serial: ++this.serial }
    })
    this.pigments = blend(this.patches)
    this.growing = growing
    this.version++
  }

  patch(id: string) {
    return this.patches.find((p) => p.id === id)
  }

  /** The two markings nearest a direction, and how evenly it sits between them. */
  near(d: readonly number[], wobble = 0): [Patch | null, Patch | null, number] {
    const x = Math.abs(d[0])
    let a: Patch | null = null
    let b: Patch | null = null
    let first = 1
    let second = 9
    for (const p of this.patches) {
      const k = Math.sqrt(Math.max(0, 2 - 2 * (p.d[0] * x + p.d[1] * d[1] + p.d[2] * d[2]))) / p.r + wobble
      if (k < first) {
        b = a
        second = first
        first = k
        a = p
      } else if (k < second) {
        second = k
        b = k < 1 ? p : null
      }
    }
    return [a, b, clamp(0.5 - (second - first) * 1.5, 0, 0.5)]
  }
}

/**
 * A week settles into three pigments, the way real coats do: one that covers most of the body, one for the saddle, mask
 * edge and rings, and one bright accent.
 */
function blend(patches: readonly Patch[]): Pigments {
  const choose = (score: (c: Vec3) => number, not: readonly [Vec3, number][]): Vec3 | null => {
    let best: Vec3 | null = null
    let most = 0
    for (const a of patches) {
      if (not.some(([c, d]) => far(a.color, c) < d)) continue
      const near = patches.filter((b) => far(a.color, b.color) < 58)
      const weight = near.reduce((n, b) => n + b.weight, 0)
      if (weight * score(a.color) <= most) continue
      most = weight * score(a.color)
      best = [0, 1, 2].map((i) => near.reduce((n, b) => n + b.color[i] * b.weight, 0) / weight) as Vec3
    }
    return best
  }
  const main = choose((c) => 0.35 + saturation(c), []) ?? NO_COAT
  const second = choose((c) => 0.3 + saturation(c), [[main, 95]]) ?? (main.map((v) => v * 0.62) as Vec3)
  const accent =
    choose((c) => 0.05 + saturation(c) ** 2, [[main, 90], [second, 80]]) ??
    (main.map((v, i) => [250, 214, 120][i] * 0.7 + v * 0.3) as Vec3)
  return [main, second, accent]
}

