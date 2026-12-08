import { describe, expect, it, vi } from 'vitest'

/** A renderer that only records what the toy box asks of it, on the WebGL2 fallback. */
const gpu = vi.hoisted(() => ({ disposed: false, loseContext: null as null | (() => void) }))

vi.mock('three/webgpu', async (importOriginal) => {
  const real = await importOriginal<typeof import('three/webgpu')>()
  class WebGPURenderer {
    backend = { isWebGLBackend: true, gl: { getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => gpu.loseContext?.() } : null) } }
    toneMapping = 0
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    render() {}
    async init() {}
    async dispose() {
      gpu.disposed = true
    }
  }
  return { ...real, WebGPURenderer }
})

import { createThumbs } from '../scene/thumbs'

describe('createThumbs', () => {
  it('gives its WebGL2 context back once the renderer has let go of it', async () => {
    const loseContext = vi.fn(() => expect(gpu.disposed).toBe(true))
    gpu.loseContext = loseContext
    const thumbs = await createThumbs({ night: false, reducedMotion: false })
    thumbs.dispose()
    await vi.waitFor(() => expect(loseContext).toHaveBeenCalledOnce())
  })
})
