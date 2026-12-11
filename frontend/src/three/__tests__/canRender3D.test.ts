import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('canRender3D', () => {
  it('does not need WebGL2 when a WebGPU adapter is available', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue({}) } })
    const canvas = vi.spyOn(document, 'createElement')
    const { canRender3D } = await import('../canRender3D')
    expect(await canRender3D()).toBe(true)
    expect(canvas).not.toHaveBeenCalled()
  })

  it('falls back to accelerated WebGL2 and releases its probe context', async () => {
    const requestAdapter = vi.fn().mockResolvedValue(null)
    const loseContext = vi.fn()
    vi.stubGlobal('navigator', { gpu: { requestAdapter } })
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ getExtension: () => ({ loseContext }) } as unknown as WebGL2RenderingContext)
    const { canRender3D } = await import('../canRender3D')
    expect(await canRender3D()).toBe(true)
    expect(await canRender3D()).toBe(true)
    expect(requestAdapter).toHaveBeenCalledTimes(1)
    expect(getContext).toHaveBeenCalledWith('webgl2', { failIfMajorPerformanceCaveat: true })
    expect(loseContext).toHaveBeenCalledTimes(1)
  })

  it('returns false when neither context can be obtained, even if the APIs exist', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockRejectedValue(new Error('blocked')) } })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const { canRender3D } = await import('../canRender3D')
    expect(await canRender3D()).toBe(false)
  })
})
