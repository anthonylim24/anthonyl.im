/**
 * The stage's three.js meshes on the GPU: one list a frame of what to draw, each attribute in a buffer of
 * its own, and what moved since last frame in a second one, so everything (a soft toy's skin, twelve
 * thousand pit balls) leaves its true velocity for the resolve.
 */
import * as THREE from 'three'
import type { CharacterId } from '../body/shapes'
import { BUFFERS, DEPTH, HDR, type Gpu } from './gpu'
import { KIND, isSurface, type Surface } from './surface'

const STRIDE = 256
const WORDS = STRIDE / 4
const BASE = '|'
const OVER: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }

/** What is being drawn: the picture's buffers, the sun's shadow map, the see-through pieces, or a toy-box card. */
type Pass = 'buffers' | 'shadow' | 'light' | 'card'

type Source = { array: THREE.TypedArray; version: number }
class Stream {
  now: GPUBuffer
  before: GPUBuffer | null = null
  private version: number
  private changed = -2
  constructor(private readonly device: GPUDevice, src: Source, frame: number) {
    this.now = this.make(src)
    this.version = src.version
    this.changed = frame - 2
  }
  private make({ array }: Source) {
    const b = this.device.createBuffer({ size: Math.max(4, (array.byteLength + 3) & ~3), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
    this.device.queue.writeBuffer(b, 0, array.buffer as ArrayBuffer, array.byteOffset, array.byteLength & ~3)
    return b
  }
  update(src: Source, frame: number) {
    if (src.version === this.version) return
    this.version = src.version
    if (this.now.size < src.array.byteLength) {
      this.now.destroy()
      this.before?.destroy()
      this.before = null
      this.now = this.make(src)
      return
    }
    const next = this.before
    this.before = this.now
    this.now = next ?? this.make(src)
    if (next) this.device.queue.writeBuffer(next, 0, src.array.buffer as ArrayBuffer, src.array.byteOffset, src.array.byteLength & ~3)
    this.changed = frame
  }
  /** Where it was last frame: itself, when nothing has moved. */
  was(frame: number) {
    return this.changed === frame && this.before ? this.before : this.now
  }
  destroy() {
    this.now.destroy()
    this.before?.destroy()
  }
}

type Item = {
  mesh: THREE.Mesh
  mat: Surface
  start: number
  count: number
  offset: number
  order: number
  far: number
}

const cull = (m: Surface): GPUCullMode => (m.side === THREE.DoubleSide ? 'none' : m.side === THREE.BackSide ? 'front' : 'back')
const vbuf = (stride: number, attributes: [number, number, GPUVertexFormat][], perInstance = false): GPUVertexBufferLayout => ({
  arrayStride: stride, stepMode: perInstance ? 'instance' : 'vertex',
  attributes: attributes.map(([shaderLocation, offset, format]) => ({ shaderLocation, offset, format })),
})
const matrix = (at: number): [number, number, GPUVertexFormat][] => [0, 1, 2, 3].map((i) => [at + i, i * 16, 'float32x4'])

export class Meshes {
  /** Opaque things on stage this frame. */
  things = 0
  /** Something was left undrawn because its pipeline is still building. */
  waiting = false
  private readonly streams = new Map<object, Stream>()
  private readonly turns = new WeakMap<THREE.Object3D, { old: Float32Array; now: Float32Array; frame: number }>()
  private readonly opaque: Item[] = []
  private readonly clear: Item[] = []
  private uniforms: GPUBuffer
  private words: Float32Array
  private drawGroup: GPUBindGroup
  private capacity = 128
  private readonly zeros: GPUBuffer
  private readonly ones: GPUBuffer
  private readonly identity: GPUBuffer
  private readonly pipeline: { thing: GPUPipelineLayout; clear: GPUPipelineLayout; mini: GPUPipelineLayout }

  constructor(private readonly gpu: Gpu, private readonly id: CharacterId) {
    const { device, layouts } = gpu
    const fixed = (data: number[]) => {
      const b = device.createBuffer({ size: data.length * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
      device.queue.writeBuffer(b, 0, new Float32Array(data))
      return b
    }
    this.zeros = fixed(new Array<number>(16).fill(0))
    this.ones = fixed(new Array<number>(16).fill(1))
    this.identity = fixed([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    this.pipeline = {
      thing: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, layouts.draw] }),
      clear: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, layouts.draw, layouts.depth] }),
      mini: device.createPipelineLayout({ bindGroupLayouts: [layouts.picture] }),
    }
    this.words = new Float32Array(this.capacity * WORDS)
    this.uniforms = this.makeUniforms()
    this.drawGroup = this.makeGroup()
  }

  private makeUniforms() {
    return this.gpu.device.createBuffer({ size: this.capacity * STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  }
  private makeGroup() {
    return this.gpu.device.createBindGroup({ layout: this.gpu.layouts.draw, entries: [{ binding: 0, resource: { buffer: this.uniforms, size: 224 } }] })
  }

  private stream(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, frame: number) {
    const src: Source & object = 'data' in a ? a.data : a
    let s = this.streams.get(src)
    if (!s) this.streams.set(src, (s = new Stream(this.gpu.device, src, frame)))
    else s.update(src, frame)
    return s
  }
  private readonly index = new WeakMap<THREE.BufferAttribute, GPUBuffer>()
  private readonly indexes = new Set<GPUBuffer>()
  private indexOf(a: THREE.BufferAttribute) {
    let b = this.index.get(a)
    if (!b) {
      b = this.gpu.device.createBuffer({ size: (a.array.byteLength + 3) & ~3, usage: GPUBufferUsage.INDEX, mappedAtCreation: true })
      new Uint8Array(b.getMappedRange()).set(new Uint8Array(a.array.buffer, a.array.byteOffset, a.array.byteLength))
      b.unmap()
      this.index.set(a, b)
      this.indexes.add(b)
    }
    return b
  }

  private readonly followed = new WeakSet<THREE.BufferGeometry | THREE.InstancedMesh>()
  /** A toy taken away takes its buffers with it. */
  private follow(geo: THREE.BufferGeometry) {
    if (this.followed.has(geo)) return
    this.followed.add(geo)
    geo.addEventListener('dispose', this.forget)
  }
  /** Where its copies stand, and their colors, belong to the mesh and go with it, not with the geometry. */
  private followCopies(mesh: THREE.InstancedMesh) {
    if (this.followed.has(mesh)) return
    this.followed.add(mesh)
    mesh.addEventListener('dispose', this.forgetCopies)
  }
  private readonly forgetCopies = ({ target: mesh }: { target: THREE.InstancedMesh }) => {
    mesh.removeEventListener('dispose', this.forgetCopies)
    this.followed.delete(mesh)
    this.release(mesh.instanceMatrix)
    if (mesh.instanceColor) this.release(mesh.instanceColor)
  }
  private release(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
    const src: object = 'data' in a ? a.data : a
    this.streams.get(src)?.destroy()
    this.streams.delete(src)
  }
  private readonly forget = ({ target: geo }: { target: THREE.BufferGeometry }) => {
    geo.removeEventListener('dispose', this.forget)
    this.followed.delete(geo)
    for (const a of Object.values(geo.attributes)) this.release(a)
    const b = geo.index && this.index.get(geo.index)
    if (geo.index && b) {
      b.destroy()
      this.index.delete(geo.index)
      this.indexes.delete(b)
    }
  }

  /** List what is on stage, upload what moved, and write each draw's uniforms. */
  collect(scene: THREE.Object3D, eye: THREE.Vector3, frame: number) {
    this.opaque.length = this.clear.length = 0
    this.waiting = false
    let n = 0
    const at = new THREE.Vector3()
    const add = (mesh: THREE.Mesh, mat: Surface, start: number, count: number) => {
      if (count <= 0 || !mat.visible) return
      at.setFromMatrixPosition(mesh.matrixWorld)
      ;(mat.transparent ? this.clear : this.opaque).push({ mesh, mat, start, count, offset: n++, order: mesh.renderOrder, far: at.distanceToSquared(eye) })
    }
    scene.updateMatrixWorld()
    scene.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const mesh = o as THREE.Mesh
      if (mesh instanceof THREE.InstancedMesh && mesh.count === 0 && !this.warming) return
      const geo = mesh.geometry
      this.follow(geo)
      if (mesh instanceof THREE.InstancedMesh) this.followCopies(mesh)
      const total = geo.index ? geo.index.count : geo.attributes.position.count
      if (Array.isArray(mesh.material)) {
        for (const g of geo.groups) {
          const m = mesh.material[g.materialIndex ?? 0]
          if (isSurface(m)) add(mesh, m, g.start, Math.min(g.count, total - g.start))
        }
      } else if (isSurface(mesh.material)) {
        const { start, count } = geo.drawRange
        add(mesh, mesh.material, start, Math.min(count, total - start))
      }
    })
    this.clear.sort((a, b) => a.order - b.order || b.far - a.far)
    this.things = this.opaque.length
    if (n > this.capacity) {
      while (n > this.capacity) this.capacity *= 2
      this.uniforms.destroy()
      this.uniforms = this.makeUniforms()
      this.drawGroup = this.makeGroup()
      this.words = new Float32Array(this.capacity * WORDS)
    }
    for (const it of this.opaque) this.describe(it, frame)
    for (const it of this.clear) this.describe(it, frame)
    if (n) this.gpu.device.queue.writeBuffer(this.uniforms, 0, this.words.buffer as ArrayBuffer, 0, n * STRIDE)
  }

  private describe({ mesh, mat, offset }: Item, frame: number) {
    let t = this.turns.get(mesh)
    if (!t) this.turns.set(mesh, (t = { old: Float32Array.from(mesh.matrixWorld.elements), now: Float32Array.from(mesh.matrixWorld.elements), frame }))
    else if (t.frame !== frame) {
      // Back on stage after a while away: it did not fly here.
      if (t.frame === frame - 1) t.old.set(t.now)
      else t.old.set(mesh.matrixWorld.elements)
      t.now.set(mesh.matrixWorld.elements)
      t.frame = frame
    }
    const w = this.words
    const i = offset * WORDS
    w.set(t.now, i)
    w.set(t.old, i + 16)
    const { color: c, second: s, wind } = mat
    w.set([c.r, c.g, c.b, mat.alpha.value, s.r, s.g, s.b, mat.rough, mat.gloss, mat.wrap, mat.gummy, mat.glow], i + 32)
    w.set([KIND[mat.kind], (mesh.userData.onTop as number | undefined) ?? 0, mat.paint, mat.lamp], i + 44)
    w.set([mat.more.x, mat.more.y, mat.more.z, mat.more.w], i + 48)
    if (wind) w.set([wind.k.value, wind.out.value, wind.time.value, wind.look], i + 52)
    else w.set([0, 0, 0, 0], i + 52)
  }

  /** Bind a mesh's buffers; answers its pipeline, or null while that is being made. */
  private ready(it: Item, pass: Pass): { p: GPURenderPipeline; buffers: GPUBuffer[] } | null {
    const { mesh, mat } = it
    const a = mesh.geometry.attributes as Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined>
    const frame = this.frame
    const inst = mesh instanceof THREE.InstancedMesh ? mesh : null
    const { gpu } = this
    const of = (x: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null | undefined, none: GPUBuffer) => (x ? this.stream(x, frame).now : none)
    const pos = this.stream(a.position!, frame)
    let layout: GPUVertexBufferLayout[]
    let buffers: GPUBuffer[]
    let vertex: string
    let key: string
    const scenery = a.aCol
    if (mat.kind === 'mini') {
      layout = [vbuf(12, [[0, 0, 'float32x3']]), vbuf(12, [[1, 0, 'float32x3']]), vbuf(16, [[2, 0, 'float32x4']]), vbuf(12, [[3, 0, 'float32x3']])]
      buffers = [pos.now, of(a.normal, this.zeros), of(a.rest, this.zeros), pos.was(frame)]
      vertex = pass === 'shadow' ? 'vsCastMini' : 'vsMini'
      key = ''
    } else if (scenery) {
      layout = [
        vbuf(12, [[0, 0, 'float32x3']]), vbuf(12, [[1, 0, 'float32x3']]), vbuf(a.uv ? 8 : 0, [[2, 0, 'float32x2']]),
        vbuf(40, [[3, 0, 'float32x3'], [4, 12, 'float32x3'], [5, 24, 'float32x4']]),
        vbuf(64, matrix(6), true), vbuf(48, [[10, 0, 'float32x4'], [11, 16, 'float32x4'], [12, 32, 'float32'], [13, 36, 'float32x3']], true),
      ]
      buffers = [pos.now, of(a.normal, this.zeros), of(a.uv, this.zeros), of(scenery, this.ones), of(inst?.instanceMatrix, this.identity), of(a.iBase, this.zeros)]
      vertex = 'vsScene'
      key = a.uv ? 'u' : ''
    } else {
      const m = inst ? this.stream(inst.instanceMatrix, frame) : null
      const tint = inst?.instanceColor
      const at = a.rest ?? a.position
      layout = [
        vbuf(12, [[0, 0, 'float32x3']]), vbuf(a.normal ? 12 : 0, [[1, 0, 'float32x3']]), vbuf(a.uv ? 8 : 0, [[2, 0, 'float32x2']]),
        vbuf(m ? 64 : 0, matrix(3), true), vbuf(tint ? 12 : 0, [[7, 0, 'float32x3']], true),
        vbuf(12, [[8, 0, 'float32x3']]), vbuf(m ? 64 : 0, matrix(9), true), vbuf(12, [[13, 0, 'float32x3']]),
      ]
      buffers = [
        pos.now, of(a.normal, this.zeros), of(a.uv, this.zeros), m?.now ?? this.identity, of(tint, this.ones),
        pos.was(frame), m?.was(frame) ?? this.identity, of(at, this.zeros),
      ]
      vertex = pass === 'shadow' ? 'vsCast' : 'vsThing'
      key = `${a.normal ? 'n' : ''}${a.uv ? 'u' : ''}${m ? 'i' : ''}${tint ? 't' : ''}`
    }
    const side = cull(mat)
    const mini = mat.kind === 'mini'
    const module = mini ? gpu.mini(this.id) : gpu.things
    const name = [pass, pass === 'card' && mat.transparent ? 'clear' : '', vertex, mini ? this.id : '', mat.kind === 'net' ? 'net' : '', mat.adds ? 'add' : '', side, key].join(BASE)
    const p = gpu.raster(name, () => ({
      label: name,
      layout: mini ? this.pipeline.mini : pass === 'light' ? this.pipeline.clear : this.pipeline.thing,
      vertex: { module, entryPoint: vertex, buffers: layout },
      primitive: { topology: 'triangle-list', cullMode: side },
      ...(pass === 'card' ? { multisample: { count: 4 } } : {}),
      ...(pass === 'shadow'
        ? { depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.5 } }
        : pass === 'buffers'
          ? {
              depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' },
              fragment: { module, entryPoint: mini ? 'fsMini' : scenery ? 'fsScene' : mat.kind === 'net' ? 'fsNet' : 'fsThing', targets: BUFFERS.map((format) => ({ format })) },
            }
          : pass === 'card'
            ? {
              depthStencil: { format: DEPTH, depthWriteEnabled: !mat.transparent, depthCompare: 'less' },
              fragment: { module, entryPoint: 'fsCard', targets: [{ format: gpu.format, blend: { color: OVER, alpha: OVER } }] },
            }
            : {
              fragment: {
                module, entryPoint: 'fsClear',
                targets: [{ format: HDR, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }],
              },
            }),
    }))
    if (!p) {
      this.waiting = true
      return null
    }
    return { p, buffers }
  }

  private frame = 0
  /** Listing for `warm`: what draws nothing yet counts too. */
  private warming = false
  /**
   * Draw one pass. `groups` are the frame's bind groups: for things, for the litter, and what the see-through
   * test their depth against.
   */
  draw(r: GPURenderPassEncoder, pass: Pass, frame: number, groups: { frame: GPUBindGroup; mini?: GPUBindGroup; depth?: GPUBindGroup }) {
    this.frame = frame
    let last: GPURenderPipeline | null = null
    for (const it of pass === 'light' ? this.clear : pass === 'card' ? [...this.opaque, ...this.clear] : this.opaque) {
      if (pass === 'shadow' && (!it.mat.casts || it.mat.kind === 'scene')) continue
      const made = this.ready(it, pass)
      if (!made) continue
      if (made.p !== last) r.setPipeline((last = made.p))
      if (it.mat.kind === 'mini') {
        if (groups.mini) r.setBindGroup(0, groups.mini)
      }
      else {
        r.setBindGroup(0, groups.frame)
        r.setBindGroup(1, this.drawGroup, [it.offset * STRIDE])
        if (groups.depth) r.setBindGroup(2, groups.depth)
      }
      made.buffers.forEach((b, i) => r.setVertexBuffer(i, b))
      const { mesh } = it
      const copies = mesh instanceof THREE.InstancedMesh ? mesh.count : 1
      const { index } = mesh.geometry
      if (index) {
        r.setIndexBuffer(this.indexOf(index), index.array instanceof Uint32Array ? 'uint32' : 'uint16')
        r.drawIndexed(it.count, copies, it.start)
      } else r.draw(it.count, copies, it.start)
    }
  }

  /** Ask for every pipeline the meshes under `scene` will want, shown or not. */
  warm(scene: THREE.Object3D) {
    const eye = new THREE.Vector3()
    const hidden: THREE.Object3D[] = []
    scene.traverse((o) => {
      if (o.visible) return
      o.visible = true
      hidden.push(o)
    })
    this.warming = true
    this.collect(scene, eye, this.frame)
    this.warming = false
    for (const it of this.opaque) {
      this.ready(it, 'buffers')
      if (it.mat.casts && it.mat.kind !== 'scene') this.ready(it, 'shadow')
    }
    for (const it of this.clear) this.ready(it, 'light')
    for (const o of hidden) o.visible = false
  }

  dispose() {
    for (const s of this.streams.values()) s.destroy()
    for (const b of [...this.indexes, this.zeros, this.ones, this.identity, this.uniforms]) b.destroy()
    this.streams.clear()
  }
}
