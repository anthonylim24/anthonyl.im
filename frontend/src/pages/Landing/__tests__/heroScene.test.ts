import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sx } from '@/styles/merge'

// Stands in for three's node graph: every property, call and `new` gives back
// another stand-in, so the scene builds without a GPU. Never a thenable.
const anything = vi.hoisted(() => {
  const target = function () {}
  const proxy: object = new Proxy(target, {
    get: (_, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 1 : proxy),
    set: () => true,
    apply: () => proxy,
    construct: () => proxy,
  })
  return proxy
})

const { TSL, THREE } = vi.hoisted(() => ({
  TSL: ["Fn", "abs", "color", "cross", "dot", "exp", "float", "length", "max", "mix", "modelPosition", "mx_fractal_noise_float", "mx_fractal_noise_vec3", "mx_noise_float", "normalGeometry", "normalize", "pass", "positionGeometry", "pow", "reflect", "screenUV", "select", "smoothstep", "texture", "time", "transformNormalToView", "uniform", "uv", "varying", "vec2", "vec3", "vec4"],
  THREE: ["CanvasTexture", "Color", "EquirectangularReflectionMapping", "IcosahedronGeometry", "MathUtils", "Mesh", "MeshBasicNodeMaterial", "NoColorSpace", "NoToneMapping", "PerspectiveCamera", "Plane", "PlaneGeometry", "Raycaster", "RenderPipeline", "RepeatWrapping", "SRGBColorSpace", "Scene", "Sphere", "SphereGeometry", "Texture", "Vector2", "Vector3", "Vector4"],
}))

const gpu = vi.hoisted(() => ({
  compile: (): Promise<void> => Promise.resolve(),
  loseContext: vi.fn(),
  dispose: vi.fn(() => Promise.resolve()),
  initialized: vi.fn(),
}))

vi.mock('@/three/canRender3D', () => ({ canRender3D: async () => true }))
vi.mock('../scene/painter', async (importOriginal) => ({
  ...await importOriginal<typeof import('../scene/painter')>(),
  paintField: () => ({ color: document.createElement('canvas'), normal: document.createElement('canvas') }),
}))

vi.mock('three/webgpu', () => {
  class WebGPURenderer {
    canvas: HTMLCanvasElement
    onDeviceLost = () => {}
    lose = () => this.onDeviceLost()
    backend = { isWebGLBackend: true, gl: { getExtension: () => ({ loseContext: gpu.loseContext }) } }
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.canvas = canvas
    }
    setPixelRatio() {}
    setSize() {}
    setAnimationLoop() {}
    init() {
      gpu.initialized()
      this.canvas.addEventListener('webglcontextlost', this.lose)
      return Promise.resolve()
    }
    compileAsync() {
      return gpu.compile()
    }
    dispose() {
      this.canvas.removeEventListener('webglcontextlost', this.lose)
      return gpu.dispose()
    }
  }
  return { ...Object.fromEntries(THREE.map((name) => [name, anything])), WebGPURenderer }
})
vi.mock('three/tsl', () => Object.fromEntries(TSL.map((name) => [name, anything])))
vi.mock('three/addons/tsl/display/BloomNode.js', () => ({ bloom: anything }))
vi.mock('three-blocks/transmission', () => ({ MeshTransmissionNodeMaterial: anything }))
vi.mock('three-blocks/core-tsl-effects', () => ({ biplanarTexture: anything, filmHD: anything }))

import { createHeroScene } from '../scene/heroScene'
import { HeroCanvas } from '../HeroCanvas'
import { hero } from '../landing.stylex'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  gpu.compile = () => Promise.resolve()
  gpu.loseContext.mockClear()
  gpu.dispose.mockClear()
  gpu.initialized.mockClear()
})

function setup() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(anything as unknown as RenderingContext)
  const host = document.createElement('section')
  const added = new Set<string>()
  vi.spyOn(host, 'addEventListener').mockImplementation((type) => void added.add(type))
  vi.spyOn(host, 'removeEventListener').mockImplementation((type) => void added.delete(type))
  const field = { color: document.createElement('canvas'), normal: document.createElement('canvas') }
  const options = {
    canvas: document.createElement('canvas'),
    host,
    field: field as never,
    reducedMotion: true,
    onFirstFrame: () => {},
    onLost: () => {},
  }
  return { options, added }
}

describe('the lab hero scene', () => {
  it('leaves nothing behind when its shaders fail to compile', async () => {
    const { options, added } = setup()
    gpu.compile = () => Promise.reject(new Error('shader compile failed'))

    await expect(createHeroScene(options)).rejects.toThrow('shader compile failed')
    await Promise.resolve()

    // No drag handlers on the hero for a droplet that never drew, and the GPU context is handed back.
    expect([...added]).toEqual([])
    expect(gpu.dispose).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(gpu.loseContext).toHaveBeenCalledTimes(1))
  })

  it('takes its handlers off the hero and hands the GPU context back on dispose', async () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const { options, added } = setup()

    const scene = await createHeroScene(options)
    expect(added.size).toBeGreaterThan(0)
    scene.dispose()

    expect([...added]).toEqual([])
    expect(gpu.dispose).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(gpu.loseContext).toHaveBeenCalledTimes(1))
    vi.unstubAllGlobals()
  })

  it('reveals the painted hero again after context loss without restarting the live scene', async () => {
    setup()
    const pixels = { width: 300, height: 150 }
    const putImageData = vi.fn()
    let stillLost = false
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement) {
      if (this.parentElement) return { putImageData, isContextLost: () => stillLost } as unknown as RenderingContext
      if (this.width === 300 && this.height === 150) {
        return { getImageData: () => pixels } as unknown as RenderingContext
      }
      return anything as unknown as RenderingContext
    })
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
    let resize: ((width: number, height: number) => void) | undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resize ??= (width, height) => callback([{ contentRect: { width, height } } as ResizeObserverEntry], this)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    const hostRef = createRef<HTMLElement>()
    const { container } = render(createElement('section', { ref: hostRef }, createElement(HeroCanvas, { hostRef })))
    act(() => resize?.(1200, 800))

    const painted = container.querySelector('canvas')!
    const live = painted.nextElementSibling!
    await waitFor(() => expect(live.className).toBe(sx(hero.live, hero.liveShown).className))
    expect(putImageData).toHaveBeenCalledExactlyOnceWith(pixels, 0, 0)
    fireEvent(live.querySelector('canvas')!, new Event('webglcontextlost'))

    expect(live.querySelector('canvas')).toBeNull()
    expect(painted.className).toBe(sx(hero.still, hero.stillShown).className)
    expect(gpu.dispose).toHaveBeenCalledTimes(1)
    expect(putImageData).toHaveBeenCalledTimes(2)
    stillLost = true
    fireEvent(painted, new Event('contextlost'))
    stillLost = false
    fireEvent(painted, new Event('contextrestored'))
    expect(putImageData).toHaveBeenCalledTimes(3)
    expect(putImageData).toHaveBeenLastCalledWith(pixels, 0, 0)
    await act(async () => resize?.(800, 1200))
    expect(live.querySelector('canvas')).toBeNull()
    expect(gpu.initialized).toHaveBeenCalledTimes(1)
  })
})
