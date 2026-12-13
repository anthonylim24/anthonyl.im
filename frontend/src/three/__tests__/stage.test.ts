import { afterEach, describe, expect, it, vi } from 'vitest'

/** A renderer that only records what the stage asks of it; its device can be lost from the test. */
const gpu = vi.hoisted(() => ({
  lost: null as Promise<{ reason?: string }> | null,
  loop: null as unknown,
  /** Set for the WebGL2 fallback: the backend's context. */
  gl: null as unknown,
  disposed: false,
  /** Every pixel ratio the stage set. */
  ratios: [] as number[],
}))

vi.mock('three/webgpu', async (importOriginal) => {
  const real = await importOriginal<typeof import('three/webgpu')>()
  class WebGPURenderer {
    backend = gpu.gl ? { isWebGLBackend: true, gl: gpu.gl } : { device: { lost: gpu.lost } }
    toneMapping = 0
    setPixelRatio(r: number) {
      gpu.ratios.push(r)
    }
    setSize() {}
    async init() {}
    setAnimationLoop(fn: unknown) {
      gpu.loop = fn
    }
    async dispose() {
      gpu.disposed = true
    }
  }
  return { ...real, WebGPURenderer }
})

import { createStage } from '../stage'

class Observer {
  observe() {}
  disconnect() {}
}

afterEach(() => {
  gpu.lost = null
  gpu.loop = null
  gpu.gl = null
  gpu.disposed = false
  gpu.ratios = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('createStage', () => {
  it('tells a scene its GPU is gone, and never starts the loop, when the device was lost before the stage was handed over', async () => {
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('ResizeObserver', Observer)
    gpu.lost = Promise.resolve({ reason: 'destroyed' })
    const stage = await createStage({ canvas: document.createElement('canvas'), host: document.createElement('div'), reducedMotion: false })
    const onLost = vi.fn()
    stage.onLost(onLost)
    expect(onLost).toHaveBeenCalledWith('webgpu: destroyed')
    stage.start(() => {})
    expect(gpu.loop).toBeNull()
    stage.dispose()
  })

  it('coalesces still frames while detached, hidden or offscreen and ignores a stale observer', async () => {
    let observe!: (entries: { target: HTMLElement; isIntersecting: boolean }[]) => void
    vi.stubGlobal('IntersectionObserver', class extends Observer {
      constructor(callback: typeof observe) {
        super()
        observe = callback
      }
    })
    vi.stubGlobal('ResizeObserver', Observer)
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const host = document.createElement('div')
    const next = document.createElement('div')
    const canvas = document.createElement('canvas')
    const stage = await createStage({ canvas, host, reducedMotion: true })
    const draw = vi.fn()
    stage.start(draw)
    stage.setHost(null)
    stage.requestRender()
    stage.setHost(next)
    observe([{ target: host, isIntersecting: true }])
    stage.requestRender()
    expect(draw).toHaveBeenCalledOnce()
    state.mockReturnValue('hidden')
    observe([{ target: host, isIntersecting: false }, { target: next, isIntersecting: true }])
    stage.requestRender()
    expect(draw).toHaveBeenCalledOnce()
    state.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(draw).toHaveBeenCalledTimes(2)
    expect(draw).toHaveBeenLastCalledWith(0)
    observe([{ target: next, isIntersecting: false }])
    stage.requestRender()
    stage.requestRender()
    expect(draw).toHaveBeenCalledTimes(2)
    observe([{ target: next, isIntersecting: true }])
    expect(draw).toHaveBeenCalledTimes(3)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    stage.requestRender()
    expect(draw).toHaveBeenCalledTimes(3)
    expect(gpu.loop).toBeNull()
    stage.dispose()
  })

  it('gives its WebGL2 context back once the renderer has let go of it', async () => {
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('ResizeObserver', Observer)
    const loseContext = vi.fn(() => expect(gpu.disposed).toBe(true))
    gpu.gl = { getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null) }
    const stage = await createStage({ canvas: document.createElement('canvas'), host: document.createElement('div'), reducedMotion: false })
    stage.dispose()
    await vi.waitFor(() => expect(loseContext).toHaveBeenCalledOnce())
  })

  /** The pixel ratio the stage settles at when every frame takes `ms`, over 40 slow windows. */
  async function settled(ms: number, crawl?: { ms: number; dpr: number }) {
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('ResizeObserver', Observer)
    vi.stubGlobal('devicePixelRatio', 2)
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const stage = await createStage({ canvas: document.createElement('canvas'), host: document.createElement('div'), reducedMotion: false, crawl })
    stage.start(() => {})
    const tick = gpu.loop as () => void
    for (let i = 0; i < 40 * 90; i++) {
      now += ms
      tick()
    }
    stage.dispose()
    return gpu.ratios[gpu.ratios.length - 1]
  }

  it('trades resolution for frames down to a pixel ratio of 1', async () => {
    expect(await settled(40)).toBe(1)
    expect(await settled(25, { ms: 30, dpr: 0.6 })).toBe(1)
  })

  /** Frames drawn over `seconds` of a display refreshing every `vsync` ms, with `act` run once a second in. */
  async function drawn(vsync: number, seconds: number, act?: (stage: Awaited<ReturnType<typeof createStage>>) => void) {
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('ResizeObserver', Observer)
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const stage = await createStage({ canvas: document.createElement('canvas'), host: document.createElement('div'), reducedMotion: false })
    let frames = 0
    stage.start(() => frames++)
    const loop = gpu.loop as () => void
    // A second to learn the display's rate.
    for (; now < 1000; now += vsync) loop()
    act?.(stage)
    frames = 0
    for (; now < 1000 + seconds * 1000; now += vsync) loop()
    stage.dispose()
    return frames / seconds
  }

  it('draws 60 frames a second on a 60 or 120 Hz display, and every frame at 90 Hz rather than judder', async () => {
    expect(await drawn(1000 / 60, 2)).toBeCloseTo(60, -1)
    expect(await drawn(1000 / 120, 2)).toBeCloseTo(60, -1)
    expect(await drawn(1000 / 90, 2)).toBeCloseTo(90, -1)
  })

  it('draws 30 or 15 while the scene is calm, and 60 again as soon as anything asks for a frame', async () => {
    expect(await drawn(1000 / 120, 2, (stage) => stage.pace(30))).toBeCloseTo(30, -1)
    expect(await drawn(1000 / 60, 2, (stage) => stage.pace(30))).toBeCloseTo(30, -1)
    expect(await drawn(1000 / 120, 2, (stage) => stage.pace(15))).toBeCloseTo(15, -1)
    expect(await drawn(1000 / 60, 2, (stage) => stage.pace(15))).toBeCloseTo(15, -1)
    expect(
      await drawn(1000 / 120, 2, (stage) => {
        stage.pace(15)
        stage.requestRender()
      }),
    ).toBeCloseTo(60, -1)
  })

  it('goes softer still for a scene that asks to, once frames crawl past its limit', async () => {
    expect(await settled(40, { ms: 30, dpr: 0.6 })).toBe(0.6)
  })

  /** Whether the loop still runs after the window has sat unfocused and untouched for two minutes. */
  async function drawsAfterBlur(rest?: boolean) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('ResizeObserver', Observer)
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const stage = await createStage({ canvas: document.createElement('canvas'), host: document.createElement('div'), reducedMotion: false, rest })
    stage.start(() => {})
    window.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(120_000)
    const running = gpu.loop !== null
    stage.dispose()
    vi.useRealTimers()
    return running
  }

  it('keeps drawing in an unfocused window unless the scene asks to rest (a breathing session runs on)', async () => {
    expect(await drawsAfterBlur()).toBe(true)
    expect(await drawsAfterBlur(true)).toBe(false)
  })
})
