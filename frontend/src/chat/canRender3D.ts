/** WebGPU or WebGL2 is there to draw the live stage; without either the drawing stays. */
export const canRender3D = () =>
  typeof navigator !== 'undefined' && ('gpu' in navigator || typeof window.WebGL2RenderingContext !== 'undefined')
