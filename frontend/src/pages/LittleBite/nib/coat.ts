import { OLD_PLEATS, PLEATS } from './body'
import { clamp, rgb, type Vec3 } from './math'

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

export interface Dye {
  id: string
  kind: number
  color: Vec3
  weight: number
  /** Counts up for each food, so a hair can tell when its own changes. */
  serial: number
}

/** The coat's three colors: the body, the topknot, and the stripe between them. */
export type Pigments = [Vec3, Vec3, Vec3]

/** A food's color as wool takes it: a little softer, and never so dark or bright that the pile stops reading. */
export function pigment(hex: string): Vec3 {
  const c = rgb(hex)
  const max = Math.max(...c)
  const min = Math.min(...c)
  const s = max ? (max - min) / max : 0
  const S = Math.min(s * 0.94, 0.76)
  const V = clamp(max / 255, 0.44, 0.95)
  return c.map((v) => Math.round(255 * V * (1 - S * (s ? (max - v) / (max - min) : 0)))) as Vec3
}

/** Pleats in the order foods claim them: the front one first, then out to either side. */
const ranks = (pleats: number) => Array.from({ length: pleats }, (_, i) => {
  const from = i > pleats / 2 ? i - pleats : i
  return from > 0 ? from * 2 - 1 : -from * 2
})
const [RANK, OLD_RANK] = [ranks(PLEATS), ranks(OLD_PLEATS)]
/** Which of the foods a pleat wears. The first food has them all, and each one after claims its share for good. */
export function wears(pleat: number, foods: number, pleats = PLEATS): number {
  const rank = (pleats === PLEATS ? RANK : OLD_RANK)[((Math.round(pleat) % pleats) + pleats) % pleats]
  for (let j = foods - 1; j > 0; j--) {
    const of = j < pleats ? 2 ** (Math.floor(Math.log2(j)) + 1) : pleats
    if (rank % of === j % of) return j
  }
  return 0
}

const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const saturation = (c: Vec3) => (Math.max(...c) - Math.min(...c)) / 255
/** What it is before it has eaten anything: marigold, with a coral topknot. */
const OWN: Pigments = [rgb('#F58B3F'), rgb('#EF6147'), rgb('#F1803F')]

/** What one creature is wearing, from everything it has eaten this week. */
export class Coat {
  dyes: Dye[] = []
  pigments: Pigments = OWN
  /** Goes up whenever the coat changes. */
  version = 0
  /** Whether the last change runs down from the topknot, rather than being there at once. */
  growing = false
  private serial = 0

  wear(food: readonly Morsel[], growing: boolean) {
    const old = new Map(this.dyes.map((p) => [p.id, p]))
    this.dyes = food.slice(-64).map((f) => old.get(f.id) ?? { id: f.id, kind: FUR_INDEX[f.fur], color: pigment(f.coat), weight: Math.sqrt(f.kcal) + 6, serial: ++this.serial })
    this.pigments = this.dyes.length ? blend(this.dyes) : OWN
    this.growing = growing
    this.version++
  }

  /** The food a pleat is dyed with, or null on a coat of its own. */
  on(pleat: number, pleats = PLEATS): Dye | null {
    return this.dyes[wears(pleat, this.dyes.length, pleats)] ?? null
  }
}

/** The same color with more dye in it, and with less. */
const deepen = (c: Vec3): Vec3 => {
  const max = Math.max(...c)
  return c.map((v) => clamp(Math.round((v - (max - v) * 0.3) * 0.62), 0, 255)) as Vec3
}
const thin = (c: Vec3): Vec3 => c.map((v, i) => Math.round(v + ([255, 236, 176][i] - v) * 0.1)) as Vec3

/**
 * A week settles into three colors: the one there is most of, a second or a deeper cut of the first for the topknot, and one
 * bright accent.
 */
function blend(patches: readonly Dye[]): Pigments {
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
  const main = choose((c) => 0.35 + saturation(c), []) ?? OWN[0]
  const second = choose((c) => 0.3 + saturation(c), [[main, 95]]) ?? deepen(main)
  const accent =
    choose((c) => 0.05 + saturation(c) ** 2, [[main, 90], [second, 80]]) ??
    (main.map((v, i) => (v + second[i]) / 2) as Vec3)
  return [patches.length === 1 ? thin(main) : main, second, accent]
}

