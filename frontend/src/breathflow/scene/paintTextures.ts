/**
 * Paint fields baked once on the CPU, so the bloom shaders sample textures
 * instead of evaluating octaves of 3D noise per pixel (the old cost that kept
 * the bloom from running at full resolution).
 *
 *  - noise: tileable RGBA. R/G are fbm at two frequencies (wash mottling,
 *    wobble), B fine fbm, A cells (Worley F1): rounded lobes with cusps
 *    between them, the scalloped edge of a back-run.
 *  - splatter: paint flicked off a loaded brush onto the paper around the
 *    cat: drops with drying rims, stretched and tailed along their flight,
 *    with satellites, a fine mist, and a few tapered streaks. R is the mass
 *    pigment, G the glaze.
 */
import * as THREE from 'three/webgpu'

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash = (x: number, y: number, s: number) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Tileable value noise on a `period`-cell lattice, sampled at u,v in [0,1). */
function valueNoise(u: number, v: number, period: number, seed: number) {
  const x = u * period
  const y = v * period
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const x0 = ix % period
  const y0 = iy % period
  const x1 = (ix + 1) % period
  const y1 = (iy + 1) % period
  const a = hash(x0, y0, seed)
  const b = hash(x1, y0, seed)
  const c = hash(x0, y1, seed)
  const d = hash(x1, y1, seed)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

function fbm(u: number, v: number, period: number, octaves: number, seed: number) {
  let sum = 0
  let amp = 0.5
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(u, v, period << o, seed + o * 17) * amp
    norm += amp
    amp *= 0.5
  }
  return sum / norm
}

/** Tileable Worley F1 on a `period`-cell lattice, 0 at a cell's point … 1 far from every point. */
function cells(u: number, v: number, period: number, seed: number) {
  const x = u * period
  const y = v * period
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  let best = 9
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i
      const cy = iy + j
      const wx = ((cx % period) + period) % period
      const wy = ((cy % period) + period) % period
      const px = cx + 0.15 + 0.7 * hash(wx, wy, seed)
      const py = cy + 0.15 + 0.7 * hash(wx, wy, seed + 1)
      best = Math.min(best, Math.hypot(x - px, y - py))
    }
  }
  return Math.min(1, best / 0.85)
}

export function noiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4)
  // fbm of value noise bunches around 0.5; stretch it back to the full range.
  const stretch = (n: number) => Math.max(0, Math.min(255, Math.round(((n - 0.5) * 1.9 + 0.5) * 255)))
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const i = (y * size + x) * 4
      data[i] = stretch(fbm(u, v, 4, 5, 11))
      data[i + 1] = stretch(fbm(u, v, 8, 4, 29))
      data[i + 2] = Math.round(fbm(u, v, 64, 2, 47) * 255)
      data[i + 3] = Math.round(cells(u, v, 8, 83) * 255)
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}

/**
 * The splatter sheet covers ±EXTENT bloom radii around the bloom centre.
 * Nothing is painted inside the body (r < 1.05), nor straight below it,
 * where the session's instructions sit.
 */
export const SPLATTER_EXTENT = 2.6

export function splatterTexture(size = 1024, seed = 7): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'lighter'
  const rand = rng(seed)
  const half = size / 2
  const unit = half / SPLATTER_EXTENT // pixels per bloom radius
  const ink = (glaze: boolean, a: number) => (glaze ? `rgba(0,255,0,${a})` : `rgba(255,0,0,${a})`)
  /** Room for paint at a point (bloom radii from the centre, y down). */
  const clear = (x: number, y: number) => {
    const d = Math.hypot(x, y)
    const below = y > 0 && Math.abs(x) < y * 0.62
    return d > 1.05 && d < SPLATTER_EXTENT - 0.08 && !(below && d > 1.2)
  }

  /**
   * A drop where it landed, in pixels: a lumpy ellipse stretched `stretch`
   * times along its flight `dir`, an even film inside and pigment carried to
   * its drying rim. A stretched drop skids on into a short point ahead of it:
   * a teardrop, its point no longer than one and a half drops and as wide as
   * the drop where it leaves it (a thin, long tail reads as a tadpole).
   */
  const drop = (x: number, y: number, r: number, dir: number, stretch: number, strength: number, glaze: boolean) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(dir)
    if (stretch > 1.35 && r > 2.5) {
      // The point: from the drop's front, thinning ahead.
      const len = r * (0.6 + rand() * 0.9)
      const w = r * (0.5 + rand() * 0.15)
      const x0 = r * stretch * 0.6
      const bend = (rand() - 0.5) * w * 0.6
      ctx.fillStyle = ink(glaze, 0.6 * strength)
      ctx.beginPath()
      ctx.moveTo(x0, -w)
      ctx.quadraticCurveTo(x0 + len * 0.45, -w * 0.75 + bend * 0.3, x0 + len, bend)
      ctx.quadraticCurveTo(x0 + len * 0.45, w * 0.75 + bend * 0.3, x0, w)
      ctx.closePath()
      ctx.fill()
      // A bead thrown off the point, sometimes.
      for (let b = 0, n = rand() < 0.5 ? 0 : 1; b < n; b++) {
        const br = r * (0.16 + rand() * 0.2)
        dot(x0 + len + br * (2 + b * 3 + rand() * 2), bend, br, strength * 0.9, glaze)
      }
    }
    ctx.scale(stretch, 1)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.08)
    g.addColorStop(0, ink(glaze, 0.46 * strength))
    g.addColorStop(0.66, ink(glaze, 0.52 * strength))
    g.addColorStop(0.86, ink(glaze, 0.9 * strength))
    g.addColorStop(0.95, ink(glaze, 0.7 * strength))
    g.addColorStop(1, ink(glaze, 0.05 * strength))
    ctx.fillStyle = g
    ctx.beginPath()
    const n = Math.max(12, Math.round(r * 1.5))
    const p1 = rand() * 6.28
    const p2 = rand() * 6.28
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const k = 1.02 + 0.05 * Math.sin(3 * a + p1) + 0.035 * Math.sin(5 * a + p2) - 0.03 * rand()
      ctx.lineTo(Math.cos(a) * r * k, Math.sin(a) * r * k)
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  /** A round speck (mist, satellites): too small to show a rim. */
  const dot = (x: number, y: number, r: number, strength: number, glaze: boolean) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, ink(glaze, 0.75 * strength))
    g.addColorStop(0.7, ink(glaze, 0.8 * strength))
    g.addColorStop(1, ink(glaze, 0))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  const px = (x: number) => half + x * unit

  /**
   * One flick of the brush: from a point just off the cat, a fan of drops
   * flies outward. Big drops land early and nearly round; small ones fly on
   * and land at a slant, stretched and tailed.
   */
  const flick = (angle: number, count: number, glaze: boolean) => {
    const o = 1.0 + rand() * 0.12
    const ox = Math.cos(angle) * o
    const oy = Math.sin(angle) * o
    for (let k = 0; k < count; k++) {
      const fan = (rand() - 0.5) * (rand() < 0.75 ? 1 : 1.8)
      const dir = angle + fan
      const travel = 0.06 + Math.pow(rand(), 0.85) * 1.25
      const side = (rand() - 0.5) * 0.08 * travel
      const x = ox + Math.cos(dir) * travel - Math.sin(dir) * side
      const y = oy + Math.sin(dir) * travel + Math.cos(dir) * side
      if (!clear(x, y)) continue
      const near = 1 - travel / 1.31
      const r = unit * (0.005 + Math.pow(rand(), 2.6) * 0.06 * (0.35 + near))
      const stretch = r < 2 ? 1 : 1 + Math.min(1.8, travel * (0.5 + rand() * 1.2))
      // Every drop of a flick points away from where the brush was flicked.
      drop(px(x), px(y), r, Math.atan2(y - oy, x - ox), stretch, 0.65 + rand() * 0.35, glaze !== rand() < 0.2)
      // A big drop splashes a crown of specks around where it hit.
      if (r > unit * 0.035) {
        for (let s = 0, n = 3 + Math.floor(rand() * 5); s < n; s++) {
          const a = dir + (rand() - 0.5) * 2.6
          const d = r * (1.5 + rand() * 1.6)
          dot(px(x) + Math.cos(a) * d, px(y) + Math.sin(a) * d, r * (0.07 + rand() * 0.1), 0.85, glaze)
        }
      }
    }
    // The brush itself touched down: a streak swelling from a hairline into the drop at its end.
    for (let s = 0, n = 1 + Math.floor(rand() * 2); s < n; s++) {
      const dir = angle + (rand() - 0.5) * 0.5
      const len = 0.22 + rand() * 0.3
      const sx = ox + Math.cos(dir) * 0.04
      const sy = oy + Math.sin(dir) * 0.04
      if (!clear(sx + Math.cos(dir) * len, sy + Math.sin(dir) * len) || !clear(sx, sy)) continue
      streak(px(sx), px(sy), dir, len * unit, unit * (0.016 + rand() * 0.014), (rand() - 0.5) * 0.5, glaze)
    }
  }
  /** A tapered, slightly curved streak: hairline at the start, its pigment pooled in the round end. */
  const streak = (x: number, y: number, dir: number, len: number, w: number, bend: number, glaze: boolean) => {
    const steps = 28
    const top: [number, number][] = []
    const bottom: [number, number][] = []
    let cx = x
    let cy = y
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const a = dir + bend * t * t
      if (i > 0) {
        cx += Math.cos(a) * (len / steps)
        cy += Math.sin(a) * (len / steps)
      }
      const half = w * Math.pow(t, 1.6) * (0.75 + 0.25 * Math.sin(t * 9 + bend * 7))
      top.push([cx - Math.sin(a) * half, cy + Math.cos(a) * half])
      bottom.push([cx + Math.sin(a) * half, cy - Math.cos(a) * half])
    }
    ctx.fillStyle = ink(glaze, 0.58)
    ctx.beginPath()
    for (const pt of top) ctx.lineTo(...pt)
    for (const pt of bottom.reverse()) ctx.lineTo(...pt)
    ctx.closePath()
    ctx.fill()
    drop(cx, cy, w * 1.25, dir + bend, 1.15, 0.95, glaze)
  }

  // Three flicks, none over the instructions below the cat.
  const base = rand() * 0.6
  flick(-2.35 + base, 30, false)
  flick(-0.35 + base, 26, true)
  flick(2.55 + base * 0.5, 20, false)

  // A fine mist from the flicks, thinning outward.
  for (let k = 0; k < 90; k++) {
    const a = rand() * Math.PI * 2
    const d = 1.1 + Math.pow(rand(), 1.4) * (SPLATTER_EXTENT - 1.25)
    const x = Math.cos(a) * d
    const y = Math.sin(a) * d
    if (!clear(x, y)) continue
    dot(px(x), px(y), unit * (0.004 + rand() * 0.009), 0.55 + rand() * 0.4, rand() < 0.4)
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.NoColorSpace
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  return tex
}
