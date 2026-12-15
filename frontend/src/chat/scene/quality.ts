/**
 * How good Lim's stage looks, and how Auto keeps it smooth.
 *
 * The visitor picks Auto, High or Low. That resolves to a tier: the toon look (the unlit gel, also
 * the rollback path) or the lit look at one of three post rungs. The look is fixed when the scene is
 * built, so changing it rebuilds the scene; the rung changes live.
 *
 * Auto sheds in this order while frames fall behind: reflections, then ambient occlusion,
 * then (in the stage) resolution, down to a pixel ratio of 1, and below it to `SOFTEST_DPR` once
 * frames take over `GIVE_UP_MS`; only when the stage is still that slow there does it give up the
 * lit look, which would change how Lim is drawn mid-visit (ink outlines, the toon gel). It acts on a second slow window in a row (on the first when
 * frames crawl), never in the first seconds (shader compiles and model downloads stall those).
 * Where it settles is remembered on this device: a lit rung for a week, the toon look for a day.
 */

export type Graphics = 'auto' | 'high' | 'low'

/** Post rungs of the lit look, cheapest first. */
const RUNGS = ['lit', 'ao', 'ssr'] as const
export type Rung = (typeof RUNGS)[number]

export type Tier = { look: 'toon' } | { look: 'lit'; rung: Rung }

/**
 * `still` is reduced motion: frames render on demand, so nothing that accumulates over frames runs.
 * `phone` is a coarse pointer on a small screen (`isMobile`): Auto starts it on `lit`, and never above `ao`.
 */
type Device = { webgpu: boolean; still: boolean; phone: boolean }

/** A window of frames the stage judged slow, and where its pixel ratio stands. */
type Slow = { median: number; dpr: number; floor: number }

const TOON: Tier = { look: 'toon' }
const lit = (rung: Rung): Tier => ({ look: 'lit', rung })

/** Frames this slow (about 33 fps) at the lowest pixel ratio and the cheapest rung give up the lit look. */
export const GIVE_UP_MS = 30
/**
 * The lowest pixel ratio the lit look falls to before Auto gives it up. Under SwiftShader (still, 5
 * interleaved runs) the lit look at 0.6 costs 1.03× what the toon look does at 1 by day and 1.19×
 * with toys; at 1 it costs 1.9 to 2.2×.
 */
export const SOFTEST_DPR = 0.6
/** Frames this slow (under about 17 fps) no screen-space pass can be worth: Auto drops them all at once. */
export const CRAWL_MS = 60
const DAY_MS = 24 * 3600 * 1000
const BUSY_MS = 16
/** Seconds of a fresh scene that never count as slow, and how close two slow windows must be to count as a row. */
export const GRACE_MS = 5000
const ROW_MS = 3000
const GRAPHICS_KEY = 'lim-graphics'
const FIT_KEY = 'lim-graphics-fit'

export function startTier(graphics: Graphics, device: Device, fit: Tier | null): Tier {
  if (graphics === 'low') return TOON
  const auto = graphics === 'auto' ? (fit ?? lit(device.phone ? 'lit' : 'ssr')) : lit('ssr')
  // A fit remembered from before phones were held to `ao` comes down to it.
  const want = graphics === 'auto' && device.phone && auto.look === 'lit' && auto.rung === 'ssr' ? lit('ao') : auto
  // Screen-space passes are WebGPU only and temporal; the WebGL2 fallback and reduced motion keep the lit materials alone.
  return want.look === 'lit' && (!device.webgpu || device.still) ? lit('lit') : want
}

/** Slow windows so far in a row, and when the last one came. */
export type Strikes = { count: number; at: number }

/**
 * Whether this slow window, at `now` in a scene that started at `start`, is the one Auto acts on.
 * A window is about 90 frames, so on a very slow device the next one comes long after `ROW_MS`.
 */
export function strike(prev: Strikes, now: number, start: number, median: number): { strikes: Strikes; act: boolean } {
  if (now - start < GRACE_MS) return { strikes: { count: 0, at: now }, act: false }
  const count = now - prev.at < Math.max(ROW_MS, median * 120) ? prev.count + 1 : 1
  // A whole window's median this slow is no passing stall.
  return count >= 2 || median > CRAWL_MS ? { strikes: { count: 0, at: now }, act: true } : { strikes: { count, at: now }, act: false }
}

/**
 * Whether a slow window is the stage's own doing: its work (CPU or GPU, whichever takes longer) cannot
 * fit a 60 fps frame, or fills most of the interval. A browser capping frames at 30 Hz (Low Power Mode,
 * Energy Saver) gives long intervals with little work, and nothing given up would bring them back.
 */
export function ours(work: number, interval: number) {
  return work > Math.min(BUSY_MS, interval * 0.5)
}

/** The middle of a window of frame costs; 0 for none (the WebGL2 fallback reports no GPU time). */
export function median(xs: readonly number[]) {
  if (!xs.length) return 0
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

/** Auto's answer to a slow window: the tier to run next. The same tier means "let the stage lower its resolution". */
export function shed(tier: Tier, slow: Slow): Tier {
  if (tier.look === 'toon') return tier
  const i = RUNGS.indexOf(tier.rung)
  if (i > 0) return lit(slow.median > CRAWL_MS ? 'lit' : RUNGS[i - 1])
  if (slow.dpr > slow.floor + 0.01) return tier
  return slow.median > GIVE_UP_MS ? TOON : tier
}

/** How the visitor hears where Auto has settled. */
export function tierLabel(tier: Tier) {
  if (tier.look === 'toon') return 'Low'
  return tier.rung === 'ssr' ? 'High' : 'Medium'
}

export function readGraphics(): Graphics {
  try {
    const v = localStorage.getItem(GRAPHICS_KEY)
    return v === 'high' || v === 'low' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function saveGraphics(graphics: Graphics) {
  try {
    if (graphics === 'auto') localStorage.removeItem(GRAPHICS_KEY)
    else localStorage.setItem(GRAPHICS_KEY, graphics)
  } catch {
    /* private mode */
  }
}

export function parseFit(raw: string | null, now: number): Tier | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as { look?: unknown; rung?: unknown; at?: unknown }
    if (typeof o.at !== 'number' || now < o.at) return null
    if (o.look === 'toon') return now - o.at > DAY_MS ? null : TOON
    if (now - o.at > 7 * DAY_MS) return null
    return o.look === 'lit' && RUNGS.includes(o.rung as Rung) ? lit(o.rung as Rung) : null
  } catch {
    return null
  }
}

export function readFit(): Tier | null {
  try {
    return parseFit(localStorage.getItem(FIT_KEY), Date.now())
  } catch {
    return null
  }
}

export function saveFit(tier: Tier) {
  try {
    localStorage.setItem(FIT_KEY, JSON.stringify({ ...tier, at: Date.now() }))
  } catch {
    /* private mode */
  }
}

export function isMobile() {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820
}
