import { withViteBase } from '@/lib/routerBasename'
import manifest from './stickers.manifest.json'

/*
 * The typed face of the manifest the bake script writes (frontend/scripts/littlebite/bake_stickers.py).
 * Files live under public/littlebite/stickers/{id}/: face-{W}.{avif,webp}, lift-{W/2}.webp and one
 * face-{smallest W}.png, where W is the die-cut's long edge. A file is its die-cut box plus `pad`
 * of the file on each side.
 */

export type Meal = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack'

export type FoodId =
  | 'croissant'
  | 'latte'
  | 'pancake'
  | 'scrambled-eggs'
  | 'bacon'
  | 'chicken-curry'
  | 'rice'
  | 'beef-noodle-soup'
  | 'cupcake'
export type StreakId = 'streak-3' | 'streak-7' | 'streak-14' | 'streak-30' | 'streak-100' | 'streak-365'
export type StickerId = FoodId | StreakId

export interface StickerMeta {
  id: StickerId
  name: string
  /** Die-cut box in px at the largest baked width (no padding). Only the ratio is relied on. */
  w: number
  h: number
  /** Padding as a fraction of the file, on each side (0.10). */
  pad: number
  /** Baked widths available: the die-cut's long edge in px. */
  widths: number[]
  /** SVG path `d` of the kiss-cut outline, in a 0..1 by 0..(h/w) box. */
  outline: string
  /** Resting degrees. */
  tilt: number
  kcal?: number
  protein?: number
  carbs?: number
  fat?: number
  meal?: Meal
}

export const FOOD_IDS: readonly FoodId[] = [
  'croissant',
  'latte',
  'pancake',
  'scrambled-eggs',
  'bacon',
  'chicken-curry',
  'rice',
  'beef-noodle-soup',
  'cupcake',
]
export const STREAK_IDS: readonly StreakId[] = [
  'streak-3',
  'streak-7',
  'streak-14',
  'streak-30',
  'streak-100',
  'streak-365',
]

interface Manifest {
  avif?: boolean
  png?: boolean
  stickers: Record<string, Omit<StickerMeta, 'id' | 'meal'> & { id: string; meal?: string }>
}
const MANIFEST: Manifest = manifest

export const STICKERS = MANIFEST.stickers as Record<StickerId, StickerMeta>

/** Whether the bake wrote AVIF faces (Pillow's AVIF plugin was present) and a PNG of the smallest. */
export const STICKER_FORMATS = { avif: MANIFEST.avif === true, png: MANIFEST.png !== false } as const

/** Root of the generated assets, through the asset base so PR previews resolve. */
export const LB_ASSETS = '/littlebite'
export function lbAsset(path: string): string {
  return withViteBase(`${LB_ASSETS}/${path.replace(/^\/+/, '')}`)
}

/** Width over height of the die-cut box. */
export function stickerAspect(id: StickerId): number {
  const meta = STICKERS[id]
  return meta.w / meta.h
}

/** The padded file overflows its die-cut box by this fraction of the box on each side: pad / (1 - 2 pad). */
export function stickerBleed(id: StickerId): number {
  const { pad } = STICKERS[id]
  return pad / (1 - 2 * pad)
}

/** Pixel width of the padded file whose die-cut long edge is `edge`. */
function fileWidth(meta: StickerMeta, edge: number): number {
  const dieWidth = meta.w >= meta.h ? edge : (edge * meta.w) / meta.h
  return Math.max(1, Math.round(dieWidth / (1 - 2 * meta.pad)))
}

/**
 * `srcset` strings for one layer of a sticker, by format. `sizes` are the widths in the set, as
 * the pixel widths of the padded files (what the `w` descriptors say). Use with
 * `sizes="<CSS width of the die-cut box> * (1 + 2 * stickerBleed(id))"`.
 */
export function stickerSrcSet(
  id: StickerId,
  layer: 'face' | 'lift',
): { avif?: string; webp: string; png?: string; sizes: number[] } {
  const meta = STICKERS[id]
  const edges = [...meta.widths].sort((a, b) => a - b)
  const dir = `stickers/${id}`
  if (layer === 'lift') {
    // Saved at half resolution: lift-{W/2}.webp.
    const halves = edges.map((edge) => Math.round(edge / 2))
    const sizes = halves.map((half) => fileWidth(meta, half))
    return {
      webp: halves.map((half, i) => `${lbAsset(`${dir}/lift-${half}.webp`)} ${sizes[i]}w`).join(', '),
      sizes,
    }
  }
  const sizes = edges.map((edge) => fileWidth(meta, edge))
  const set = (ext: string) => edges.map((edge, i) => `${lbAsset(`${dir}/face-${edge}.${ext}`)} ${sizes[i]}w`).join(', ')
  return {
    ...(STICKER_FORMATS.avif ? { avif: set('avif') } : {}),
    webp: set('webp'),
    ...(STICKER_FORMATS.png ? { png: lbAsset(`${dir}/face-${edges[0]}.png`) } : {}),
    sizes,
  }
}

/** The smallest file of a layer, for an `<img src>` fallback. */
export function stickerFallbackSrc(id: StickerId, layer: 'face' | 'lift'): string {
  const meta = STICKERS[id]
  const edge = Math.min(...meta.widths)
  if (layer === 'lift') return lbAsset(`stickers/${id}/lift-${Math.round(edge / 2)}.webp`)
  return lbAsset(`stickers/${id}/face-${edge}.${STICKER_FORMATS.png ? 'png' : 'webp'}`)
}

/** Size carries meaning: the side of the square a food of `kcal` covers. base * clamp(sqrt(kcal / 250), 0.8, 1.25). */
export function stickerSide(kcal: number, base: number): number {
  return base * Math.min(1.25, Math.max(0.8, Math.sqrt(kcal / 250)))
}

/**
 * The die-cut's width as a multiple of `base`, for a sticker whose area follows its kilocalories
 * and is laid out in the food's own aspect: `width = base * stickerScale(id)`.
 * Works with CSS lengths too: `calc(var(--base) * ${stickerScale(id)})`.
 */
export function stickerScale(id: StickerId): number {
  const meta = STICKERS[id]
  const side = stickerSide(meta.kcal ?? 250, 1)
  return Math.round(side * Math.sqrt(meta.w / meta.h) * 1000) / 1000
}
