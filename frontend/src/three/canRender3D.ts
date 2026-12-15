let capability: Promise<boolean> | undefined
/** The adapter the probe found, until a stage takes it: an adapter makes one device. */
let spare: GPUAdapter | null = null
const adapterOptions: GPURequestAdapterOptions & { featureLevel: 'compatibility' } = { featureLevel: 'compatibility' }

export const mayRender3D = () =>
  typeof navigator !== 'undefined' && ('gpu' in navigator || typeof WebGL2RenderingContext !== 'undefined')

async function probe() {
  try {
    const adapter = await navigator.gpu?.requestAdapter(adapterOptions)
    if (adapter) {
      spare = adapter
      return true
    }
  } catch {
    // WebGL2 can still work if the WebGPU probe fails.
  }
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

export function canRender3D(): Promise<boolean> {
  return capability ??= probe()
}

/**
 * The probe's WebGPU adapter, once, so the first stage skips asking again (three asks with the same
 * options). Null after that, or when the probe found WebGL2 only.
 */
export function takeAdapter(): GPUAdapter | null {
  const adapter = spare
  spare = null
  return adapter
}
