import { indices, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import { clamp, lerp, norm, smooth, Spring, TAU, unit, type Vec3 } from './math'
import type { Nib } from './nib'
import { WEAR } from './shaders'

export const CLOTHES = { wear: WEAR }

export type Garment = 'none' | 'scarf' | 'hat' | 'glasses'

/** How its surface is woven: rows around, rows along, how deep the stitches are cut, and shine. A shine of -1 is a knit. */
type Stuff = readonly [number, number, number, number]
const KNIT: Stuff = [1, 1, 0.5, -1]
const YARN: Stuff = [0, 0, 0, 0]
const STRAW: Stuff = [1, 1, 0.42, 0.05]
const RIBBON: Stuff = [0, 0, 0, 0.08]
const SHELL: Stuff = [0, 0, 0, 1]

const STRIDE = 15

class Mesh {
  readonly v: number[] = []
  readonly index: number[] = []

  /** A surface over (0 to 1)², `across` by `along` cells. Normals come from its neighbors. */
  sheet(across: number, along: number, at: (u: number, v: number) => Vec3, color: (u: number, v: number) => Vec3, weave: readonly [number, number], stuff: Stuff) {
    const start = this.v.length / STRIDE
    const e = 0.002
    for (let j = 0; j <= along; j++) {
      for (let i = 0; i <= across; i++) {
        const u = i / across
        const v = j / along
        const p = at(u, v)
        const [a, b] = [at(u + e, v), at(u - e, v)]
        const [c, d] = [at(u, Math.min(1, v + e)), at(u, Math.max(0, v - e))]
        const s = a.map((q, k) => q - b[k])
        const t = c.map((q, k) => q - d[k])
        const n = norm([s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]])
        this.v.push(...p, ...n, u * weave[0], v * weave[1], ...color(u, v), ...stuff)
      }
    }
    for (let j = 0; j < along; j++) {
      for (let i = 0; i < across; i++) {
        const a = start + j * (across + 1) + i
        const b = a + across + 1
        this.index.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }

  /** A tube along a path, `rx` by `ry` in section. */
  tube(path: (v: number) => Vec3, rx: number, ry: number, along: number, color: Vec3, stuff: Stuff, up: Vec3 = [0, 1, 0]) {
    const e = 0.004
    this.sheet(12, along, (u, v) => {
      const p = path(v)
      const q = path(v + e)
      const o = path(v - e)
      const t = norm(q.map((c, k) => c - o[k]))
      const s = norm([up[1] * t[2] - up[2] * t[1], up[2] * t[0] - up[0] * t[2], up[0] * t[1] - up[1] * t[0]])
      const r = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]]
      const a = u * TAU
      return [0, 1, 2].map((k) => p[k] + s[k] * Math.cos(a) * rx + r[k] * Math.sin(a) * ry) as Vec3
    }, () => color, [1, 1], stuff)
  }
}

const RASPBERRY = unit('#C8436F')
const CREAM = unit('#FFF3DC')
const STRAW_GOLD = unit('#EBC777')
const STRAW_DARK = unit('#D3A653')
const INK_BLUE = unit('#1B3FC4')
const TORTOISE = unit('#5A2C1C')

/** Wide stripes with thin cream lines between them. */
const stripes = (v: number): Vec3 => (Math.abs(((v * 1) % 1) - 0.5) > 0.36 ? CREAM : RASPBERRY)

function scarf(): Mesh {
  const m = new Mesh()
  m.sheet(22, 120, (u, v) => {
    const a = v * TAU + 0.4
    const b = u * TAU
    const fold = 1 + 0.09 * Math.sin(a * 3 + 0.8) + 0.05 * Math.sin(a * 7)
    /* A crease wanders along the outside, where the cloth is folded over itself. */
    const crease = 1 - 0.42 * Math.exp(-(((Math.sin(b) - 0.12 - 0.3 * Math.sin(a * 2 + 1)) / 0.2) ** 2)) * Math.max(0, Math.cos(b))
    const r = 0.95 + Math.cos(b) * 0.1 * fold * crease
    const drop = 0.05 * Math.cos(a - Math.PI / 2)
    return [Math.cos(a) * r * 0.985, -0.5 - drop + Math.sin(b) * 0.145 * fold, Math.sin(a) * r * 1.03]
  }, (_u, v) => stripes(v * 13), [14, 156], KNIT)
  /* The two ends hang from a knot at the front, over the belly, one on top of the other. */
  const end = (x: number, long: number, sway: number, lift: number) => {
    const at = (side: number, thick: number, v: number): Vec3 => {
      const wide = lerp(0.085, 0.135, smooth(0, 0.35, v))
      const across = x + sway * v + side * wide
      const bulge = 1.06 + 0.1 * Math.sin(v * Math.PI * 0.9) + 0.012 * Math.cos(side * 4 + v * 4)
      return [across, -0.54 - v * long, Math.sqrt(Math.max(0.05, 1 - across * across * 0.7)) * bulge - 0.04 * v * v + lift + thick * 0.026]
    }
    m.sheet(28, 34, (u, v) => {
      const a = u * TAU
      return at(Math.cos(a), Math.sin(a), v)
    }, (_u, v) => stripes(v * 3 + 0.5), [16, Math.round(long * 62)], KNIT)
    for (let i = 0; i < 8; i++) {
      const side = (i / 7) * 1.8 - 0.9
      const lean = Math.sin(i * 2.4 + x * 9) * 0.014
      m.tube((v) => {
        const [px, py, pz] = at(side, 0, 1)
        return [px + lean * v, py + 0.015 - v * 0.1, pz + 0.012 * Math.sin(v * 3 + i)]
      }, 0.0135, 0.0135, 6, i % 2 ? CREAM : RASPBERRY, YARN, [0, 0, 1])
    }
  }
  end(-0.17, 0.34, 0.09, 0)
  end(-0.29, 0.44, -0.05, 0.06)
  m.sheet(26, 18, (u, v) => {
    const a = u * TAU
    const b = lerp(0.02, Math.PI - 0.02, v)
    const waist = 1 - 0.14 * Math.cos(b) ** 2
    return [-0.24 + Math.sin(b) ** 0.7 * Math.cos(a) * 0.125 * waist, -0.51 + Math.cos(b) * 0.165, 1.04 + Math.sin(b) ** 0.7 * Math.sin(a) * 0.12]
  }, () => RASPBERRY, [16, 9], KNIT)
  return m
}

function hat(): Mesh {
  const m = new Mesh()
  const tilt = -0.16
  const seat = (x: number, y: number, z: number): Vec3 => {
    const [c, s] = [Math.cos(tilt), Math.sin(tilt)]
    const [a, b] = [Math.cos(-0.12), Math.sin(-0.12)]
    const [px, py] = [c * x - s * y, s * x + c * y]
    return [px + 0.03, 1.09 + a * py - b * z, b * py + a * z + 0.02]
  }
  const lathe = (radius: (v: number) => number, height: (v: number) => number, wave: number, color: (v: number) => Vec3, rows: number, stuff: Stuff) =>
    m.sheet(64, 26, (u, v) => {
      const a = u * TAU
      const r = radius(v)
      return seat(Math.cos(a) * r, height(v) + wave * v * v * Math.sin(a * 2 + 0.6), Math.sin(a) * r)
    }, (_u, v) => color(v), [90, rows], stuff)
  const straw = (v: number) => (Math.floor(v * 9) % 2 ? STRAW_GOLD : (STRAW_GOLD.map((c, i) => lerp(c, STRAW_DARK[i], 0.4)) as Vec3))
  lathe((v) => 0.27 + v * 0.27, (v) => -0.02 - 0.05 * v + 0.05 * v * v, 0.035, straw, 13, STRAW)
  lathe((v) => 0.27 * Math.sqrt(1 - Math.max(0, (v - 0.55) / 0.45) ** 2.6) + 0.001, (v) => 0.3 * Math.min(1, v / 0.72) + 0.035 * smooth(0.7, 1, v), 0, straw, 16, STRAW)
  lathe((v) => 0.287 - 0.004 * v, (v) => 0.012 + v * 0.085, 0, () => INK_BLUE, 4, RIBBON)
  return m
}

function glasses(): Mesh {
  const m = new Mesh()
  const frame = (side: number) => {
    const turn = side * 0.26
    m.tube((v) => {
      const a = v * TAU
      const x = Math.cos(a) * 0.255
      const y = Math.sin(a) * 0.245
      return [side * 0.335 + x * Math.cos(turn), 0.215 + y, 1.045 - x * Math.sin(turn) * 1.0 - Math.abs(side * 0.335) * 0.12]
    }, 0.026, 0.026, 64, TORTOISE, SHELL, [0, 0, 1])
    /* The arm runs back into the fur. */
    m.tube((v) => {
      const a = smooth(0, 1, v)
      return [side * lerp(0.585, 0.97, a), lerp(0.24, 0.3, v), lerp(0.94, 0.12, v * (0.6 + 0.4 * v))]
    }, 0.02, 0.024, 16, TORTOISE, SHELL)
  }
  frame(-1)
  frame(1)
  m.tube((v) => [(v - 0.5) * 0.2, 0.235 + Math.sin(v * Math.PI) * 0.035, 1.03 + Math.sin(v * Math.PI) * 0.035], 0.02, 0.02, 12, TORTOISE, SHELL)
  return m
}

const PATTERNS: Record<Exclude<Garment, 'none'>, () => Mesh> = { scarf, hat, glasses }

/** What the creature has on. Each piece is made the first time it is worn. */
export class Wardrobe {
  private readonly gl: GL
  private readonly program: Program
  private readonly made = new Map<Garment, { array: WebGLVertexArrayObject; count: number }>()
  private on: Garment = 'none'
  private readonly settle = new Spring(0, 150, 14)
  private readonly drag = new Spring(0, 40, 6)

  constructor(gl: GL, program: Program) {
    this.gl = gl
    this.program = program
  }

  put(garment: Garment) {
    if (garment === this.on) return false
    this.on = garment
    this.settle.v = 0
    this.settle.speed = 0
    this.settle.to = 1
    return true
  }

  /** A hat takes the sprig's place. */
  get covers() {
    return this.on === 'hat'
  }

  private make(garment: Exclude<Garment, 'none'>) {
    const { gl } = this
    const mesh = PATTERNS[garment]()
    const array = vertexArray(gl, () => {
      vertices(gl, new Float32Array(mesh.v))
      let from = 0
      ;[3, 3, 2, 3, 4].forEach((n, i) => {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, from * 4)
        from += n
      })
      indices(gl, new Uint16Array(mesh.index))
    })
    const made = { array, count: mesh.index.length }
    this.made.set(garment, made)
    return made
  }

  draw(dt: number, nib: Nib, view: View, light: Light) {
    if (this.on === 'none') return
    const { gl, program, settle, drag } = this
    drag.to = nib.calm ? 0 : clamp(-nib.p.yaw.speed * 0.05 - nib.p.roll.speed * 0.06, -0.12, 0.12)
    for (const s of [settle, drag]) {
      if (nib.calm) s.settle()
      else s.step(dt)
    }
    const { array, count } = this.made.get(this.on) ?? this.make(this.on)
    program.use()
    program.scene(view, light, nib.t)
    program.parts(nib)
    program.num('uSettle', settle.v)
    program.vec3('uDrag', [drag.v, 0, 0])
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(array)
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
  }
}
