/**
 * Shared render stage for the site's Three.js scenes: WebGPU renderer (falls
 * back to WebGL2 by itself), host-sized canvas, and a frame loop that only
 * runs while the host is on screen and the tab is visible. Under reduced
 * motion the shader clock is frozen and frames render on demand.
 *
 * The loop draws at most 60 frames a second whatever the display's rate, and
 * 30 or 15 while the scene says nothing moves faster than a breath (`pace`);
 * any `requestRender` lifts it back to 60 on the next vsync. A scene that
 * passes `rest` stops drawing once its window sits unfocused and untouched for
 * `REST_MS`, until it is focused or touched again. A frame-rate governor keeps
 * it there: when
 * frames fall behind the pixel ratio steps down, so slow GPUs trade a little
 * sharpness for motion.
 * A scene with optional effects can pass `shed`, which hears first and may
 * drop one instead. If the ratio is already as low as it goes, `onStruggle`
 * listeners hear about it so scenes can drop optional effects.
 */
import * as THREE from 'three/webgpu'
import { float, time } from 'three/tsl'
import type { Node } from 'three/webgpu'
import { takeAdapter } from './canRender3D'

export type StageOptions = {
  canvas: HTMLCanvasElement
  /** Element whose box sizes the canvas and gates the loop by visibility. */
  host: HTMLElement
  reducedMotion: boolean
  maxDpr?: number
  alpha?: boolean
  /**
   * Frames fell behind over a window: drop an optional effect and return true, or return false to
   * let the stage lower its pixel ratio. `median` is the window's frame interval in ms.
   */
  shed?: (slow: { median: number; dpr: number; floor: number }) => boolean
  /**
   * Windows slower than `ms` may take the pixel ratio down to `dpr` (it stops at 1 otherwise): for a
   * scene that would rather draw softer than give up its look.
   */
  crawl?: { ms: number; dpr: number }
  /**
   * Stop drawing once the window sits unfocused and untouched for `REST_MS`. Only for a scene whose state
   * waits with it: one driven by a clock that keeps running on blur (a breathing session) must leave it off.
   */
  rest?: boolean
}

/** Frames a second the loop draws at. */
export type Pace = 60 | 30 | 15

/** How long a window may sit unfocused with no input over it before the loop stops drawing. */
const REST_MS = 60_000

export type Stage = {
  renderer: THREE.WebGPURenderer
  /** Shader clock; a constant 0 under reduced motion. */
  time: Node<'float'>
  readonly size: { w: number; h: number }
  /** Starts the gated loop. `frame` gets dt (0 under reduced motion) in seconds. */
  start(frame: (dt: number) => void): void
  /** Render one frame now (reduced motion, or after a state change while paused); while running, back to 60 fps. */
  requestRender(): void
  /** Nothing on stage moves faster than a breath: draw 30 or 15 frames a second until `requestRender` or `pace(60)`. */
  pace(fps: Pace): void
  onResize(fn: (w: number, h: number) => void): void
  /** Frames keep falling behind at the lowest pixel ratio (fires once). */
  onStruggle(fn: () => void): void
  /**
   * The GPU took the context away (WebGPU device lost, or `webglcontextlost`
   * on the WebGL2 fallback): nothing will draw again. Fires once, never for
   * our own `dispose()`. The scene should dispose and show its still.
   */
  onLost(fn: (reason: string) => void): void
  /** Re-home the canvas's sizing/visibility on another element; null pauses the loop. */
  setHost(host: HTMLElement | null): void
  dispose(): void
}

/**
 * Dispose a renderer that was handed its canvas. The WebGL2 fallback keeps the context of a canvas it
 * did not make: give it back once the renderer is done, or every rebuild holds one more until the page
 * is collected and the browser starts dropping the oldest.
 */
export function disposeRenderer(renderer: THREE.WebGPURenderer, device?: GPUDevice) {
  const gl = (renderer.backend as { gl?: WebGL2RenderingContext | null }).gl
  void renderer.dispose().then(() => {
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    // three destroys only a device it made itself.
    device?.destroy()
  })
}

export async function createStage({ canvas, host: initialHost, reducedMotion, maxDpr = 1.75, alpha = false, shed, crawl, rest = false }: StageOptions): Promise<Stage> {
  let host: HTMLElement | null = initialHost
  // The device comes from the adapter canRender3D's probe already found, as three would make it.
  const adapter = takeAdapter()
  const ownDevice = adapter ? await adapter.requestDevice({ requiredFeatures: [...adapter.features] as GPUFeatureName[] }).catch(() => undefined) : undefined
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha, ...(ownDevice && { device: ownDevice }) })
  let dpr = Math.min(window.devicePixelRatio, initialHost.clientWidth < 820 ? Math.min(maxDpr, 1.5) : maxDpr)
  renderer.setPixelRatio(dpr)
  renderer.toneMapping = THREE.NoToneMapping
  await renderer.init()

  const size = { w: 1, h: 1 }
  const resizers: ((w: number, h: number) => void)[] = []
  const strugglers: (() => void)[] = []
  const losers: ((reason: string) => void)[] = []
  let disposed = false
  /** Why the context went away, once it has: a listener that arrives later still hears it. */
  let lost: string | null = null
  const loseContext = (reason: string) => {
    if (disposed || lost !== null) return
    lost = reason
    renderer.setAnimationLoop(null)
    for (const fn of losers.splice(0)) fn(reason)
  }
  // WebGPU: `device.lost` settles once, also when we destroy it in dispose (hence the guard).
  const device = (renderer.backend as { device?: { lost?: Promise<{ reason?: string; message?: string }> } }).device
  void device?.lost?.then((info) => loseContext(`webgpu: ${info.reason ?? 'unknown'} ${info.message ?? ''}`.trim()))
  const onContextLost = (e: Event) => {
    e.preventDefault()
    loseContext('webgl: context lost')
  }
  canvas.addEventListener('webglcontextlost', onContextLost)
  const resize = () => {
    if (!host) return
    size.w = Math.max(1, host.clientWidth)
    size.h = Math.max(1, host.clientHeight)
    renderer.setSize(size.w, size.h, false)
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
    const floor = crawl && median > crawl.ms ? crawl.dpr : 1
    if (slow && shed?.({ median, dpr, floor })) {
      settle = 30
    } else if (slow && dpr > floor + 0.01) {
      dpr = Math.max(floor, dpr * 0.85)
      renderer.setPixelRatio(dpr)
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
  const visible = () => Boolean(frame && host) && onScreen && !resting && document.visibilityState === 'visible' && lost === null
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
    renderer.setAnimationLoop(want ? loop : null)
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
  const stirs = rest ? (['focus', 'blur', 'pointermove', 'pointerdown', 'keydown', 'wheel'] as const) : []
  for (const type of stirs) window.addEventListener(type, stir, { passive: true })
  if (rest) stir()
  const ro = new ResizeObserver(() => {
    resize()
    if (!running) request()
  })
  ro.observe(initialHost)
  resize()

  return {
    renderer,
    time: reducedMotion ? float(0) : time,
    size,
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
    onLost(fn) {
      // The device can be lost before the scene has had a chance to listen (it settles as a microtask).
      if (lost !== null) fn(lost)
      else losers.push(fn)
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
      disposed = true
      canvas.removeEventListener('webglcontextlost', onContextLost)
      frame = null
      renderer.setAnimationLoop(null)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.clearTimeout(restTimer)
      for (const type of stirs) window.removeEventListener(type, stir)
      disposeRenderer(renderer, ownDevice)
    },
  }
}
