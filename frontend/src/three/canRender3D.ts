let capability: Promise<boolean> | undefined
const adapterOptions: GPURequestAdapterOptions & { featureLevel: 'compatibility' } = { featureLevel: 'compatibility' }

export const mayRender3D = () =>
  typeof navigator !== 'undefined' && ('gpu' in navigator || typeof WebGL2RenderingContext !== 'undefined')

async function probe() {
  try {
    if (await navigator.gpu?.requestAdapter(adapterOptions)) return true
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
