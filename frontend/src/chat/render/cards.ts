/**
 * Toys on nothing, for the toy box's cards: one mesh group in one small transparent canvas, under one light.
 * On WebGPU it borrows the stage's device, buffers and `fsCard`; elsewhere three.js's own renderer stands in.
 */
import * as THREE from 'three'
import { AT, FLOATS } from './frame'
import { DEPTH, gpuContext, openGpu } from './gpu'
import { Meshes } from './meshes'

export interface CardPainter {
  night: boolean
  /** Draw `scene`. False while something it needs is still being built: ask again next frame. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean
  dispose(): void
}

export async function createCardPainter(canvas: HTMLCanvasElement): Promise<CardPainter> {
  const gpu = await openGpu()
  const ctx = gpu && gpuContext(canvas)
  if (!gpu || !ctx) return (await import('./cardsFallback')).plainCards(canvas)
  const { device, format, layouts } = gpu
  ctx.configure({ device, format, alphaMode: 'premultiplied' })
  const size = [canvas.width, canvas.height]
  const target = (f: GPUTextureFormat) => device.createTexture({ size, format: f, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT })
  const color = target(format)
  const depth = target(DEPTH)
  const block = device.createBuffer({ size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const group = device.createBindGroup({ layout: layouts.frame, entries: [{ binding: 0, resource: { buffer: block } }] })
  const meshes = new Meshes(gpu, 'mochi')
  const data = new Float32Array(FLOATS)
  let frame = 0
  const painter: CardPainter = {
    night: false,
    render(scene, camera) {
      camera.updateMatrixWorld()
      const e = camera.matrixWorld.elements
      data.set([canvas.width, canvas.height, canvas.width, canvas.height], AT.res)
      data.set([e[12], e[13], e[14], 0, e[0], e[1], e[2], 0, e[4], e[5], e[6], 0], AT.camP)
      data.set([-e[8], -e[9], -e[10], Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))], AT.camF)
      data[AT.misc] = painter.night ? 1 : 0
      device.queue.writeBuffer(block, 0, data)
      meshes.collect(scene, camera.position, ++frame)
      const enc = device.createCommandEncoder()
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: color.createView(), resolveTarget: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      })
      meshes.draw(pass, 'card', frame, { frame: group })
      pass.end()
      device.queue.submit([enc.finish()])
      return !meshes.waiting
    },
    dispose() {
      meshes.dispose()
      for (const x of [color, depth, block]) x.destroy()
      ctx.unconfigure()
    },
  }
  return painter
}
