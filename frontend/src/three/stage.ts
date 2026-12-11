/**
 * Shared render stage for the site's Three.js scenes: WebGPU renderer (falls
 * back to WebGL2 by itself), host-sized canvas, and a frame loop that only
 * runs while the host is on screen and the tab is visible. Under reduced
 * motion the shader clock is frozen and frames render on demand.
 *
 * A frame-rate governor keeps the loop at the display's rate: when frames
 * fall behind (under ~55 fps, or well under a 120 Hz display's rate) the
 * pixel ratio steps down, so slow GPUs trade a little sharpness for motion.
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
}

export type Stage = {
  renderer: THREE.WebGPURenderer
  /** Shader clock; a constant 0 under reduced motion. */
  time: Node<'float'>
  readonly size: { w: number; h: number }
  /** Starts the gated loop. `frame` gets dt (0 under reduced motion) in seconds. */
  start(frame: (dt: number) => void): void
  /** Render one frame now (reduced motion, or after a state change while paused). */
  requestRender(): void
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

export async function createStage({ canvas, host: initialHost, reducedMotion, maxDpr = 1.75, alpha = false, shed, crawl }: StageOptions): Promise<Stage> {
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

  // ── Governor ──
  const intervals: number[] = []
  let best = Infinity // the display's own frame interval (fastest frames seen)
  let settle = 30 // frames ignored after a start or a resolution change
  const govern = (ms: number) => {
    if (settle > 0) {
      settle--
      return
    }
    intervals.push(ms)
    if (intervals.length < 60) return
    intervals.sort((a, b) => a - b)
    const median = intervals[30]
    best = Math.min(best, intervals[6])
    intervals.length = 0
    const fast = best < 10 // a 90/120 Hz display
    const slow = median > 18 || (fast && median > best * 1.35)
    // Below 60 fps anything goes; to hold 120 Hz keep at least 1.25× density.
    const floor = crawl && median > crawl.ms ? crawl.dpr : median > 18 ? 1 : 1.25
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

  let frame: ((dt: number) => void) | null = null
  let last = performance.now()
  const tick = () => {
    const now = performance.now()
    const ms = now - last
    last = now
    if (running) govern(ms)
    frame?.(reducedMotion ? 0 : Math.min(1 / 30, ms / 1000))
  }

  let onScreen = true
  let running = false
  const sync = () => {
    const want = Boolean(frame) && onScreen && document.visibilityState === 'visible' && !reducedMotion && lost === null
    if (want === running) return
    running = want
    last = performance.now()
    settle = 30
    renderer.setAnimationLoop(want ? tick : null)
  }
  const io = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting
    sync()
  })
  io.observe(initialHost)
  document.addEventListener('visibilitychange', sync)
  const ro = new ResizeObserver(() => {
    resize()
    if (!running) tick()
  })
  ro.observe(initialHost)
  resize()

  return {
    renderer,
    time: reducedMotion ? float(0) : time,
    size,
    start(fn) {
      frame = fn
      tick()
      sync()
    },
    requestRender() {
      if (!running) tick()
    },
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
      disposeRenderer(renderer, ownDevice)
    },
  }
}
