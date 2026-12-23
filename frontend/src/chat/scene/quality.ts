/**
 * How good Lim's stage looks, and how Auto keeps it smooth.
 *
 * The visitor picks Auto, High or Low. That resolves to a tier: `high` adds bounced light, sun shafts and
 * mirrored floors to the picture, `mid` walks the gel a little coarser without them, and `low` drops the
 * lens too. Every tier is the same jelly in the same light, and a tier changes live: nothing is rebuilt.
 *
 * While frames fall behind Auto sheds in this order: bounced light and reflections, then (in the stage's
 * loop) how many pixels are traced, then the lens. It acts on a second slow window in a row (on the first
 * when frames crawl), never in the first seconds (shader compiles and model downloads stall those). Where
 * it settles is remembered on this device: `mid` for a week, `low` for a day.
 */

export type Graphics = 'auto' | 'high' | 'low'

/** Cheapest first. */
const TIERS = ['low', 'mid', 'high'] as const
export type Tier = (typeof TIERS)[number]

/** `phone` is a coarse pointer on a small screen (`isMobile`): Auto starts it on `mid`, and never goes above. */
type Device = { webgpu: boolean; phone: boolean }

/** A window of frames the stage judged slow, and where its traced density stands. */
type Slow = { median: number; density: number; floor: number }

/** Frames this slow (about 33 fps) may take the density under its usual floor, to `SOFTEST`. */
export const GIVE_UP_MS = 30
/** The fewest pixels traced per CSS pixel, a side, on a device that cannot keep up. */
export const SOFTEST = 0.55
/** Frames this slow (under about 17 fps) no extra can be worth: Auto drops them all at once. */
export const CRAWL_MS = 60
const DAY_MS = 24 * 3600 * 1000
const BUSY_MS = 16
/** Seconds of a fresh scene that never count as slow, and how close two slow windows must be to count as a row. */
export const GRACE_MS = 5000
const ROW_MS = 3000
const GRAPHICS_KEY = 'lim-graphics'
const FIT_KEY = 'lim-graphics-fit'

export function startTier(graphics: Graphics, device: Device, fit: Tier | null): Tier {
  if (graphics === 'low') return 'low'
  // The WebGL2 fallback has one picture; `mid` is where it stands.
  if (!device.webgpu) return 'mid'
  if (graphics === 'high') return 'high'
  const want = fit ?? (device.phone ? 'mid' : 'high')
  return device.phone && want === 'high' ? 'mid' : want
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

/** The middle of a window of frame costs; 0 for none. */
export function median(xs: readonly number[]) {
  if (!xs.length) return 0
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

/** Auto's answer to a slow window: the tier to run next. The same tier means "let the stage trace fewer pixels". */
export function shed(tier: Tier, slow: Slow): Tier {
  if (tier === 'high') return slow.median > CRAWL_MS ? 'low' : 'mid'
  if (tier === 'low' || slow.density > slow.floor + 0.01) return tier
  return 'low'
}

/** How the visitor hears where Auto has settled. */
export const tierLabel = (tier: Tier) => ({ high: 'High', mid: 'Medium', low: 'Low' })[tier]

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
    const o = JSON.parse(raw) as { tier?: unknown; at?: unknown }
    if (typeof o.at !== 'number' || now < o.at) return null
    const tier = TIERS.find((x) => x === o.tier)
    return tier && now - o.at <= (tier === 'low' ? 1 : 7) * DAY_MS ? tier : null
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
    localStorage.setItem(FIT_KEY, JSON.stringify({ tier, at: Date.now() }))
  } catch {
    /* private mode */
  }
}

export function isMobile() {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820
}
