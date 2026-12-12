// Measure the span of passes encoded in one synchronous batch. Passes can
// overlap on tile GPUs, so adding their durations would double count work.
export function measure() {
  const stats = window.sceneStats = { spans: [], draws: [], errors: [], active: false, devices: 0 }
  let draws = 0
  const end = () => {
    if (stats.active && draws) stats.draws.push(draws)
    draws = 0
    requestAnimationFrame(end)
  }
  requestAnimationFrame(end)
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!kind) continue
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = kind.prototype[name]
      if (!draw) continue
      kind.prototype[name] = function (...params) {
        draws++
        return draw.apply(this, params)
      }
    }
  }
  if (!window.GPUAdapter) return
  const request = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = async function (descriptor = {}) {
    const supported = this.features.has('timestamp-query')
    const requiredFeatures = [...new Set([...(descriptor.requiredFeatures ?? []), 'timestamp-query'])]
    const device = await request.call(this, supported ? { ...descriptor, requiredFeatures } : descriptor)
    stats.devices++
    device.addEventListener('uncapturederror', (e) => stats.errors.push(e.error.message))
    if (!supported) return device
    const queries = device.createQuerySet({ type: 'timestamp', count: 256 })
    const buffer = device.createBuffer({ size: 2048, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
    const read = device.createBuffer({ size: 2048, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    const create = device.createCommandEncoder.bind(device)
    let index = 0
    let busy = false
    async function collect() {
      const count = index
      index = 0
      busy = true
      try {
        const commands = create()
        commands.resolveQuerySet(queries, 0, count, buffer, 0)
        commands.copyBufferToBuffer(buffer, 0, read, 0, count * 8)
        device.queue.submit([commands.finish()])
        await read.mapAsync(GPUMapMode.READ)
        const times = Array.from(new BigUint64Array(read.getMappedRange(), 0, count), Number)
        read.unmap()
        const span = (Math.max(...times) - Math.min(...times)) / 1e6
        if (times.every((t) => t > 0) && span > 0) stats.spans.push(span)
      } catch (error) {
        if (stats.active) stats.errors.push(String(error))
      } finally {
        busy = false
      }
    }
    device.createCommandEncoder = (options) => {
      const encoder = create(options)
      for (const method of ['beginRenderPass', 'beginComputePass']) {
        const begin = encoder[method].bind(encoder)
        encoder[method] = (pass = {}) => {
          if (!stats.active || busy || index >= 256 || pass.timestampWrites) return begin(pass)
          if (!index) queueMicrotask(collect)
          return begin({ ...pass, timestampWrites: { querySet: queries, beginningOfPassWriteIndex: index++, endOfPassWriteIndex: index++ } })
        }
      }
      return encoder
    }
    return device
  }
}
