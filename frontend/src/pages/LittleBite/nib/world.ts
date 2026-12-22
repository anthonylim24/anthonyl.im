import { attribute, clampedTexture, indices, QUAD, ribbon, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import { clamp, random, TAU, type Vec3, type Vec4 } from './math'
import type { Nib } from './nib'
import { BLIT, BLOOM, GRASS, GROUND, SKY, TREE } from './shaders'

export const MEADOW = { sky: SKY, blit: BLIT, ground: GROUND, grass: GRASS, bloom: BLOOM, tree: TREE }
export type MeadowPrograms = Record<keyof typeof MEADOW, Program>

/** Blades at full quality. */
export const BLADES = 34_000
const FLOWERS = 300

/**
 * How much of the meadow the camera can ever see, in body radii. It is fixed for a page size, so a blade stays where it
 * grew while the creature moves about the screen.
 */
export interface Span {
  left: number
  right: number
  up: number
  down: number
  /** How near the ground comes to the eye. */
  near: number
  /** Radius in pixels at the closest view, for the sky's sharpness. */
  R: number
}

export function spanOf(views: readonly View[]): Span {
  const span = { left: 0, right: 0, up: 0, down: 0, near: 0, R: 0 }
  for (const v of views) {
    span.left = Math.max(span.left, v.x / v.R)
    span.right = Math.max(span.right, (v.w - v.x) / v.R)
    span.up = Math.max(span.up, v.y / v.R)
    span.down = Math.max(span.down, (v.h - v.y) / v.R)
    span.near = Math.max(span.near, Math.min(5.5, 7 - (6.6 * v.R) / Math.max(v.R, v.h - v.y)))
    span.R = Math.max(span.R, v.R)
  }
  return span
}

/** The meadow. Grass can stand in front of feet, and shadows fall where they should. */
export class World {
  /** Blades drawn now. */
  show = BLADES
  /** Something flat lying in the grass: its depth, half width, half length, and how far down it is. */
  mat: Vec4 = [0, 0, 0, 0]
  private readonly gl: GL
  private readonly programs: MeadowPrograms
  private span: Span = spanOf([])
  private readonly full: WebGLVertexArrayObject
  private readonly land: WebGLVertexArrayObject
  private readonly landCount: number
  private readonly blades: WebGLVertexArrayObject
  private readonly flowers: WebGLVertexArrayObject
  private readonly wood: WebGLVertexArrayObject
  private readonly woodCount: number
  private readonly skyTexture: WebGLTexture
  private readonly skyFrame: WebGLFramebuffer
  private skySize: [number, number] = [0, 0]
  private skyLight = ''
  private skyAge = 99

  constructor(gl: GL, programs: MeadowPrograms) {
    this.gl = gl
    this.programs = programs
    const r = random(4)
    this.full = vertexArray(gl, () => {
      vertices(gl, QUAD)
      attribute(gl, 0, 2)
    })

    const across = 150
    const deep = 230
    const grid: number[] = []
    const index: number[] = []
    for (let j = 0; j <= deep; j++) for (let i = 0; i <= across; i++) grid.push((i / across) * 2 - 1, j / deep)
    for (let j = 0; j < deep; j++) {
      for (let i = 0; i < across; i++) {
        const a = j * (across + 1) + i
        index.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1)
      }
    }
    this.landCount = index.length
    this.land = vertexArray(gl, () => {
      vertices(gl, new Float32Array(grid))
      attribute(gl, 0, 2)
      indices(gl, new Uint16Array(index))
    })

    const scatter = (n: number, seat: (i: number) => [Vec4, Vec4]) => {
      const a = new Float32Array(n * 4)
      const b = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) {
        const [p, q] = seat(i)
        a.set(p, i * 4)
        b.set(q, i * 4)
      }
      vertices(gl, a)
      attribute(gl, 1, 4, 1)
      vertices(gl, b)
      attribute(gl, 2, 4, 1)
    }
    this.blades = vertexArray(gl, () => {
      vertices(gl, ribbon(4))
      attribute(gl, 0, 2)
      scatter(BLADES, () => [[r(), r(), 0, 0], [r(), r(), r(), r()]])
    })
    this.flowers = vertexArray(gl, () => {
      vertices(gl, QUAD)
      attribute(gl, 0, 2)
      scatter(FLOWERS, (i) => [[r(), r(), (i / FLOWERS) * 0.92, r()], [r(), r(), r(), r()]])
    })

    const wood = growTrees(r)
    this.woodCount = wood[0].length / 4
    this.wood = vertexArray(gl, () => {
      vertices(gl, QUAD)
      attribute(gl, 0, 2)
      wood.forEach((data, i) => {
        vertices(gl, data)
        attribute(gl, 1 + i, 4, 1)
      })
    })
    this.skyTexture = clampedTexture(gl)
    this.skyFrame = gl.createFramebuffer()
  }

  /** Lays the meadow out for a page size. `sharp` is device pixels per CSS pixel. */
  fit(span: Span, sharp: number) {
    const gl = this.gl
    this.span = span
    const k = Math.min(1, 2048 / ((span.left + span.right) * span.R * sharp * 0.5), 2048 / ((span.up + span.down) * span.R * sharp * 0.5))
    this.skySize = [
      Math.max(1, Math.round((span.left + span.right) * span.R * sharp * 0.5 * k)),
      Math.max(1, Math.round((span.up + span.down) * span.R * sharp * 0.5 * k)),
    ]
    gl.bindTexture(gl.TEXTURE_2D, this.skyTexture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ...this.skySize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.skyFrame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.skyTexture, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.skyAge = 99
  }

  private use(key: keyof MeadowPrograms, nib: Nib, view: View, light: Light, parts = false) {
    const program = this.programs[key].use()
    program.scene(view, light, nib.t)
    program.num('uHalf', Math.max(this.span.left, this.span.right))
    program.num('uNear', this.span.near)
    program.vec4('uMat', this.mat)
    if (parts) program.parts(nib)
    return program
  }

  /** The sky drifts slowly and has no hard edges, so it is painted at half size and only as often as it needs. */
  private paintSky(nib: Nib, light: Light) {
    const { gl, span, skySize } = this
    const now = `${light.top}${light.low}${light.orb}${light.gloom}`
    if (now === this.skyLight && this.skyAge++ < 3) return
    this.skyLight = now
    this.skyAge = 0
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.skyFrame)
    gl.viewport(0, 0, ...skySize)
    gl.disable(gl.DEPTH_TEST)
    const wide = { x: span.left, y: span.up, R: 1, w: span.left + span.right, h: span.up + span.down }
    const k = skySize[0] / wide.w
    const sky = this.use('sky', nib, { x: wide.x * k, y: wide.y * k, R: k, w: wide.w * k, h: wide.h * k }, light)
    sky.vec3('uTop', light.top)
    sky.vec3('uMid', light.mid)
    sky.vec3('uLow', light.low)
    sky.vec3('uCloud', light.cloud)
    sky.vec3('uCloudDark', light.dark)
    sky.vec4('uOrb', [Math.max(-span.left * 0.72, light.orb[0]), light.orb[1], light.orb[2], light.orb[3]])
    sky.num('uStars', light.stars * (1 - light.gloom))
    sky.num('uCover', light.cover)
    gl.bindVertexArray(this.full)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  draw(nib: Nib, view: View, light: Light, bloom: number) {
    const { gl, span } = this
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.depthMask(true)
    this.paintSky(nib, light)

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    const blit = this.programs.blit.use()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.skyTexture)
    const wide = span.left + span.right
    const tall = span.up + span.down
    blit.vec4('uCrop', [
      (span.left - view.x / view.R) / wide,
      (span.down - (view.h - view.y) / view.R) / tall,
      view.w / view.R / wide,
      view.h / view.R / tall,
    ])
    gl.bindVertexArray(this.full)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    gl.enable(gl.DEPTH_TEST)
    /* The ground runs on under the page's panels, past where grass is worth growing. */
    this.use('ground', nib, view, light, true).num('uNear', 6.3)
    gl.bindVertexArray(this.land)
    gl.drawElements(gl.TRIANGLES, this.landCount, gl.UNSIGNED_SHORT, 0)

    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    this.use('tree', nib, view, light)
    gl.bindVertexArray(this.wood)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.woodCount)
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)

    this.use('grass', nib, view, light, true)
    gl.bindVertexArray(this.blades)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, Math.round(this.show * clamp(0.5 + Math.max(span.left, span.right) / 5)))

    if (bloom > 0.01) {
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
      const flower = this.use('bloom', nib, view, light, true)
      flower.num('uGrow', bloom)
      gl.bindVertexArray(this.flowers)
      for (const stem of [1, 0]) {
        flower.num('uStem', stem)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, FLOWERS)
      }
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    }
    gl.bindVertexArray(null)
  }
}

/** The tree shader's kinds. */
const OAK = 0
const CYPRESS = 1
const POPLAR = 2
const LIMB = 8

const TREES: readonly (readonly [x: number, z: number, size: number, kind: 0 | 1 | 2 | 3])[] = [
  [-8.6, -27, 5, 0], [-11.2, -30, 3.7, 0], [-7, -31, 2.7, 3], [-13.6, -31, 3, 3], [-14.6, -36, 6.4, 2], [-16.4, -37, 5.4, 2],
  [9.4, -29, 4.4, 0], [7.4, -33, 2.6, 3], [11.8, -32, 2.8, 3], [12.8, -36, 6.6, 1], [14, -37.5, 5.4, 1], [15, -36.5, 6.1, 1],
  [17.6, -40, 5.2, 0], [21, -43, 3.4, 3], [-20, -40, 4.8, 0], [-23.5, -43, 3.4, 3], [-26, -46, 6.6, 1], [-27.6, -47, 5.6, 1],
  [24.5, -48, 6, 2], [26.4, -50, 5, 2], [30, -52, 5.2, 0], [34, -55, 3.6, 3], [-32, -54, 5.4, 0], [-36, -57, 3.8, 3],
  [-40, -60, 7.4, 2], [4.2, -62, 4.6, 0], [7.4, -64, 3.4, 3], [-4.6, -70, 6.6, 1], [-6.2, -71, 5.6, 1], [-12, -66, 4.8, 0],
  [-17, -68, 3.6, 3], [14, -74, 5, 0], [19, -76, 3.8, 3], [38, -66, 7.2, 1], [40, -67, 6.2, 1], [44, -70, 5.4, 0],
  [-48, -72, 5.6, 0], [-54, -76, 4, 3], [50, -78, 7.4, 2], [58, -84, 5.6, 0], [-30, -86, 5.2, 0], [-35, -88, 4, 3],
  [28, -92, 5.4, 0], [34, -94, 4.2, 3], [-62, -90, 7, 1], [66, -96, 5.8, 0],
]

/**
 * Oaks, cypresses, poplars and hedges. Each is grown: a trunk forks, and every branch ends in its own cloud of leaves, so
 * there is sky between them. Returns the three instance streams the tree shader reads.
 */
function growTrees(r: () => number) {
  const items: [Vec4, Vec4, Vec4][] = []
  type Root = Vec3
  const limb = (at: Root, a: Vec3, b: Vec3, wide: number, narrow: number) => items.push([[...at, LIMB], [...a, wide], [...b, narrow]])
  const puff = (at: Root, kind: number, c: Vec3, R: Vec3, n: number, top: number, bottom: number) => {
    for (let i = 0; i < n; i++) {
      const up = r() * 2 - 1
      const a = r() * TAU
      const q = Math.sqrt(1 - up * up)
      const d = 0.62 + 0.38 * Math.sqrt(r())
      const v: Vec3 = [q * Math.cos(a), up, q * Math.sin(a)]
      const leaf: Vec3 = [c[0] + v[0] * d * R[0], c[1] + v[1] * d * R[1], c[2] + v[2] * d * R[2]]
      const under = clamp((v[1] + 0.75) / 1.3)
      const high = clamp((leaf[1] - bottom) / (top - bottom))
      items.push([
        [...at, kind],
        [...leaf, r()],
        [v[0] * 0.8 + c[0] * 0.5, v[1] + 0.25, v[2] * 0.8 + c[2] * 0.5, (0.28 + 0.72 * under) * (0.42 + 0.58 * high) * (0.72 + 0.28 * d)],
      ])
    }
  }
  for (const [x, z, s, kind] of TREES) {
    const at: Root = [x, z, s]
    const leaves = (n: number) => Math.round(n * (z < -45 ? 0.55 : 1))
    if (kind === OAK) {
      const n = 6 + Math.floor(r() * 4)
      const fork = 0.24 + r() * 0.1
      const bend = (r() - 0.5) * 0.1
      const wide = 0.4 + r() * 0.16
      const crotch: Vec3 = [bend, fork, 0]
      limb(at, [0, 0, 0], crotch, 0.04, 0.03)
      for (let i = 0; i < n; i++) {
        const a = i * 2.4 + r() * 0.9
        const up = i === 0 ? 1 : r()
        const q = i === 0 ? 0.06 : wide * (0.55 + 0.55 * r()) * (1.1 - up * 0.45)
        const end: Vec3 = [bend + Math.cos(a) * q, 0.44 + up * 0.36 + (r() - 0.5) * 0.06, Math.sin(a) * q]
        const elbow: Vec3 = [bend + end[0] * 0.45, fork + (end[1] - fork) * 0.62, end[2] * 0.4]
        const R = 0.15 + r() * 0.1
        limb(at, crotch, elbow, 0.022, 0.014)
        limb(at, elbow, end, 0.014, 0.005)
        puff(at, kind, [end[0], end[1] + 0.03, end[2]], [R * 1.25, R * 0.82, R * 1.1], leaves(140), 0.92, 0.34)
      }
    } else if (kind === CYPRESS) {
      limb(at, [0, 0, 0], [0, 0.3, 0], 0.022, 0.016)
      for (let i = 0; i < 9; i++) {
        const u = i / 8
        const R = 0.082 * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.17)) ** 0.7 * (0.9 + r() * 0.25)
        puff(at, kind, [(r() - 0.5) * 0.025, 0.13 + u * 0.92, 0], [R, 0.1, R], leaves(62), 1.05, -0.2)
      }
    } else if (kind === POPLAR) {
      const lean = (r() - 0.5) * 0.06
      limb(at, [0, 0, 0], [lean, 0.72, 0], 0.02, 0.008)
      for (let i = 0; i < 9; i++) {
        const u = i / 8
        const a = i * 2.4 + r()
        const q = 0.13 * (1 - u * 0.75)
        const end: Vec3 = [lean * u + Math.cos(a) * q, 0.32 + u * 0.66, Math.sin(a) * q]
        const R = 0.085 + r() * 0.045 * (1 - u * 0.4)
        limb(at, [lean * u * 0.7, end[1] - 0.12, 0], end, 0.008, 0.003)
        puff(at, kind, end, [R, R * 1.25, R], leaves(74), 1, 0.2)
      }
    } else {
      const n = 4 + Math.floor(r() * 3)
      for (let i = 0; i < n; i++) {
        const c: Vec3 = [(i / (n - 1) - 0.5) * 0.95 + (r() - 0.5) * 0.1, 0.13 + r() * 0.1, (r() - 0.5) * 0.3]
        const R = 0.14 + r() * 0.09
        puff(at, kind, c, [R * 1.2, R, R], leaves(105), 0.42, -0.08)
      }
    }
  }
  return [0, 1, 2].map((stream) => new Float32Array(items.flatMap((item) => item[stream])))
}
