import { Face } from './face'
import { attribute, byteColor, clampedTexture, indices, ribbon, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import { clamp, norm, random, rgb, smooth, TAU, unit, type Vec3 } from './math'
import { PART, type Nib } from './nib'
import { EYE, FACE, FUR, LEAF, SKIN } from './shaders'

export const CREATURE = { fur: FUR, skin: SKIN, eye: EYE, leaf: LEAF, face: FACE }
export type CreaturePrograms = Record<keyof typeof CREATURE, Program>

/** Hairs at full quality. */
export const HAIRS = 70_000
const HAIR_STEPS = 5
const FACE_CELLS = 20
/** Numbers to a blade of the sprig. */
const BLADE = 15
/** Hairs given their color in one frame, so a new coat never costs a dropped one. */
const HAIRS_PER_FRAME = 14_000

const CREAM = rgb('#F1E4CF')
const BIB = rgb('#FBF3E4')
const SKIN_PINK = rgb('#E9B7A4')
const EAR_PINK = rgb('#EDB3A6')
const NOSE = rgb('#3B2426')
const SPRINKLES = ['#F0809C', '#F4CF6B', '#7CCBD0', '#FFFFFF', '#A98BE0'].map(rgb)
const IRIS: Vec3 = [0.6, 0.36, 0.15]
const LID = norm([0.35, 0.3, 0.9])

/** Where each limb borrows its color from on the body. */
const ANCHORS: readonly (Vec3 | null)[] = [
  null, norm([0.25, 0.95, 0.1]), norm([0.25, 0.95, 0.1]), norm([0.95, -0.35, 0.1]), norm([0.95, -0.35, 0.1]),
  norm([0.62, -0.72, 0.4]), norm([0.62, -0.72, 0.4]), norm([0.5, 0.5, -0.75]),
]

/** Each group's share of the hairs. The last is extra short hair for the face. */
const SHARES: readonly (readonly [part: number, share: number, face?: boolean])[] = [
  [0, 0.6], [1, 0.036], [2, 0.036], [3, 0.028], [4, 0.028], [5, 0.016], [6, 0.016], [7, 0.062], [8, 0.015], [11, 0.015], [0, 0.148, true],
]

/** One marking's worth of vertices or hairs: what they were, what they are becoming, and when the change began. */
interface Strands {
  dir: Float32Array<ArrayBuffer>
  from: Uint8Array<ArrayBuffer>
  to: Uint8Array<ArrayBuffer>
  since: Float32Array<ArrayBuffer>
  worn: Int32Array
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
const zone: Vec3 = [0, 0, 0]
const color: Vec3 = [0, 0, 0]
const other: Vec3 = [0, 0, 0]

/** The color at a place on the creature, left in `color`. Returns the food that owns it. */
function paintAt(nib: Nib, part: number, dx: number, dy: number, dz: number, r: number) {
  const { coat } = nib
  const [A, B, C] = coat.pigments
  const lid = part === PART.eyeL || part === PART.eyeR
  const on = lid || part === PART.nose ? 0 : part
  const anchor = lid ? LID : ANCHORS[on]
  const d0 = anchor ? anchor[0] : dx
  const d1 = anchor ? anchor[1] : dy
  const d2 = anchor ? anchor[2] : dz
  const wobble = on || lid ? 0 : (r - 0.5) * 0.12
  const [a, b, t] = coat.near([d0, d1, d2], wobble)
  const x = Math.abs(d0)
  const e = wobble * 0.8

  copy(zone, A)
  if (on === 0) {
    const crown = smooth(0.3, 0.16, x + e - d1 * 0.1) * smooth(0.42, 0.6, d1)
    const saddle = smooth(0.05, -0.2, d2 + e) * smooth(-0.35, -0.1, d1)
    const brow = smooth(0.34, 0.2, Math.hypot(x - 0.56, d1 - 0.12 + e, (d2 - 0.74) * 0.6))
    mixInto(zone, B, Math.max(crown, saddle))
    mixInto(zone, C, brow * 0.75)
  } else if (on < 3) {
    copy(zone, B)
    mixInto(zone, C, smooth(0.45, 0.8, dy))
  } else if (on < 5) {
    copy(other, B)
    mixInto(other, [0, 0, 0], 0.2)
    mixInto(zone, other, smooth(0, -0.35, dy))
  } else if (on < 7) {
    copy(zone, B)
    mixInto(zone, [0, 0, 0], 0.2)
  } else if (dy > 0.62) {
    copy(zone, C)
  } else {
    mixInto(zone, B, smooth(-0.25, 0.25, Math.sin((dy * 4.6 + 0.6) * 2)))
  }

  /* Every food keeps its own shade within its marking, and the newest one shows its true color. */
  const newest = coat.patches[coat.patches.length - 1]
  const own = (out: Vec3, patch: typeof a) => {
    if (!patch) return copy(out, CREAM)
    copy(out, zone)
    mixInto(out, patch.color, patch === newest && coat.patches.length > 1 ? 0.85 : 0.2)
  }
  own(color, a)
  own(other, b)
  mixInto(color, other, t)

  /* The muzzle, bib and blaze stay pale. */
  if (on === 0) {
    const bib = Math.hypot(d0, d1 + 0.52, d2 - 0.86) + wobble * 1.4
    const muzzle = Math.hypot(d0, (d1 + 0.12) * 1.1, d2 - 1) + wobble * 0.6
    const eye = Math.hypot(x - 0.35, d1 - 0.25, d2 - 0.9)
    const blaze = clamp((0.085 - x - wobble * 0.3) * 18) * clamp(d2 * 2) * clamp((0.56 - d1) * 5)
    mixInto(color, BIB, 0.62 * clamp((0.4 - eye) * 7))
    mixInto(color, BIB, Math.max(clamp((0.6 - bib) * 5), clamp((0.36 - muzzle) * 8), blaze))
  }
  return a
}

/** Draws the creature. The meadow shares its canvas, camera and light. */
export class Painter {
  /** Hairs drawn now. */
  show: number
  private readonly gl: GL
  private readonly programs: CreaturePrograms
  private readonly face = new Face()
  private readonly hairs: Strands
  private readonly tone: Float32Array<ArrayBuffer>
  private readonly skin: Strands
  private readonly furArray: WebGLVertexArrayObject
  private readonly skinArray: WebGLVertexArrayObject
  private readonly ballArray: WebGLVertexArrayObject
  private readonly leafArray: WebGLVertexArrayObject
  private readonly faceArray: WebGLVertexArrayObject
  private readonly faceTexture: WebGLTexture
  private leafBuffer: WebGLBuffer | null = null
  private blades = 0
  private sprigIs = ''
  private readonly skinCount: number
  private readonly ballCount = 56 * 40 * 6
  private readonly brushAt = new Float32Array(32)
  private readonly brushBy = new Float32Array(32)
  private lid: Vec3 = [1, 1, 1]
  private worn = -1
  /** How far a coat being put on has got, in hairs. */
  private cursor = 0
  private began = 0
  private growing = false

  constructor(gl: GL, programs: CreaturePrograms) {
    this.gl = gl
    this.programs = programs
    this.show = HAIRS
    const { dir, tone, lock } = layHairs()
    this.tone = tone
    this.furArray = vertexArray(gl, () => {
      vertices(gl, ribbon(HAIR_STEPS))
      attribute(gl, 0, 2)
      vertices(gl, dir)
      attribute(gl, 1, 4, 1)
      vertices(gl, tone)
      attribute(gl, 2, 4, 1)
      vertices(gl, lock)
      attribute(gl, 6, 3, 1)
    })
    this.hairs = this.strands(dir, this.furArray, 3, 1)

    const body = bodyMesh()
    this.skinCount = body.index.length
    let meshBuffer: WebGLBuffer | null = null
    let indexBuffer: WebGLBuffer | null = null
    this.skinArray = vertexArray(gl, () => {
      meshBuffer = vertices(gl, body.vertex)
      attribute(gl, 0, 4)
      indexBuffer = indices(gl, body.index)
    })
    this.skin = this.strands(body.vertex, this.skinArray, 1, 0)
    this.ballArray = vertexArray(gl, () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer)
      attribute(gl, 0, 4)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
    })
    this.leafArray = vertexArray(gl, () => {
      vertices(gl, ribbon(10))
      attribute(gl, 0, 2)
      this.leafBuffer = vertices(gl, new Float32Array(BLADE), gl.DYNAMIC_DRAW)
      let from = 0
      ;[4, 4, 4, 3].forEach((n, i) => {
        gl.enableVertexAttribArray(1 + i)
        gl.vertexAttribPointer(1 + i, n, gl.FLOAT, false, BLADE * 4, from * 4)
        gl.vertexAttribDivisor(1 + i, 1)
        from += n
      })
    })
    this.faceArray = vertexArray(gl, () => {
      const v: number[] = []
      const at = (i: number) => (i / FACE_CELLS) * 2 - 1
      for (let j = 0; j < FACE_CELLS; j++) {
        for (let i = 0; i < FACE_CELLS; i++) {
          v.push(at(i), at(j), at(i + 1), at(j), at(i), at(j + 1), at(i + 1), at(j), at(i + 1), at(j + 1), at(i), at(j + 1))
        }
      }
      vertices(gl, new Float32Array(v))
      attribute(gl, 0, 2)
    })
    this.faceTexture = clampedTexture(gl)
  }

  private strands(dir: Float32Array<ArrayBuffer>, array: WebGLVertexArrayObject, at: number, each: number): Strands {
    const gl = this.gl
    const n = dir.length / 4
    const from = new Uint8Array(n * 4)
    const to = new Uint8Array(n * 4)
    const since = new Float32Array(n).fill(-99)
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
    return { dir, from, to, since, worn: new Int32Array(n), buffers }
  }

  /** True while a new coat is still being put on. */
  get dressing() {
    return this.cursor < HAIRS
  }

  /** Gives every hair its food. A growing coat spreads outward from the mouth, over a few frames. */
  dress(nib: Nib) {
    const { coat } = nib
    if (coat.version !== this.worn) {
      this.worn = coat.version
      this.cursor = 0
      this.began = nib.t
      this.growing = coat.growing
      this.color(this.skin, nib, 0, this.skin.worn.length, () => 0.5)
      paintAt(nib, PART.eyeL, 0, 0, 0, 0.5)
      this.lid = color.map((v) => v / 255) as Vec3
    }
    if (!this.dressing) return
    const end = this.growing ? Math.min(HAIRS, this.cursor + HAIRS_PER_FRAME) : HAIRS
    this.color(this.hairs, nib, this.cursor, end, (i) => this.tone[i * 4])
    this.cursor = end
  }

  private color(s: Strands, nib: Nib, start: number, end: number, toneOf: (i: number) => number) {
    const { dir, from, to, since, worn } = s
    const hairs = s === this.hairs
    for (let i = start; i < end; i++) {
      const o = i * 4
      const part = dir[o + 3]
      const [x, y, z] = [dir[o], dir[o + 1], dir[o + 2]]
      const food = paintAt(nib, part, x, y, z, toneOf(i))
      let kind = 0
      if (hairs) {
        kind = food?.kind ?? 0
        if (kind === 3 && this.tone[o + 1] > 0.985 && z < 0.72) copy(color, SPRINKLES[Math.floor(this.tone[o] * 5)])
      } else if (part === PART.nose) {
        copy(color, NOSE)
      } else {
        if (!food) mixInto(color, SKIN_PINK, 0.35)
        if ((part === PART.earL || part === PART.earR) && z > 0) mixInto(color, EAR_PINK, 0.9)
      }

      const serial = food?.serial ?? 0
      const stays = worn[i] === serial
      worn[i] = serial
      const same = Math.abs(to[o] - color[0]) + Math.abs(to[o + 1] - color[1]) + Math.abs(to[o + 2] - color[2]) < 3 && to[o + 3] === kind
      if (same && this.growing) continue
      if (this.growing) {
        from[o] = to[o]
        from[o + 1] = to[o + 1]
        from[o + 2] = to[o + 2]
        from[o + 3] = to[o + 3]
        since[i] = this.began + (stays ? 1e5 : 0.14 + Math.hypot(x, y + 0.15, z - 1) * 0.45)
      } else {
        since[i] = -99
      }
      to[o] = color[0]
      to[o + 1] = color[1]
      to[o + 2] = color[2]
      to[o + 3] = kind
      if (!this.growing) from.copyWithin(o, o, o + 4)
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
    return program
  }

  /** `sprig` is off while a hat is on. */
  draw(nib: Nib, view: View, light: Light, sprig = true) {
    const { gl, programs } = this
    const { p } = nib
    this.dress(nib)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.depthMask(true)

    this.ready(programs.skin, nib, view, light)
    gl.bindVertexArray(this.skinArray)
    gl.drawElements(gl.TRIANGLES, this.skinCount, gl.UNSIGNED_SHORT, 0)

    const eye = this.ready(programs.eye, nib, view, light)
    gl.bindVertexArray(this.ballArray)
    eye.num('uTilt', p.tilt.v)
    eye.num('uSmile', p.arc.v)
    eye.num('uPupil', p.pupil.v)
    eye.num('uWet', p.wet.v)
    eye.num('uLow', p.low.v)
    eye.num('uHeart', p.heart.v)
    eye.vec2('uGaze', p.gx.v, p.gy.v)
    eye.vec3('uIris', IRIS)
    eye.vec3('uLid', this.lid)
    for (const right of [0, 1]) {
      eye.int('uPart', right ? PART.eyeR : PART.eyeL)
      eye.num('uSide', right ? -1 : 1)
      gl.drawElements(gl.TRIANGLES, this.ballCount, gl.UNSIGNED_SHORT, 0)
    }

    this.fur(nib, view, light)
    if (sprig && nib.plants) this.sprig(nib, view, light)
    this.mouth(nib, view, light)
    gl.bindVertexArray(null)
  }

  private fur(nib: Nib, view: View, light: Light) {
    const { gl, brushAt, brushBy } = this
    const { p, flow } = nib
    const fur = this.ready(this.programs.fur, nib, view, light)
    brushAt.fill(0)
    nib.brush.forEach((b, i) => {
      brushAt.set(b.p, i * 4)
      brushAt[i * 4 + 3] = b.w
      brushBy.set(b.v, i * 4)
    })
    gl.uniform4fv(fur.at('brush'), brushAt)
    gl.uniform4fv(fur.at('brushV'), brushBy)
    fur.num('uBrow', p.brow.v)
    fur.num('uBrowY', p.browY.v)
    fur.num('uBlush', p.blush.v * (1 - p.decay.v))
    fur.num('uLit', 0)
    fur.num('uWidth', Math.sqrt(HAIRS / this.show))
    fur.num('uTilt', p.tilt.v)
    fur.num('uSmile', p.arc.v)
    fur.num('uLow', p.low.v)
    fur.vec2('uFlow', flow?.x ?? 0, flow?.a ?? 0)
    if (flow) {
      fur.vec3('uFlowC', flow.color)
      fur.vec3('uFlowD', flow.d)
    }
    const sway = nib.calm ? 0 : clamp(-p.yaw.speed * 0.05 - nib.spinSpeed * 0.03 - p.roll.speed * 0.05, -0.2, 0.2)
    const bounce = nib.calm ? 0 : clamp(-p.hop.speed * 0.055, -0.22, 0.22)
    fur.vec3('uSway', [sway, bounce, 0])
    fur.vec3('uLitDir', [0, 0, 1])
    gl.bindVertexArray(this.furArray)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (HAIR_STEPS + 1) * 2, this.show)
  }

  /** A sprig that fills out with every kind of plant, and flowers from the sixth. */
  private sprig(nib: Nib, view: View, light: Light) {
    const { gl } = this
    const wilt = nib.p.wilt.v
    const now = `${nib.plants},${wilt.toFixed(3)}`
    if (now !== this.sprigIs) {
      this.sprigIs = now
      const blades = growSprig(nib.plants, wilt)
      this.blades = blades.length / BLADE
      gl.bindBuffer(gl.ARRAY_BUFFER, this.leafBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(blades), gl.DYNAMIC_DRAW)
    }
    this.ready(this.programs.leaf, nib, view, light).num('uWilt', wilt)
    gl.bindVertexArray(this.leafArray)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 22, this.blades)
  }

  private mouth(nib: Nib, view: View, light: Light) {
    const { gl } = this
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.faceTexture)
    if (this.face.draw(nib)) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.face.canvas)
    }
    this.ready(this.programs.face, nib, view, light)
    gl.bindVertexArray(this.faceArray)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.drawArrays(gl.TRIANGLES, 0, FACE_CELLS * FACE_CELLS * 6)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }
}

const LEAVES: readonly [Vec3, Vec3][] = [
  [unit('#2F5E33'), unit('#8FAE55')],
  [unit('#25502F'), unit('#6C9A4C')],
  [unit('#3C6A34'), unit('#A5B863')],
]
const STEM: [Vec3, Vec3] = [unit('#2F6B34'), unit('#5E9440')]
const POLLEN: [Vec3, Vec3] = [[0.88, 0.52, 0.1], [1, 0.84, 0.34]]
const FLOWERS: readonly { x: number; y: number; petal: [Vec3, Vec3] }[] = [
  { x: 0.03, y: 0.5, petal: [[0.98, 0.42, 0.62], [1, 0.78, 0.86]] },
  { x: -0.24, y: 0.34, petal: [[1, 0.72, 0.15], [1, 0.9, 0.5]] },
  { x: 0.25, y: 0.31, petal: [[0.56, 0.4, 0.95], [0.83, 0.75, 1]] },
]

/** Every blade of the sprig, as the leaf shader's instances: leaves first, then each flower's stem, petals and pollen. */
function growSprig(plants: number, wilt: number): number[] {
  const out: number[] = []
  const blade = (yaw: number, lean: number, x: number, y: number, long: number, wide: number, curl: number, point: number, [base, tip]: readonly [Vec3, Vec3], pit = 0) =>
    out.push(yaw, lean, x, y, long, wide, curl, point, ...base, pit, ...tip)
  const n = Math.min(12, Math.ceil(plants * 0.8))
  for (let i = 0; i < n; i++) blade(i * 2.399 + 0.5, 0.18 + (i / n) * 0.95, 0, 0, 0.5 - (i / n) * 0.14, 0.1, 0.55, 0.85, LEAVES[i % LEAVES.length])
  const flowers = plants < 6 ? 0 : plants < 11 ? 1 : plants < 16 ? 2 : 3
  for (const { x, y, petal } of FLOWERS.slice(0, flowers)) {
    const high = y * (1 - wilt * 0.6)
    blade(0, 0.12, x * 0.4, 0, high * 1.02, 0.018, 0, 1, STEM)
    for (let q = 0; q < 6; q++) blade((q / 6) * TAU, 1.1, x, high, 0.19, 0.075, -0.7, 0.62, petal, 1.05)
    for (let q = 0; q < 9; q++) blade((q / 9) * TAU, 0.75, x, high + 0.012, 0.042, 0.017, 0.5, 0.7, POLLEN, 1.05)
  }
  return out
}

/** Hairs are laid out evenly and then shuffled, so drawing fewer of them thins the coat evenly. */
function layHairs() {
  const r = random(9)
  const order = Uint32Array.from({ length: HAIRS }, (_, i) => i)
  for (let i = HAIRS - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const onFace = (x: number, y: number, z: number): Vec3 => [x, z * 0.995 + y * 0.1, y * 0.995 - z * 0.1]
  const dir = new Float32Array(HAIRS * 4)
  const tone = new Float32Array(HAIRS * 4)
  const lock = new Float32Array(HAIRS * 3)
  let k = 0
  for (const [part, share, face] of SHARES) {
    const last = share === SHARES[SHARES.length - 1][1]
    const count = last ? HAIRS - k : Math.round(HAIRS * share)
    const span = face ? 0.42 : 2
    const locks = Math.round(count / 26)
    const seat = (i: number, of: number, twist: number): Vec3 => {
      const y = 1 - (span * (i + 0.5)) / of
      const a = i * 2.399963 + twist
      const q = Math.sqrt(1 - y * y)
      return face ? onFace(q * Math.cos(a), y, q * Math.sin(a)) : [q * Math.cos(a), y, q * Math.sin(a)]
    }
    const centers = Array.from({ length: locks }, (_, i) => {
      const c = seat(i, locks, 0)
      return face ? c : (c.map((v) => v + (r() - 0.5) * 0.05) as Vec3)
    })
    const reach = Math.ceil(Math.sqrt(locks) * 2.2)
    for (let i = 0; i < count && k < HAIRS; i++, k++) {
      const o = order[k]
      const d = seat(i, count, r() * 0.5)
      dir.set(d, o * 4)
      dir[o * 4 + 3] = part
      tone.set([r(), r(), r(), r()], o * 4)
      const near = Math.floor((i / count) * locks)
      let best = d
      let least = 9
      for (let j = Math.max(0, near - reach); j < Math.min(locks, near + reach); j++) {
        const l = centers[j]
        const far = (l[0] - d[0]) ** 2 + (l[1] - d[1]) ** 2 + (l[2] - d[2]) ** 2
        if (far < least) {
          least = far
          best = l
        }
      }
      lock.set(best, o * 3)
    }
  }
  return { dir, tone, lock }
}

/** A sphere for each part that has skin. The body comes first, and lends its sphere to the eyes. */
function bodyMesh() {
  const v: number[] = []
  const index: number[] = []
  for (const part of [0, 1, 2, 3, 4, 5, 6, 7, PART.nose]) {
    const around = part ? 20 : 56
    const down = part ? 14 : 40
    const start = v.length / 4
    for (let j = 0; j <= down; j++) {
      for (let i = 0; i <= around; i++) {
        const q = Math.sin((j / down) * Math.PI)
        const a = (i / around) * TAU
        v.push(q * Math.cos(a), Math.cos((j / down) * Math.PI), q * Math.sin(a), part)
      }
    }
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < around; i++) {
        const a = start + j * (around + 1) + i
        const b = a + around + 1
        index.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
  return { vertex: new Float32Array(v), index: new Uint16Array(index) }
}
