import { afterEach, describe, expect, it, vi } from 'vitest'

/** A renderer that only records what the stage asks of it; its device can be lost from the test. */
const gpu = vi.hoisted(() => ({ lost: null as Promise<{ reason?: string }> | null, loop: null as unknown }))

vi.mock('three/webgpu', async (importOriginal) => {
  const real = await importOriginal<typeof import('three/webgpu')>()
  class WebGPURenderer {
    backend = { device: { lost: gpu.lost } }
    toneMapping = 0
    setPixelRatio() {}
    setSize() {}
    async init() {}
    setAnimationLoop(fn: unknown) {
      gpu.loop = fn
    }
    dispose() {}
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
  vi.unstubAllGlobals()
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
})
