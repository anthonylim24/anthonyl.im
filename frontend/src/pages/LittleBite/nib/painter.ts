import { layFace, layHairs, laySkin, OLD_PLEATS, PART, PLEATS, type Surface } from './body'
import type { Dye } from './coat'
import { Face } from './face'
import { attribute, byteColor, clampedTexture, indices, ribbon, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import { clamp, rgb, smooth, TAU, type Vec3 } from './math'
import type { Nib } from './nib'
import { EYE, FACE, FUR, SKIN } from './shaders'

export const CREATURE = { fur: FUR, skin: SKIN, eye: EYE, face: FACE }
export type CreaturePrograms = Record<keyof typeof CREATURE, Program>

/** Hairs at full quality. */
export const HAIRS = 120_000
const HAIR_STEPS = 3
const FACE_CELLS = 20
/** Hairs given their color in one frame, so a new coat never costs a dropped one. */
const HAIRS_PER_FRAME = 20_000
/** Added to when a hair changes, it makes the change a fade. */
const FADES = 1e5

const CREAM = rgb('#FFC696')
const COCOA = rgb('#66473A')
const SPRINKLES = ['#F0809C', '#F4CF6B', '#7CCBD0', '#FFFFFF', '#A98BE0'].map(rgb)

/** The hairs' or the skin's colors: what they were, what they are becoming, and when the change began. */
interface Strands {
  surface: Surface
  from: Uint8Array<ArrayBuffer>
  to: Uint8Array<ArrayBuffer>
  since: Float32Array<ArrayBuffer>
  buffers: { from: WebGLBuffer; to: WebGLBuffer; since: WebGLBuffer }
}

const mixInto = (out: Vec3, to: readonly number[], t: number) => {
  out[0] += (to[0] - out[0]) * t
  out[1] += (to[1] - out[1]) * t
  out[2] += (to[2] - out[2]) * t
}
const copy = (out: Vec3, from: readonly number[]) => {
  out[0] = from[0]
  out[1] = from[1]
  out[2] = from[2]
}
const color: Vec3 = [0, 0, 0]
const other: Vec3 = [0, 0, 0]

/** The pleat an arm hangs from. */
const sleeve = (pleats: number) => (pleats === OLD_PLEATS ? 3 : 2)
/** The pale front: the face and belly, which no food ever colors. */
function pale(x: number, y: number, z: number, wobble: number) {
  if (z < 0) return 0
  const across = Math.abs(x)
  const u = y > -0.08 ? Math.hypot(across / 0.7, (y + 0.08) / 0.604) : across / (0.7 - 0.22 * smooth(-0.2, -1, y))
  return smooth(1.07, 0.93, u + wobble) * smooth(0.02, 0.3, z)
}

/** The color at a place on the creature, left in `color`. Returns the food that gave it. */
function paint(nib: Nib, s: Surface, i: number, tone: number): Dye | null {
  const { coat, pleats } = nib
  const [A, B, C] = coat.pigments
  const o = i * 4
  const [x, y, z, part] = [s.at[o], s.at[o + 1], s.at[o + 2], s.at[o + 3]]
  const wobble = (tone - 0.5) * 0.14
  if (part === PART.footL || part === PART.footR) {
    copy(color, COCOA)
    return null
  }
  if (part === PART.armL || part === PART.armR) {
    /* A sleeve is cut from the pleat it hangs from. */
    copy(color, coat.on(sleeve(pleats) * (part === PART.armL ? -1 : 1), pleats)?.color ?? A)
    if (coat.dyes.length === 1) mixInto(color, A, 0.75)
    mixInto(color, COCOA, smooth(-0.2, -0.3, y + wobble))
    return null
  }
  const pleat = part === PART.body ? (s.pleat[i] * pleats) / PLEATS : s.pleat[i]
  const dye = coat.on(pleat, pleats)
  const newest = coat.dyes.length > 1 && dye === coat.dyes[coat.dyes.length - 1]
  if (part !== PART.body) {
    copy(color, B)
    if (dye) mixInto(color, dye.color, newest ? 0.75 : 0.3)
    else mixInto(color, C, 0.12)
    return dye
  }

  /* Each pleat keeps its food's color up to the crease, and they run together where the folds flatten out. */
  const near = Math.round(pleat)
  const off = pleat - near
  const next = coat.on(near + Math.sign(off || 1), pleats)
  copy(color, dye?.color ?? A)
  if (coat.dyes.length === 1) mixInto(color, A, 0.75)
  if (next !== dye) {
    copy(other, next?.color ?? A)
    mixInto(color, other, 0.5 * smooth(0.06 + 0.38 * smooth(-0.1, 0.65, y), 0.5, Math.abs(off)))
  }
  mixInto(color, A, (dye ? 0.16 : 0.62) * smooth(0.55, -0.35, y))
  const top = smooth(0.34, 0.98, y + wobble * 1.6 + (0.5 - s.n[o + 3]) * 0.1)
  mixInto(color, B, top * (dye ? (newest ? 0.35 : coat.dyes.length === 1 ? 0.85 : 0.62) : 0.96))
  const bare = pale(x, y, z, wobble)
  mixInto(color, CREAM, bare)
  return bare === 1 ? null : dye
}

/** Draws the creature. The meadow shares its canvas, camera and light. */
export class Painter {
  /** Hairs drawn now. */
  show: number
  private readonly gl: GL
  private readonly programs: CreaturePrograms
  private readonly face = new Face()
  private readonly hairs: Strands
  private readonly skin: Strands
  private readonly furArray: WebGLVertexArrayObject
  private readonly skinArray: WebGLVertexArrayObject
  private readonly beadArray: WebGLVertexArrayObject
  private readonly faceArray: WebGLVertexArrayObject
  private readonly faceTexture: WebGLTexture
  private readonly skinCount: number
  private readonly beadCount: number
  private readonly brushAt = new Float32Array(32)
  private readonly brushBy = new Float32Array(32)
  private worn = -1
  private pleats = 0
  /** How far a coat being put on has got, in hairs. */
  private cursor = 0
  private began = 0
  private growing = false
  /** The same coat on other pleats: it fades from one to the other. */
  private moving = false

  constructor(gl: GL, programs: CreaturePrograms) {
    this.gl = gl
    this.programs = programs
    this.show = HAIRS
    const hairs = layHairs(HAIRS)
    this.furArray = vertexArray(gl, () => {
      vertices(gl, ribbon(HAIR_STEPS))
      attribute(gl, 0, 2)
      vertices(gl, hairs.at)
      attribute(gl, 1, 4, 1)
      vertices(gl, hairs.tone)
      attribute(gl, 2, 4, 1)
      vertices(gl, hairs.lock)
      attribute(gl, 6, 3, 1)
      vertices(gl, hairs.n)
      attribute(gl, 7, 4, 1)
      vertices(gl, hairs.comb)
      attribute(gl, 8, 4, 1)
      vertices(gl, hairs.old)
      attribute(gl, 9, 4, 1)
    })
    this.hairs = this.strands(hairs, this.furArray, 3, 1)

    const skin = laySkin()
    this.skinCount = skin.index.length
    this.skinArray = vertexArray(gl, () => {
      vertices(gl, skin.at)
      attribute(gl, 0, 4)
      vertices(gl, skin.n)
      attribute(gl, 4, 4)
      vertices(gl, skin.old)
      attribute(gl, 5, 4)
      indices(gl, skin.index)
    })
    this.skin = this.strands(skin, this.skinArray, 1, 0)

    const bead = beadMesh()
    this.beadCount = bead.index.length
    this.beadArray = vertexArray(gl, () => {
      vertices(gl, bead.vertex)
      attribute(gl, 0, 3)
      indices(gl, bead.index)
    })
    this.faceArray = vertexArray(gl, () => {
      vertices(gl, layFace(FACE_CELLS))
      for (const at of [0, 1]) {
        gl.enableVertexAttribArray(at)
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, at * 16)
      }
    })
    this.faceTexture = clampedTexture(gl)
  }

  private strands(surface: Surface, array: WebGLVertexArrayObject, at: number, each: number): Strands {
    const { gl } = this
    const from = new Uint8Array(surface.count * 4)
    const to = new Uint8Array(surface.count * 4)
    const since = new Float32Array(surface.count).fill(-99)
    gl.bindVertexArray(array)
    const buffers = {
      from: vertices(gl, from, gl.DYNAMIC_DRAW),
      to: null as unknown as WebGLBuffer,
      since: null as unknown as WebGLBuffer,
    }
    byteColor(gl, at, each)
    buffers.to = vertices(gl, to, gl.DYNAMIC_DRAW)
    byteColor(gl, at + 1, each)
    buffers.since = vertices(gl, since, gl.DYNAMIC_DRAW)
    attribute(gl, at + 2, 1, each)
    gl.bindVertexArray(null)
    return { surface, from, to, since, buffers }
  }

  /** True while a new coat is still being put on. */
  get dressing() {
    return this.cursor < HAIRS
  }

  /** Gives every hair its color. A new one pours from the topknot down the pleats, over a few frames. */
  dress(nib: Nib) {
    const { coat } = nib
    if (coat.version !== this.worn || nib.pleats !== this.pleats) {
      /* The first coat goes on whole: there is none under it to grow through. */
      const same = coat.version === this.worn
      this.moving = same && !nib.calm
      this.growing = this.moving || (!same && coat.growing && this.worn >= 0)
      this.pleats = nib.pleats
      this.worn = coat.version
      this.cursor = 0
      this.began = nib.t
      this.color(this.skin, nib, 0, this.skin.surface.count)
    }
    if (!this.dressing) return
    const end = this.growing ? Math.min(HAIRS, this.cursor + HAIRS_PER_FRAME) : HAIRS
    this.color(this.hairs, nib, this.cursor, end)
    this.cursor = end
  }

  private color(s: Strands, nib: Nib, start: number, end: number) {
    const { surface, from, to, since } = s
    const hairs = s === this.hairs
    const { tone, run } = surface
    for (let i = start; i < end; i++) {
      const o = i * 4
      const food = paint(nib, surface, i, hairs ? tone[o] : 0.5)
      const kind = hairs ? (food?.kind ?? 0) : 0
      if (kind === 3 && tone[o + 1] > 0.985 && surface.at[o + 2] < 0.6) copy(color, SPRINKLES[Math.floor(tone[o] * 5)])
      const same = Math.abs(to[o] - color[0]) + Math.abs(to[o + 1] - color[1]) + Math.abs(to[o + 2] - color[2]) < 3 && to[o + 3] === kind
      if (same && this.growing) continue
      if (this.growing) {
        from[o] = to[o]
        from[o + 1] = to[o + 1]
        from[o + 2] = to[o + 2]
        from[o + 3] = to[o + 3]
        since[i] = this.moving ? FADES + this.began + 0.1 : this.began + 0.1 + run[i] * 1.15 + (hairs ? tone[o + 2] * 0.12 : 0)
      } else {
        since[i] = -99
      }
      to[o] = color[0]
      to[o + 1] = color[1]
      to[o + 2] = color[2]
      to[o + 3] = kind
    }
    if (!this.growing) from.set(to.subarray(start * 4, end * 4), start * 4)
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, s.buffers.from)
    gl.bufferSubData(gl.ARRAY_BUFFER, start * 4, from, start * 4, (end - start) * 4)
    gl.bindBuffer(gl.ARRAY_BUFFER, s.buffers.to)
    gl.bufferSubData(gl.ARRAY_BUFFER, start * 4, to, start * 4, (end - start) * 4)
    gl.bindBuffer(gl.ARRAY_BUFFER, s.buffers.since)
    gl.bufferSubData(gl.ARRAY_BUFFER, start * 4, since, start, end - start)
  }

  private ready(program: Program, nib: Nib, view: View, light: Light) {
    const { p } = nib
    program.use()
    program.scene(view, light, nib.t)
    program.parts(nib)
    program.num('uDecay', p.decay.v)
    program.num('uBelly', p.belly.v)
    program.num('uCheek', p.cheek.v)
    program.num('uCheekS', nib.chewSide)
    program.num('uFluff', p.fluff.v * nib.shag)
    program.num('uClose', nib.shut)
    program.num('uTuft', nib.tuft)
    program.num('uMelt', nib.melt)
    program.num('uTall', nib.tall)
    program.num('uOld', nib.old)
    program.num('uPerk', clamp(p.perk.v, -1.2, 1.6))
    program.num('uWrap', nib.wrapped ? 1 : 0)
    program.num('uHat', nib.hatted ? 0.13 : 0)
    program.num('uTip', clamp(p.tip.v, -1.1, 1.1))
    program.vec2('uLean', p.lean.v, p.nod.v)
    program.num('uBlush', p.blush.v * (1 - p.decay.v * 0.6))
    program.vec4('uMouth', this.face.gape)
    program.vec4('uEyes', nib.eyes)
    return program
  }

  draw(nib: Nib, view: View, light: Light) {
    const { gl, programs } = this
    const { p } = nib
    this.dress(nib)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.faceTexture)
    if (this.face.draw(nib)) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.face.canvas)
    }
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.depthMask(true)

    this.ready(programs.skin, nib, view, light)
    gl.bindVertexArray(this.skinArray)
    gl.drawElements(gl.TRIANGLES, this.skinCount, gl.UNSIGNED_SHORT, 0)

    if (nib.shut < 0.94) {
      const eye = this.ready(programs.eye, nib, view, light)
      gl.bindVertexArray(this.beadArray)
      eye.num('uTilt', p.tilt.v)
      eye.num('uWet', p.wet.v)
      eye.num('uHeart', p.heart.v)
      eye.vec2('uGaze', p.gx.v, p.gy.v)
      for (const right of [0, 1]) {
        eye.int('uPart', right ? PART.eyeR : PART.eyeL)
        eye.num('uSide', right ? 1 : -1)
        gl.drawElements(gl.TRIANGLES, this.beadCount, gl.UNSIGNED_SHORT, 0)
      }
    }

    this.fur(nib, view, light)
    this.ready(programs.face, nib, view, light)
    gl.bindVertexArray(this.faceArray)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.drawArrays(gl.TRIANGLES, 0, FACE_CELLS * FACE_CELLS * 6)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  private fur(nib: Nib, view: View, light: Light) {
    const { gl, brushAt, brushBy } = this
    const { p } = nib
    const fur = this.ready(this.programs.fur, nib, view, light)
    brushAt.fill(0)
    nib.brush.forEach((b, i) => {
      brushAt.set(b.p, i * 4)
      brushAt[i * 4 + 3] = b.w
      brushBy.set(b.v, i * 4)
    })
    gl.uniform4fv(fur.at('brush'), brushAt)
    gl.uniform4fv(fur.at('brushV'), brushBy)
    fur.num('uWidth', Math.sqrt(HAIRS / this.show))
    const sway = nib.calm ? 0 : clamp(-p.yaw.speed * 0.05 - nib.spinSpeed * 0.03 - p.roll.speed * 0.05, -0.2, 0.2)
    const bounce = nib.calm ? 0 : clamp(-p.hop.speed * 0.055, -0.22, 0.22)
    fur.vec3('uSway', [sway, bounce, 0])
    gl.bindVertexArray(this.furArray)
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (HAIR_STEPS + 1) * 2, this.show)
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
  }
}

function beadMesh() {
  const v: number[] = []
  const index: number[] = []
  const [around, down] = [32, 20]
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= around; i++) {
      const q = Math.sin((j / down) * Math.PI)
      const a = (i / around) * TAU
      v.push(q * Math.cos(a), Math.cos((j / down) * Math.PI), q * Math.sin(a))
      if (j === down || i === around) continue
      const c = j * (around + 1) + i
      const d = c + around + 1
      index.push(c, c + 1, d, c + 1, d + 1, d)
    }
  }
  return { vertex: new Float32Array(v), index: new Uint16Array(index) }
}
