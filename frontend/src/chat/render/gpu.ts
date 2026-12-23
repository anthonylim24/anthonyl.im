/**
 * The GPU device and every pipeline, kept for the life of the page: a rebuilt stage (another character,
 * another graphics level) finds them made.
 */
import type { CharacterId } from '../body/shapes'
import { miniCode, photonCode, pictureCode, postCode, thingsCode } from './shaders'

/** WebGPU's flag objects, which TypeScript's DOM library leaves out. */
declare global {
  const GPUBufferUsage: Record<'MAP_READ' | 'MAP_WRITE' | 'COPY_SRC' | 'COPY_DST' | 'INDEX' | 'VERTEX' | 'UNIFORM' | 'STORAGE' | 'INDIRECT' | 'QUERY_RESOLVE', number>
  const GPUTextureUsage: Record<'COPY_SRC' | 'COPY_DST' | 'TEXTURE_BINDING' | 'STORAGE_BINDING' | 'RENDER_ATTACHMENT', number>
  const GPUShaderStage: Record<'VERTEX' | 'FRAGMENT' | 'COMPUTE', number>
  const GPUMapMode: Record<'READ' | 'WRITE', number>
}

export const gpuContext = (canvas: HTMLCanvasElement) => canvas.getContext('webgpu') as unknown as GPUCanvasContext | null

export const HDR: GPUTextureFormat = 'rgba16float'
export const DEPTH: GPUTextureFormat = 'depth32float'
/** What things leave for the picture: color and roughness; normal, distance and glow; gloss, wrap, gel and front; velocity. */
export const BUFFERS: GPUTextureFormat[] = ['rgba8unorm', HDR, 'rgba8unorm', 'rg16float']
/** Photon map's side in texels. */
export const SIDE = 384

/**
 * Tells whoever is listening that the device was lost. The device outlives every scene and its `lost` promise
 * holds all that waits on it, so only this waits there: a scene stops listening when it goes, and is let go of.
 */
export function lossOf(device: Pick<GPUDevice, 'lost'>) {
  const listeners = new Set<(reason: string) => void>()
  let lost: string | null = null
  void device.lost.then((info) => {
    lost = `webgpu: ${info.reason} ${info.message}`.trim()
    for (const fn of listeners) fn(lost)
    listeners.clear()
  })
  /** Answers how to stop listening. */
  return (fn: (reason: string) => void) => {
    if (lost !== null) fn(lost)
    else listeners.add(fn)
    return () => void listeners.delete(fn)
  }
}

/** Where the picture is drawn: at home, at a place, or crossing from one to the other. */
export type Where = 0 | 1 | 2
export type Gpu = {
  device: GPUDevice
  format: GPUTextureFormat
  timed: boolean
  linear: GPUSampler
  compare: GPUSampler
  /** Bind groups 0 of the picture and the photons, 0 and 1 of the things, 2 of the see-through ones. */
  layouts: { picture: GPUBindGroupLayout; bins: GPUBindGroupLayout; frame: GPUBindGroupLayout; draw: GPUBindGroupLayout; depth: GPUBindGroupLayout }
  things: GPUShaderModule
  post: { taa: GPURenderPipeline; dof: GPURenderPipeline; down: GPURenderPipeline; up: GPURenderPipeline; show: GPURenderPipeline; settle: GPUComputePipeline }
  picture(id: CharacterId, where: Where, full: boolean): Promise<GPURenderPipeline>
  photons(id: CharacterId, where: Where): Promise<GPUComputePipeline>
  mini(id: CharacterId): GPUShaderModule
  /** A raster pipeline, made on first use and kept under `key`. */
  raster(key: string, make: () => GPURenderPipelineDescriptor): GPURenderPipeline | null
  onLost: ReturnType<typeof lossOf>
  /** Every pipeline asked for so far is built. */
  settled(): Promise<void>
}

async function open(): Promise<Gpu | null> {
  if (!navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null)
  if (!adapter) return null
  const timed = import.meta.env.DEV && adapter.features.has('timestamp-query')
  const device = await adapter.requestDevice({ requiredFeatures: timed ? ['timestamp-query'] : [] }).catch(() => null)
  if (!device) return null
  if (import.meta.env.DEV) device.addEventListener('uncapturederror', (e) => console.error('[webgpu]', e.error.message))
  const format = navigator.gpu.getPreferredCanvasFormat()

  const modules = new Map<string, GPUShaderModule>()
  const module = (label: string, code: () => string) => {
    let m = modules.get(label)
    if (!m) {
      const text = code()
      modules.set(label, (m = device.createShaderModule({ label, code: text })))
      if (import.meta.env.DEV) {
        void m.getCompilationInfo().then(({ messages }) => {
          const lines = text.split('\n')
          for (const e of messages) if (e.type === 'error') console.error(`[wgsl ${label}] ${e.lineNum}: ${e.message}\n  ${lines[e.lineNum - 1]}`)
        })
      }
    }
    return m
  }

  const F = GPUShaderStage.FRAGMENT
  const FC = F | GPUShaderStage.COMPUTE
  const FV = F | GPUShaderStage.VERTEX
  const layout = (label: string, entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ label, entries })
  const read = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: FC, texture: { sampleType: 'unfilterable-float' } })
  const layouts = {
    picture: layout('picture', [
      { binding: 0, visibility: FC | GPUShaderStage.VERTEX, buffer: {} },
      { binding: 1, visibility: FC, sampler: {} },
      { binding: 2, visibility: FC, texture: {} },
      { binding: 3, visibility: FC, texture: { viewDimension: '3d' } },
      read(4), read(5), read(6), read(7),
      { binding: 8, visibility: FC, texture: { sampleType: 'depth' } },
      { binding: 9, visibility: FC, sampler: { type: 'comparison' } },
    ]),
    bins: layout('bins', [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }]),
    frame: layout('frame', [{ binding: 0, visibility: FV, buffer: {} }]),
    draw: layout('draw', [{ binding: 0, visibility: FV, buffer: { hasDynamicOffset: true, minBindingSize: 224 } }]),
    depth: layout('depth', [{ binding: 0, visibility: F, texture: { sampleType: 'unfilterable-float' } }]),
  }
  const pictureLayout = device.createPipelineLayout({ bindGroupLayouts: [layouts.picture] })
  const photonLayout = device.createPipelineLayout({ bindGroupLayouts: [layouts.picture, layouts.bins] })

  const p = module('post', () => postCode)
  const pass = (entryPoint: string, target: GPUColorTargetState) =>
    device.createRenderPipelineAsync({ label: entryPoint, layout: 'auto', vertex: { module: p }, fragment: { module: p, entryPoint, targets: [target] } })
  const glow: GPUBlendState = { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: {} }
  const [taa, dof, down, up, show, settle] = await Promise.all([
    pass('taa', { format: HDR }), pass('dof', { format: HDR }), pass('down', { format: HDR }), pass('up', { format: HDR, blend: glow }), pass('show', { format }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: p, entryPoint: 'settle', constants: { SIDE } } }),
  ])

  const kept = new Map<string, Promise<unknown>>()
  const keep = <T>(key: string, make: () => Promise<T>): Promise<T> => {
    let made = kept.get(key) as Promise<T> | undefined
    if (!made) kept.set(key, (made = make()))
    return made
  }
  const rasters = new Map<string, GPURenderPipeline | null>()
  return {
    device, format, timed, layouts,
    onLost: lossOf(device),
    linear: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    compare: device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' }),
    things: module('things', () => thingsCode),
    post: { taa, dof, down, up, show, settle },
    picture: (id, where, full) =>
      keep(`${id}|${where}|${full}`, () => {
        const m = module(`${id} picture`, () => pictureCode(id))
        return device.createRenderPipelineAsync({
          label: `${id} ${where}`, layout: pictureLayout, vertex: { module: m },
          fragment: { module: m, constants: { WHERE: where, FULL: full ? 1 : 0 }, targets: [{ format: HDR }, { format: HDR }] },
        })
      }),
    photons: (id, where) =>
      keep(`${id}|${where}|photons`, () => {
        const m = module(`${id} photons`, () => photonCode(id))
        return device.createComputePipelineAsync({ label: `${id} photons`, layout: photonLayout, compute: { module: m, constants: { SIDE, WHERE: where } } })
      }),
    mini: (id) => module(`${id} mini`, () => miniCode(id)),
    raster(key, make) {
      const known = rasters.get(key)
      if (known !== undefined) return known
      // Built off the main thread; what needs it goes undrawn for the frame or two that takes.
      rasters.set(key, null)
      void keep(key, () => device.createRenderPipelineAsync(make())).then((r) => rasters.set(key, r), (e) => console.error('[webgpu]', key, e))
      return null
    },
    async settled() {
      await Promise.all(kept.values())
    },
  }
}

let shared: Promise<Gpu | null> | null = null
/** The page's device, opened once; opened anew after it was lost. Null without WebGPU. */
export function openGpu(): Promise<Gpu | null> {
  if (!shared) {
    const mine = (shared = open())
    void mine.then((g) => {
      if (!g) return
      void g.device.lost.then(() => {
        if (shared === mine) shared = null
      })
    }, () => {
      if (shared === mine) shared = null
    })
  }
  return shared
}
