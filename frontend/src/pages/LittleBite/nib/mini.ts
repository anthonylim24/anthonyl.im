import { attribute, clampedTexture, indices, QUAD, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import type { Mat4, Vec3 } from './math'
import type { Nib } from './nib'
import { MINI, PRINT } from './shaders'

export const TABLE = { mini: MINI, print: PRINT }
export type TablePrograms = Record<keyof typeof TABLE, Program>

const CELLS = 44

/** The pictures a solid food is made from: what it looks like, and how far each point of it stands out. */
export interface MiniArt {
  picture: WebGLTexture
  relief: WebGLTexture
  /** Sides, about 1 in all. */
  w: number
  h: number
}

/** One food as it is drawn this frame. */
export interface MiniDraw {
  art: MiniArt
  M: Mat4
  /** 0 is a flat picture and 1 is solid. */
  puff: number
  glow: number
  /** How much of the far side there is. */
  back: number
  inside: Vec3
  /** Three bites, as (u, v, radius, unused). */
  bites: Float32Array
}

/** A photo standing or lying in the meadow. */
export interface PrintDraw {
  M: Mat4
  w: number
  h: number
  picture: WebGLTexture
  hole: WebGLTexture
  round: number
  edge: number
  /** The reading light's place down the photo, or -1. */
  sweep: number
  dim: number
  show: number
  /** 1 once it lies in the grass. */
  lay: number
  scale: number
  /** Foods standing over it, as (x, z, half width, nearness). */
  casts: readonly (readonly [number, number, number, number])[]
}

/** Draws photos and the foods lifted out of them in the creature's own scene, so they share its light, depth and shadows. */
export class Minis {
  private readonly gl: GL
  private readonly programs: TablePrograms
  private readonly textures = new Set<WebGLTexture>()
  private readonly grid: WebGLVertexArrayObject
  private readonly quad: WebGLVertexArrayObject
  private readonly count: number
  private readonly casts = new Float32Array(48)

  constructor(gl: GL, programs: TablePrograms) {
    this.gl = gl
    this.programs = programs
    const v: number[] = []
    const index: number[] = []
    for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) v.push(i / CELLS, j / CELLS)
    for (let j = 0; j < CELLS; j++) {
      for (let i = 0; i < CELLS; i++) {
        const a = j * (CELLS + 1) + i
        index.push(a, a + 1, a + CELLS + 1, a + 1, a + CELLS + 2, a + CELLS + 1)
      }
    }
    this.count = index.length
    this.grid = vertexArray(gl, () => {
      vertices(gl, new Float32Array(v))
      attribute(gl, 0, 2)
      indices(gl, new Uint16Array(index))
    })
    this.quad = vertexArray(gl, () => {
      vertices(gl, QUAD)
      attribute(gl, 0, 2)
    })
  }

  /** `raw` keeps the numbers as they are, for relief. */
  texture(source: TexImageSource, raw = false): WebGLTexture {
    const { gl } = this
    const texture = clampedTexture(gl, raw ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR)
    this.textures.add(texture)
    this.fill(texture, source, raw)
    if (!raw) gl.generateMipmap(gl.TEXTURE_2D)
    return texture
  }
  /** A texture that changes, such as the holes in a photo. */
  live(source: TexImageSource): WebGLTexture {
    const texture = clampedTexture(this.gl)
    this.textures.add(texture)
    this.fill(texture, source)
    return texture
  }
  fill(texture: WebGLTexture, source: TexImageSource, raw = false) {
    const { gl } = this
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !raw)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, raw ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL)
  }
  drop(texture: WebGLTexture) {
    if (this.textures.delete(texture)) this.gl.deleteTexture(texture)
  }

  print(c: PrintDraw, view: View, light: Light, t: number) {
    const { gl, casts } = this
    const p = this.programs.print.use()
    p.scene(view, light, t)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.uniformMatrix4fv(p.at('uM'), false, c.M)
    p.vec2('uSize', c.w, c.h)
    p.vec4('uCrop', [0, 0, 1, 1])
    p.num('uPad', 0.34)
    p.num('uRound', c.round)
    p.num('uEdge', c.edge)
    p.num('uSweep', c.sweep)
    p.num('uDim', c.dim)
    p.num('uShow', c.show)
    p.num('uFlash', 0)
    p.num('uFlip', 0)
    p.num('uLay', c.lay)
    casts.fill(0)
    c.casts.slice(0, 12).forEach(([x, z, r, near], i) => {
      casts.set([(x - c.M[12]) / c.scale, -(z - c.M[14]) / c.scale, r / c.scale, near], i * 4)
    })
    gl.uniform4fv(p.at('uCast'), casts)
    p.vec3('uLit', light.key.map((v, i) => Math.min(1.08, 0.42 + v * 0.2 + light.sky[i] * 0.2)))
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, c.hole)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, c.picture)
    p.int('uPic', 0)
    p.int('uHole', 1)
    gl.bindVertexArray(this.quad)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.bindVertexArray(null)
  }

  foods(list: readonly MiniDraw[], nib: Nib, view: View, light: Light) {
    if (!list.length) return
    const { gl } = this
    const p = this.programs.mini.use()
    p.scene(view, light, nib.t)
    p.parts(nib)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    gl.bindVertexArray(this.grid)
    p.int('uPic', 0)
    p.int('uRelief', 1)
    p.num('uThick', 0.34)
    for (const f of list) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, f.art.relief)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, f.art.picture)
      gl.uniformMatrix4fv(p.at('uM'), false, f.M)
      p.vec2('uSize', f.art.w, f.art.h)
      p.vec3('uInside', f.inside)
      gl.uniform4fv(p.at('uBite'), f.bites)
      p.num('uPuff', f.puff)
      p.num('uBack', f.back)
      p.num('uGlow', f.glow)
      for (const side of f.puff > 0.01 ? [1, -1] : [1]) {
        p.num('uSide', side)
        gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
      }
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    gl.bindVertexArray(null)
  }
}
