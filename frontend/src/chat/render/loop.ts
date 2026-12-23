/**
 * The stage's frame loop, for a painter of any kind: a host-sized canvas and frames that only run while the
 * host is on screen and the tab is visible. Under reduced motion frames are drawn on demand.
 *
 * The loop draws at most 60 frames a second whatever the display's rate, and 30 or 15 while the scene says
 * nothing moves faster than a breath (`pace`); any `requestRender` lifts it back to 60 on the next vsync.
 * It stops once the window sits unfocused and untouched for `REST_MS`, until it is focused or touched again.
 *
 * The canvas has the screen's own pixels up to `MAX_PIXELS`; a governor holds the frame rate by how many of
 * them are traced (`density`, per CSS pixel), and the painter's resolve makes up the rest. The scene's `shed`
 * hears first when frames fall behind and may drop an effect instead.
 */
import type { Painter } from './painter'

export type LoopOptions = {
  /** Element whose box sizes the canvas and gates the loop by visibility. */
  host: HTMLElement
  painter: Painter
  reducedMotion: boolean
  /** Most pixels traced per CSS pixel. */
  density: number
  /** Frames fell behind over a window: drop an optional effect and return true, or false to trace fewer pixels. */
  shed?: (slow: { median: number; density: number; floor: number }) => boolean
  /** Windows slower than `ms` may take the density down to `density` (it stops at `FLOOR` otherwise). */
  crawl?: { ms: number; density: number }
}

/** Frames a second the loop draws at. */
export type Pace = 60 | 30 | 15

const REST_MS = 60_000
const MAX_PIXELS = 3.2e6
/** Most pixels ever traced a frame, however big the window. */
const MAX_TRACED = 1.7e6
const FLOOR = 0.8

export type Loop = {
  readonly size: { w: number; h: number }
  readonly density: number
  /** Starts the gated loop. `frame` gets dt (0 under reduced motion) in seconds. */
  start(frame: (dt: number) => void): void
  /** Render one frame now (reduced motion, or after a state change while paused); while running, back to 60 fps. */
  requestRender(): void
  /** Nothing on stage moves faster than a breath: draw 30 or 15 frames a second until `requestRender` or `pace(60)`. */
  pace(fps: Pace): void
  onResize(fn: (w: number, h: number) => void): void
  /** Frames keep falling behind at the lowest density (fires once). */
  onStruggle(fn: () => void): void
  /** Re-home the canvas's sizing/visibility on another element; null pauses the loop. */
  setHost(host: HTMLElement | null): void
  dispose(): void
}

export function createLoop({ host: initialHost, painter, reducedMotion, density: most, shed, crawl }: LoopOptions): Loop {
  let host: HTMLElement | null = initialHost
  let density = most
  const size = { w: 1, h: 1 }
  const resizers: ((w: number, h: number) => void)[] = []
  const strugglers: (() => void)[] = []
  let lost = false
  let raf = 0
  const resize = () => {
    if (!host) return
    size.w = Math.max(1, host.clientWidth)
    size.h = Math.max(1, host.clientHeight)
    const area = size.w * size.h
    const out = Math.min(window.devicePixelRatio, size.w < 820 ? 2 : 1.75, Math.sqrt(MAX_PIXELS / area))
    const traced = Math.min(density, out, Math.sqrt(MAX_TRACED / area))
    painter.resize(Math.round(size.w * out), Math.round(size.h * out), traced / out)
    for (const fn of resizers) fn(size.w, size.h)
  }

  // ── Pace and governor ──
  /** The display's frame interval: a low percentile of the loop's own callbacks. */
  let vsync = 1000 / 60
  const raw: number[] = []
  let lastCall = 0
  let fps: Pace = 60
  /** The interval a drawn frame should take at this pace: the first whole vsync past the pace's own. */
  const due = () => Math.max(1, Math.round(1000 / fps / vsync - 0.1)) * vsync
  const intervals: number[] = []
  let settle = 30 // frames ignored after a start, a change of pace or a resolution change
  const govern = (ms: number) => {
    if (settle > 0) {
      settle--
      return
    }
    intervals.push(ms)
    if (intervals.length < 60) return
    intervals.sort((a, b) => a - b)
    const median = intervals[30]
    intervals.length = 0
    const slow = median > due() * 1.08
    const floor = crawl && median > crawl.ms ? crawl.density : FLOOR
    if (slow && shed?.({ median, density, floor })) {
      settle = 30
    } else if (slow && density > floor + 0.01) {
      density = Math.max(floor, Math.min(density, Math.sqrt(MAX_TRACED / (size.w * size.h))) * 0.85)
      resize()
      settle = 30
    } else if (slow && strugglers.length) {
      for (const fn of strugglers.splice(0)) fn()
      settle = 30
    }
  }
  const pace = (next: Pace) => {
    if (next === fps) return
    fps = next
    intervals.length = 0
    settle = 30
  }

  let frame: ((dt: number) => void) | null = null
  let last = performance.now()
  const draw = (now: number) => {
    const ms = now - last
    last = now
    if (running && fps === 60) govern(ms)
    // A dropped frame is not made up beyond two at 60 (or one at a calm pace): a hitch never throws the bodies far.
    frame?.(reducedMotion ? 0 : Math.min(1 / Math.min(30, fps), ms / 1000))
  }
  /** The loop's callback: every vsync, drawing only those a frame at this pace is due by. */
  const loop = () => {
    raf = requestAnimationFrame(loop)
    const now = performance.now()
    raw.push(now - lastCall)
    lastCall = now
    if (raw.length >= 30) {
      raw.sort((a, b) => a - b)
      vsync = Math.min(1000 / 50, Math.max(1000 / 360, raw[6]))
      raw.length = 0
    }
    // Over 60% of a vsync early is the next vsync's frame: at 120 Hz every other callback draws; at 90 Hz every
    // one, since 60 there would alternate one and two vsyncs (judder).
    if (now - last >= due() - vsync * 0.6) draw(now)
  }
  const tick = () => draw(performance.now())

  let onScreen = true
  let running = false
  /** The window has been unfocused and untouched for `REST_MS`. */
  let resting = false
  let restTimer = 0
  // A worker can answer after the host has gone offscreen. Keep just
  // one invalidation for still scenes, which have no loop on return.
  let pendingStill = false
  const visible = () => Boolean(frame && host) && onScreen && !resting && document.visibilityState === 'visible' && !lost
  const request = () => {
    if (running) pace(60)
    else if (visible()) {
      pendingStill = false
      tick()
    } else if (reducedMotion) pendingStill = true
  }
  const sync = () => {
    if (pendingStill && visible()) request()
    const want = !reducedMotion && visible()
    if (want === running) return
    running = want
    last = lastCall = performance.now()
    raw.length = 0
    settle = 30
    cancelAnimationFrame(raf)
    if (want) raf = requestAnimationFrame(loop)
  }
  const io = new IntersectionObserver(entries => {
    // Rehoming the canvas can leave a stale notification in this batch.
    let entry: IntersectionObserverEntry | undefined
    for (const item of entries) if (item.target === host) entry = item
    if (!entry) return
    onScreen = entry.isIntersecting
    sync()
  })
  io.observe(initialHost)
  document.addEventListener('visibilitychange', sync)
  /** Any input or focus wakes the loop; once the window is unfocused, `REST_MS` without input puts it to rest. */
  const stir = () => {
    window.clearTimeout(restTimer)
    if (!document.hasFocus())
      restTimer = window.setTimeout(() => {
        resting = true
        sync()
      }, REST_MS)
    if (!resting) return
    resting = false
    sync()
  }
  const stirs = ['focus', 'blur', 'pointermove', 'pointerdown', 'keydown', 'wheel'] as const
  for (const type of stirs) window.addEventListener(type, stir, { passive: true })
  stir()
  const ro = new ResizeObserver(() => {
    resize()
    if (!running) request()
  })
  ro.observe(initialHost)
  resize()

  painter.onLost(() => {
    lost = true
    sync()
  })

  return {
    size,
    get density() {
      return density
    },
    start(fn) {
      frame = fn
      request()
      sync()
    },
    requestRender: request,
    pace,
    onResize(fn) {
      resizers.push(fn)
      fn(size.w, size.h)
    },
    onStruggle(fn) {
      strugglers.push(fn)
    },
    setHost(next) {
      if (next === host) return
      io.disconnect()
      ro.disconnect()
      host = next
      onScreen = false
      if (next) {
        io.observe(next)
        ro.observe(next)
        resize()
      }
      sync()
    },
    dispose() {
      frame = null
      cancelAnimationFrame(raf)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.clearTimeout(restTimer)
      for (const type of stirs) window.removeEventListener(type, stir)
    },
  }
}
