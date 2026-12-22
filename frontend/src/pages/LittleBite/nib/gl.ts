import { PARTS } from './body'
import type { Light } from './light'
import type { Nib } from './nib'

export type GL = WebGL2RenderingContext

/** Where the camera is: the creature's center and radius in CSS pixels, and the canvas's size. */
export interface View {
  x: number
  y: number
  R: number
  w: number
  h: number
}

/** How far the eye stands from the creature, in body radii. */
export const EYE_DISTANCE = 7

export class Program {
  readonly program: WebGLProgram
  private readonly gl: GL
  private readonly places = new Map<string, WebGLUniformLocation | null>()

  constructor(gl: GL, program: WebGLProgram) {
    this.gl = gl
    this.program = program
  }

  at(name: string) {
    let place = this.places.get(name)
    if (place === undefined) {
      place = this.gl.getUniformLocation(this.program, name)
      this.places.set(name, place)
    }
    return place
  }
  use() {
    this.gl.useProgram(this.program)
    return this
  }
  num(name: string, v: number) {
    this.gl.uniform1f(this.at(name), v)
  }
  int(name: string, v: number) {
    this.gl.uniform1i(this.at(name), v)
  }
  vec2(name: string, a: number, b: number) {
    this.gl.uniform2f(this.at(name), a, b)
  }
  vec3(name: string, v: readonly number[]) {
    this.gl.uniform3f(this.at(name), v[0], v[1], v[2])
  }
  vec4(name: string, v: readonly number[]) {
    this.gl.uniform4f(this.at(name), v[0], v[1], v[2], v[3])
  }
  /** Camera, time and light: what every shader shares. */
  scene(view: View, light: Light, time: number) {
    this.vec4('cam', [view.x, view.y, view.R, EYE_DISTANCE])
    this.vec2('res', view.w, view.h)
    this.num('uTime', time)
    this.num('uGloom', light.gloom)
    this.num('uFade', 1)
    this.vec3('uSun', light.sun)
    this.vec3('uKey', light.key)
    this.vec3('uSky', light.sky)
    this.vec3('uGround', light.ground)
    this.vec3('uRim', light.rim)
    this.vec3('uFill', light.fill)
    this.vec3('uHaze', light.haze)
  }
  /** The creature's parts, for its own shape and the shadows it casts. */
  parts(nib: Nib) {
    for (let i = 0; i < PARTS; i++) {
      matrices.set(nib.M[i], i * 16)
      radii.set(nib.R[i], i * 3)
    }
    this.gl.uniformMatrix4fv(this.at('M'), false, matrices)
    this.gl.uniform3fv(this.at('rad'), radii)
  }
}
const matrices = new Float32Array(PARTS * 16)
const radii = new Float32Array(PARTS * 3)

export type Source = readonly [vertex: string, fragment: string]

/**
 * Compiles a set of shaders without holding up the page: everything is handed to the driver first, then waited for.
 * Null when the context is lost before they are ready.
 */
export async function compile<K extends string>(gl: GL, sources: Record<K, Source>): Promise<Record<K, Program> | null> {
  const names = Object.keys(sources) as K[]
  const linked = names.map((name) => {
    const program = gl.createProgram()
    const shaders = sources[name].map((source, i) => {
      const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)
      if (!shader) throw new Error('No shader')
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      return shader
    })
    gl.linkProgram(program)
    return { name, program, shaders }
  })
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  if (parallel) {
    while (!gl.isContextLost() && !linked.every((l) => gl.getProgramParameter(l.program, parallel.COMPLETION_STATUS_KHR))) {
      await new Promise((done) => setTimeout(done, 16))
    }
  }
  if (gl.isContextLost()) return null
  for (const { name, program, shaders } of linked) {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const why = [gl.getProgramInfoLog(program), ...shaders.map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join('\n')
      throw new Error(`${name}: ${why}`)
    }
    for (const shader of shaders) gl.deleteShader(shader)
  }
  return Object.fromEntries(linked.map((l) => [l.name, new Program(gl, l.program)])) as Record<K, Program>
}

export function vertices(gl: GL, data: AllowSharedBufferSource, use: number = gl.STATIC_DRAW): WebGLBuffer {
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, data, use)
  return buffer
}

export function indices(gl: GL, data: AllowSharedBufferSource): WebGLBuffer {
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW)
  return buffer
}

/** Points an attribute at the bound buffer. `each` of 1 gives one value to an instance. */
export function attribute(gl: GL, at: number, count: number, each = 0) {
  gl.enableVertexAttribArray(at)
  gl.vertexAttribPointer(at, count, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(at, each)
}

export function byteColor(gl: GL, at: number, each = 0) {
  gl.enableVertexAttribArray(at)
  gl.vertexAttribPointer(at, 4, gl.UNSIGNED_BYTE, true, 0, 0)
  gl.vertexAttribDivisor(at, each)
}

export function vertexArray(gl: GL, fill: () => void): WebGLVertexArrayObject {
  const array = gl.createVertexArray()
  gl.bindVertexArray(array)
  fill()
  gl.bindVertexArray(null)
  return array
}

/** A ribbon of `n` segments, as (along, side) pairs. */
export function ribbon(n: number): Float32Array<ArrayBuffer> {
  const a: number[] = []
  for (let i = 0; i <= n; i++) a.push(i / n, -1, i / n, 1)
  return new Float32Array(a)
}
export const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])

export function clampedTexture(gl: GL, min: number = gl.LINEAR): WebGLTexture {
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return texture
}
