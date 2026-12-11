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

  it('goes softer still for a scene that asks to, once frames crawl past its limit', async () => {
    expect(await settled(40, { ms: 30, dpr: 0.6 })).toBe(0.6)
  })
})
