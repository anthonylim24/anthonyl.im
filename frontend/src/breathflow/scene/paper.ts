/**
 * The cotton paper the cat is painted on, as one texture the shaders share.
 *
 * BreathFlow's page already wears a paper tooth: `.bf-paper` in
 * styles/watercolor.css, an SVG fractal-noise height field lit from the upper
 * left, multiplied over everything. The scene builds its paper from that same
 * SVG, rasterised by the same browser, so pigment settles into exactly the
 * valleys the page shades and the painted area and the page read as one sheet.
 *
 *  - R: the lit tooth, as `.bf-paper` paints it (sRGB, before its opacity).
 *  - G: fine height (fibres; 0.5 mean): where granulating pigment settles.
 *  - B: broad height (0.5 mean): the sheet's slow undulation.
 */
import * as THREE from 'three/webgpu'

/** CSS px per tile, and the filter of `.bf-paper` (a test keeps them in step). */
export const PAPER_TILE = 320
/** The filter covers exactly one tile, so the stitched turbulence repeats seamlessly at 320 px. */
export const PAPER_REGION = "x='0' y='0' width='100%' height='100%'"
export const PAPER_TURBULENCE = "type='fractalNoise' baseFrequency='0.042' numOctaves='5' seed='11' stitchTiles='stitch'"
export const PAPER_LIGHT = "<feDiffuseLighting lighting-color='#fffaf0' surfaceScale='1.25' diffuseConstant='1.08'><feDistantLight azimuth='225' elevation='58'/></feDiffuseLighting>"
/** The light's colour, to put the tint back on the lit channel. */
export const PAPER_LIGHT_TINT: [number, number, number] = [1, 0xfa / 255, 0xf0 / 255]

const svg = (filter: string, attrs = '') =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${PAPER_TILE}' height='${PAPER_TILE}'><filter id='p' ${PAPER_REGION}${attrs}><feTurbulence ${PAPER_TURBULENCE}/>${filter}</filter><rect width='100%' height='100%' filter='url(#p)'/></svg>`,
  )

async function raster(src: string, size: number): Promise<Uint8ClampedArray> {
  const img = new Image()
  img.src = src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size).data
}

/** Separable box blur on a tiling single-channel field. */
function blur(src: Float32Array, size: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  const n = 2 * r + 1
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += src[y * size + ((x + k + size) % size)]
      tmp[y * size + x] = s / n
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += tmp[((y + k + size) % size) * size + x]
      out[y * size + x] = s / n
    }
  }
  return out
}

/** Map a field to bytes around 128, `spread` bytes per standard deviation. */
function normalise(f: Float32Array, spread: number): Uint8Array {
  let mean = 0
  for (const v of f) mean += v
  mean /= f.length
  let varSum = 0
  for (const v of f) varSum += (v - mean) ** 2
  const sd = Math.sqrt(varSum / f.length) || 1
  const out = new Uint8Array(f.length)
  for (let i = 0; i < f.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(128 + ((f[i] - mean) / sd) * spread)))
  return out
}

/**
 * The paper at `scale` texels per CSS px (the device pixel ratio, so the
 * tooth lines up with the page's own, which the browser rasterises per
 * device pixel).
 */
export async function paperTexture(scale: number): Promise<THREE.DataTexture> {
  const size = Math.round(PAPER_TILE * scale)
  const [lit, height] = await Promise.all([
    raster(svg(PAPER_LIGHT), size),
    // The light reads the turbulence's alpha as height; copy it out untouched.
    raster(svg("<feColorMatrix type='matrix' values='0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 1'/>", " color-interpolation-filters='sRGB'"), size),
  ])
  const h = new Float32Array(size * size)
  for (let i = 0; i < h.length; i++) h[i] = height[i * 4]
  const r = Math.max(1, Math.round(3 * scale))
  const broad = blur(h, size, r)
  const fine = new Float32Array(h.length)
  for (let i = 0; i < h.length; i++) fine[i] = h[i] - broad[i]
  const g = normalise(fine, 38)
  const b = normalise(blur(broad, size, r * 2), 42)
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < h.length; i++) {
    data[i * 4] = lit[i * 4]
    data[i * 4 + 1] = g[i]
    data[i * 4 + 2] = b[i]
    data[i * 4 + 3] = 255
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = tex.minFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}
