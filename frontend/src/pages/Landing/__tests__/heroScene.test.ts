import { afterEach, describe, expect, it, vi } from 'vitest'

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
}))

vi.mock('three/webgpu', () => {
  class WebGPURenderer {
    backend = { isWebGLBackend: true, gl: { getExtension: () => ({ loseContext: gpu.loseContext }) } }
    setPixelRatio() {}
    setSize() {}
    setAnimationLoop() {}
    init() {
      return Promise.resolve()
    }
    compileAsync() {
      return gpu.compile()
    }
    dispose() {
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

afterEach(() => {
  vi.restoreAllMocks()
  gpu.compile = () => Promise.resolve()
  gpu.loseContext.mockClear()
  gpu.dispose.mockClear()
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
})
