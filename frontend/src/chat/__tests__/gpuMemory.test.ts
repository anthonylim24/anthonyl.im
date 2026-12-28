import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lossOf, type Gpu } from '../render/gpu'
import { Meshes } from '../render/meshes'
import { Surface } from '../render/surface'

/** A device that only counts the buffers still held. */
function countingGpu() {
  const held = new Set<object>()
  const device = {
    createBuffer: ({ size }: { size: number }) => {
      const b = { size, destroy: () => void held.delete(b), getMappedRange: () => new ArrayBuffer(size), unmap: () => {} }
      held.add(b)
      return b
    },
    createPipelineLayout: () => ({}),
    createBindGroup: () => ({}),
    queue: { writeBuffer: () => {} },
  }
  return { held, gpu: { device, layouts: {}, things: {}, raster: () => null } as unknown as Gpu }
}

describe('what the renderer holds on the GPU', () => {
  beforeEach(() => void vi.stubGlobal('GPUBufferUsage', { VERTEX: 1, COPY_DST: 2, UNIFORM: 4, INDEX: 8 }))
  afterEach(() => void vi.unstubAllGlobals())

  it('lets go of an instanced mesh whole: its geometry, where its copies stand and their colors', () => {
    const { held, gpu } = countingGpu()
    const meshes = new Meshes(gpu, 'mochi')
    const before = held.size
    for (let visit = 0; visit < 3; visit++) {
      const scene = new THREE.Scene()
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new Surface({ kind: 'scene' }), 4)
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(12), 3)
      scene.add(mesh)
      meshes.warm(scene)
      expect(held.size).toBeGreaterThan(before + 2)
      mesh.geometry.dispose()
      mesh.dispose()
      // Index buffers are only made by a draw, so nothing else is left.
      expect(held.size).toBe(before)
    }
  })
})

describe('losing the GPU', () => {
  it('is heard by who still listens, and by who asks after it', async () => {
    let lose!: (info: GPUDeviceLostInfo) => void
    const lost = new Promise<GPUDeviceLostInfo>((done) => (lose = done))
    const onLost = lossOf({ lost })
    const here = vi.fn()
    const gone = vi.fn()
    onLost(here)
    onLost(gone)()
    lose({ reason: 'unknown', message: 'reset' } as GPUDeviceLostInfo)
    await lost
    expect(here).toHaveBeenCalledExactlyOnceWith('webgpu: unknown reset')
    expect(gone).not.toHaveBeenCalled()
    const late = vi.fn()
    onLost(late)
    expect(late).toHaveBeenCalledWith('webgpu: unknown reset')
  })
})
