/**
 * Lim's renderer: one frame of the stage on WebGPU, made for a body of jelly.
 *
 *   things ─ raster into buffers (color, normal, gloss, velocity), and into the sun's shadow map
 *   sunlight ─ 147k photons bent through the jelly onto the floor: shadow, colored light and caustic in one
 *   picture ─ a ray a pixel: the jelly is a distance field bent by its soft body and lit by a walk through
 *             it; the set, the place and every thing are lit in the same shader, so light goes between them
 *   see-through ─ glass, beams, mist, particles, faded in against the picture's depth
 *   lens ─ resolve over time to the screen's own resolution, depth of field, bloom, film
 */
import * as THREE from 'three'
import type { CharacterId } from '../body/shapes'
import { FIELD } from '../body/lattice'
import { AT, FLOATS, FrameData, type Frame } from './frame'
import { BUFFERS, DEPTH, HDR, SIDE, gpuContext, openGpu, type Gpu, type Where } from './gpu'
import { Meshes } from './meshes'

/** How much a frame may cost: `full` adds bounced light, shafts and floor mirrors; `steps` walks the gel closer. */
export type Quality = { full: boolean; steps: number; dof: boolean; photons: boolean }
export const QUALITY: Record<'high' | 'mid' | 'low', Quality> = {
  high: { full: true, steps: 8, dof: true, photons: true },
  mid: { full: false, steps: 6, dof: true, photons: true },
  low: { full: false, steps: 4, dof: false, photons: true },
}

export interface Painter {
  readonly kind: 'webgpu' | 'webgl'
  quality: Quality
  /** GPU time of recent frames in ms, or 0 where it cannot be told. */
  readonly gpuMs: number
  /** Builds everything the first frame needs. */
  compile(scene: THREE.Scene, away: boolean): Promise<void>
  /** Builds what the meshes under `group` need, on stage or not, so their first frame waits for nothing. */
  warm(group: THREE.Object3D): Promise<unknown>
  render(frame: Frame): void
  /** Canvas pixels, and how many of them a side are traced (the resolve makes up the rest). */
  resize(w: number, h: number, scale: number): void
  /** The next picture shares nothing with the last (a cut, a reduced-motion still). */
  cut(): void
  /** Resolves once the GPU has drawn all it was given. */
  idle(): Promise<unknown>
  onLost(fn: (reason: string) => void): void
  dispose(): void
}

const BLOOMS = 5
const SHADOWS = 1024
const LOOK_DOF = AT.look + 2
/** Frames a still picture is resolved over. */
export const STILL_FRAMES = 24
const halton = (i: number, b: number) => {
  let f = 1
  let r = 0
  while (i > 0) {
    f /= b
    r += f * (i % b)
    i = Math.floor(i / b)
  }
  return r - 0.5
}
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2), halton(i + 1, 3)] as const)

export async function createPainter(canvas: HTMLCanvasElement, id: CharacterId, quality: Quality): Promise<Painter | null> {
  const gpu = await openGpu()
  const ctx = gpu && gpuContext(canvas)
  return gpu && ctx ? new WebGpuPainter(gpu, ctx, id, quality) : null
}

class WebGpuPainter implements Painter {
  readonly kind = 'webgpu' as const
  gpuMs = 0
  private readonly uniform = new FrameData()
  private readonly meshes: Meshes
  private readonly block: GPUBuffer
  private readonly bins: GPUBuffer
  private readonly floor: GPUTexture[]
  private readonly bend: GPUTexture
  private readonly half = new Uint16Array(FIELD ** 3 * 4)
  private readonly shade: GPUTexture
  private readonly none: GPUTextureView
  private buffers: GPUTexture[] = []
  private depth!: GPUTexture
  private color!: GPUTexture
  private motion!: GPUTexture
  private history: GPUTexture[] = []
  private lens!: GPUTexture
  private blooms: GPUTexture[] = []
  private size = { w: 0, h: 0, outW: 0, outH: 0 }
  private frame = 0
  /** Frames since the last cut: the resolve starts over at 0. */
  private age = 0
  private gone = false
  private readonly losers: ((reason: string) => void)[] = []
  private lost: string | null = null
  private readonly unlisten: () => void
  private readonly clock: { set: GPUQuerySet; into: GPUBuffer; read: GPUBuffer; busy: boolean } | null
  private readonly built = new Map<string, { picture: GPURenderPipeline; photons: GPUComputePipeline } | null>()
  private shownWhere: Where = 0

  constructor(private readonly gpu: Gpu, private readonly ctx: GPUCanvasContext, private readonly id: CharacterId, public quality: Quality) {
    const d = gpu.device
    ctx.configure({ device: d, format: gpu.format, alphaMode: 'opaque' })
    this.meshes = new Meshes(gpu, id)
    this.block = d.createBuffer({ size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    this.bins = d.createBuffer({ size: SIDE * SIDE * 12, usage: GPUBufferUsage.STORAGE })
    this.floor = [0, 1].map(() => d.createTexture({ size: [SIDE, SIDE], format: HDR, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }))
    this.bend = d.createTexture({ size: [FIELD, FIELD, FIELD], dimension: '3d', format: HDR, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
    this.shade = d.createTexture({ size: [SHADOWS, SHADOWS], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
    this.none = d.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING }).createView()
    this.clock = gpu.timed ? {
      set: d.createQuerySet({ type: 'timestamp', count: 2 }), busy: false,
      into: d.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
      read: d.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
    } : null
    this.unlisten = gpu.onLost((reason) => {
      this.lost = reason
      for (const fn of this.losers.splice(0)) fn(reason)
    })
  }

  private key = (where: Where) => `${where}|${this.quality.full}`
  /** The pipelines for `where`, or null while they are being made (asking starts that). */
  private at(where: Where) {
    const key = this.key(where)
    const known = this.built.get(key)
    if (known !== undefined) return known
    this.built.set(key, null)
    void this.build(where).catch((e: unknown) => console.error('[webgpu]', e))
    return null
  }
  private async build(where: Where) {
    const key = this.key(where)
    const [picture, photons] = await Promise.all([this.gpu.picture(this.id, where, this.quality.full), this.gpu.photons(this.id, where)])
    this.built.set(key, { picture, photons })
  }

  async compile(scene: THREE.Scene, away: boolean) {
    const first: Where = away ? 1 : 0
    this.shownWhere = first
    this.meshes.warm(scene)
    await Promise.all([this.build(first), this.gpu.settled()])
    // The other two build while the page is already in use: a trip to a place finds them ready.
    void Promise.all([this.build(2), this.build(away ? 0 : 1)]).catch(() => {})
  }

  warm(group: THREE.Object3D) {
    this.meshes.warm(group)
    return this.gpu.settled()
  }

  resize(outW: number, outH: number, scale: number) {
    const w = Math.max(1, Math.round(outW * scale))
    const h = Math.max(1, Math.round(outH * scale))
    const s = this.size
    if (s.w === w && s.h === h && s.outW === outW && s.outH === outH) return
    const d = this.gpu.device
    const make = (w: number, h: number, format = HDR) =>
      d.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
    if (s.w !== w || s.h !== h) {
      for (const t of [...this.buffers, this.depth, this.color, this.motion]) t?.destroy()
      this.buffers = BUFFERS.map((f) => make(w, h, f))
      this.depth = make(w, h, DEPTH)
      this.color = make(w, h)
      this.motion = make(w, h)
    }
    if (s.outW !== outW || s.outH !== outH) {
      for (const t of [...this.history, this.lens, ...this.blooms]) t?.destroy()
      this.history = [make(outW, outH), make(outW, outH)]
      this.lens = make(outW, outH)
      this.blooms = Array.from({ length: BLOOMS }, (_, i) => make(outW >> (i + 1), outH >> (i + 1)))
      const canvas = this.ctx.canvas
      canvas.width = outW
      canvas.height = outH
      this.cut()
    }
    this.size = { w, h, outW, outH }
  }

  cut() {
    this.age = 0
    this.uniform.reset()
  }

  render(f: Frame) {
    if (this.gone || this.lost !== null || !this.size.w) return
    const away = f.pu.amount.value
    const want: Where = away < 0.004 ? 0 : away > 0.996 ? 1 : 2
    // Until the crossing is built, stay where the last frame was.
    const where = this.at(want) ? want : this.shownWhere
    const pipes = this.at(where)
    if (!pipes) return
    this.shownWhere = where
    const { gpu, meshes, size } = this
    const d = gpu.device
    const n = this.frame++
    const age = this.age++

    meshes.collect(f.scene, f.camera.position, n)
    const data = this.uniform.write(f, size, JITTER[n % 16], age, this.quality.steps, meshes.things)
    if (!this.quality.dof) data[LOOK_DOF] = 0
    d.queue.writeBuffer(this.block, 0, data)
    const { field } = f.body
    for (let i = 0; i < field.length; i++) this.half[i] = THREE.DataUtils.toHalfFloat(field[i])
    d.queue.writeTexture({ texture: this.bend }, this.half, { bytesPerRow: FIELD * 8, rowsPerImage: FIELD }, [FIELD, FIELD, FIELD])

    const enc = d.createCommandEncoder()
    const u = { buffer: this.block }
    const [from, to] = n & 1 ? [1, 0] : [0, 1]
    const group = (floor: GPUTexture, g: GPUTextureView[], shade: GPUTexture | null) =>
      d.createBindGroup({
        layout: gpu.layouts.picture,
        entries: [u, gpu.linear, floor.createView(), this.bend.createView(), ...g, (shade ?? this.shade).createView(), gpu.compare].map((resource, binding) => ({ binding, resource })),
      })
    const none = [this.none, this.none, this.none, this.none]
    const clock = this.clock && !this.clock.busy ? this.clock : null

    // What things there are, and what the sun sees of them.
    const frameGroup = d.createBindGroup({ layout: gpu.layouts.frame, entries: [{ binding: 0, resource: u }] })
    const r0 = enc.beginRenderPass({
      colorAttachments: this.buffers.map((t) => ({ view: t.createView(), loadOp: 'clear' as const, storeOp: 'store' as const, clearValue: [0, 0, 0, 0] })),
      depthStencilAttachment: { view: this.depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      ...(clock && { timestampWrites: { querySet: clock.set, beginningOfPassWriteIndex: 0 } }),
    })
    const mini = group(this.floor[from], none, null)
    if (meshes.things) meshes.draw(r0, 'buffers', n, { frame: frameGroup, mini })
    r0.end()
    if (meshes.things) {
      const r = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: this.shade.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } })
      meshes.draw(r, 'shadow', n, { frame: frameGroup, mini: this.casting() })
      r.end()
    }

    const c = enc.beginComputePass()
    if (this.quality.photons) {
      c.setPipeline(pipes.photons)
      c.setBindGroup(0, mini)
      c.setBindGroup(1, d.createBindGroup({ layout: gpu.layouts.bins, entries: [{ binding: 0, resource: { buffer: this.bins } }] }))
      c.dispatchWorkgroups(SIDE / 8, SIDE / 8)
    }
    const bind = (p: GPURenderPipeline | GPUComputePipeline, entries: [number, GPUBindingResource][]) =>
      d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: entries.map(([binding, resource]) => ({ binding, resource })) })
    const { settle, taa, dof, down, up, show } = gpu.post
    c.setPipeline(settle)
    c.setBindGroup(0, bind(settle, [[0, u], [2, this.floor[from].createView()], [4, { buffer: this.bins }], [5, this.floor[to].createView()]]))
    c.dispatchWorkgroups(SIDE / 8, SIDE / 8)
    c.end()

    const r1 = enc.beginRenderPass({
      colorAttachments: [this.color, this.motion].map((t) => ({ view: t.createView(), loadOp: 'clear' as const, storeOp: 'store' as const })),
    })
    r1.setPipeline(pipes.picture)
    r1.setBindGroup(0, group(this.floor[to], this.buffers.map((t) => t.createView()), this.shade))
    r1.draw(3)
    r1.end()

    const depth = d.createBindGroup({ layout: gpu.layouts.depth, entries: [{ binding: 0, resource: this.motion.createView() }] })
    const r2 = enc.beginRenderPass({ colorAttachments: [{ view: this.color.createView(), loadOp: 'load', storeOp: 'store' }] })
    meshes.draw(r2, 'light', n, { frame: frameGroup, mini, depth })
    r2.end()

    const draw = (p: GPURenderPipeline, target: GPUTexture, entries: [number, GPUBindingResource][], load: GPULoadOp = 'clear', last = false) => {
      const r = enc.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: 'store' }],
        ...(last && clock && { timestampWrites: { querySet: clock.set, endOfPassWriteIndex: 1 } }),
      })
      r.setPipeline(p)
      r.setBindGroup(0, bind(p, entries))
      r.draw(3)
      r.end()
    }
    const s = gpu.linear
    const tex = (t: GPUTexture) => t.createView()
    draw(taa, this.history[to], [[0, u], [1, s], [2, tex(this.color)], [3, tex(this.history[from])], [6, tex(this.motion)]])
    const sharp = this.quality.dof ? this.lens : this.history[to]
    if (this.quality.dof) draw(dof, this.lens, [[0, u], [1, s], [2, tex(this.history[to])]])
    this.blooms.forEach((b, i) => draw(down, b, [[1, s], [2, tex(i ? this.blooms[i - 1] : sharp)]]))
    for (let i = BLOOMS - 1; i > 0; i--) draw(up, this.blooms[i - 1], [[1, s], [2, tex(this.blooms[i])]], 'load')
    draw(show, this.ctx.getCurrentTexture(), [[0, u], [1, s], [2, tex(sharp)], [3, tex(this.blooms[0])]], 'clear', true)
    if (clock) {
      enc.resolveQuerySet(clock.set, 0, 2, clock.into, 0)
      enc.copyBufferToBuffer(clock.into, 0, clock.read, 0, 16)
    }
    d.queue.submit([enc.finish()])
    if (clock) this.time(clock)
  }

  /** The litter's bind group for the shadow pass, where the shadow map itself is being drawn. */
  private spare: GPUTexture | null = null
  private casting() {
    const d = this.gpu.device
    this.spare ??= d.createTexture({ size: [1, 1], format: DEPTH, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT })
    const { linear, compare, layouts } = this.gpu
    return d.createBindGroup({
      layout: layouts.picture,
      entries: [{ buffer: this.block }, linear, this.floor[0].createView(), this.bend.createView(), this.none, this.none, this.none, this.none, this.spare.createView(), compare]
        .map((resource, binding) => ({ binding, resource })),
    })
  }

  private time(q: NonNullable<WebGpuPainter['clock']>) {
    q.busy = true
    q.read.mapAsync(GPUMapMode.READ).then(() => {
      const [a, b] = new BigInt64Array(q.read.getMappedRange())
      q.read.unmap()
      q.busy = false
      const ms = Number(b - a) / 1e6
      if (ms > 0 && ms < 500) this.gpuMs = this.gpuMs ? this.gpuMs * 0.93 + ms * 0.07 : ms
    }, () => {})
  }

  idle() {
    return this.gpu.device.queue.onSubmittedWorkDone()
  }
  onLost(fn: (reason: string) => void) {
    if (this.lost !== null) fn(this.lost)
    else this.losers.push(fn)
  }
  dispose() {
    this.gone = true
    this.unlisten()
    this.losers.length = 0
    this.meshes.dispose()
    for (const b of [this.block, this.bins]) b.destroy()
    for (const t of [...this.floor, this.bend, this.shade, this.spare, ...this.buffers, this.depth, this.color, this.motion, ...this.history, this.lens, ...this.blooms]) t?.destroy()
    this.ctx.unconfigure()
  }
}

