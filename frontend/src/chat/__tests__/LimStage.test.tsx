import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import type { LimSceneOptions } from '../scene/limScene'
import type { StageLoad } from '../LimStage'

const capability = vi.hoisted(() => vi.fn(async () => true))
vi.mock('@/three/canRender3D', () => ({ canRender3D: capability, mayRender3D: () => true }))

const scene = {
  enter: vi.fn(),
  dispose: vi.fn(),
  setMood: vi.fn(),
  setNight: vi.fn(),
  world: () => ({ items: [], place: null }),
}

/** When the fake scene paints its first frame, relative to `createLimScene` resolving. */
let firstFrame: 'before' | 'after' = 'before'

vi.mock('../scene/limScene', () => ({
  createLimScene: async (opts: LimSceneOptions) => {
    opts.onProgress?.('gpu', 0.2)
    opts.onRenderer?.('webgl2', 'mid')
    opts.onProgress?.('toys', 0.35)
    if (firstFrame === 'before') opts.onFirstFrame?.({ left: 0, top: 0, right: 100, bottom: 100 })
    else setTimeout(() => opts.onFirstFrame?.({ left: 0, top: 0, right: 100, bottom: 100 }), 0)
    return scene
  },
}))

import { LimStage } from '../LimStage'

const stageKind = (container: HTMLElement) => container.querySelector('[data-stage]')?.getAttribute('data-stage')

describe('LimStage', () => {
  beforeEach(() => {
    capability.mockResolvedValue(true)
    vi.stubGlobal('WebGL2RenderingContext', class {})
  })

  it('keeps the drawing when no usable backend exists', async () => {
    capability.mockResolvedValue(false)
    const onLoad = vi.fn()
    const { container } = render(<LimStage mood="idle" night={false} graphics="auto" character="mochi" onLoad={onLoad} />)
    await waitFor(() => expect(stageKind(container)).toBe('failed'))
    await waitFor(() => expect(onLoad.mock.calls).toEqual([[{ kind: 'failed' }]]))
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('goes live when the first frame lands before the scene is handed back', async () => {
    firstFrame = 'before'
    const { container } = render(<LimStage mood="idle" night={false} graphics="auto" character="mochi" />)
    await waitFor(() => expect(stageKind(container)).toBe('live'))
  })

  it('goes live when the first frame lands after the scene is handed back', async () => {
    firstFrame = 'after'
    const { container } = render(<LimStage mood="idle" night={false} graphics="auto" character="mochi" />)
    await waitFor(() => expect(stageKind(container)).toBe('live'))
  })

  it('says what it draws with as soon as the GPU is up, for a report on a slow load', async () => {
    firstFrame = 'before'
    const loads: StageLoad[] = []
    render(<LimStage mood="idle" night={false} graphics="auto" character="mochi" onLoad={(load) => loads.push(load)} />)
    await waitFor(() => expect(loads[loads.length - 1]).toEqual({ kind: 'ready' }))
    const renderer = { backend: 'webgl2', tier: 'mid' }
    expect(loads.filter((load) => load.kind === 'loading')).toEqual([
      { kind: 'loading', step: 'code', done: 0 },
      { kind: 'loading', step: 'gpu', done: expect.any(Number) },
      { kind: 'loading', step: 'gpu', done: expect.any(Number) },
      { kind: 'loading', step: 'gpu', done: expect.any(Number), renderer },
      { kind: 'loading', step: 'toys', done: expect.any(Number), renderer },
    ])
  })
})
