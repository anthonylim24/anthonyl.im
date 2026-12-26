import { facing, form, PART } from './body'
import { indices, vertexArray, vertices, type GL, type Program, type View } from './gl'
import type { Light } from './light'
import { clamp, lerp, norm, smooth, Spring, TAU, unit, type Vec3 } from './math'
import { EYE_AT, type Nib } from './nib'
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

/** A point just off the body: `around` it from the front, at a height. */
const over = (around: number, y: number, off: number): Vec3 => {
  const q = Math.sqrt(1 - y * y)
  const at = form([Math.sin(around) * q, y, Math.cos(around) * q])
  const out = 1 + off / Math.hypot(at[0], at[2])
  return [at[0] * out, at[1], at[2] * out]
}

/** Where the scarf lies: over the shoulders, and dipping under the mouth in front. The fur shader's `wrapped` agrees. */
const lies = (around: number) => 0.06 - 0.42 * smooth(-0.05, 1, Math.cos(around))
/** Half its width. It is gathered narrower where it goes over the arms and round the back. */
const wide = (around: number) => 0.105 + 0.035 * smooth(0, 0.9, Math.cos(around))

/** How much an arm lifts it, on its way over one. */
const shoulder = (around: number) => Math.exp(-(((Math.abs(Math.sin(around / 2)) - 0.6) / 0.13) ** 2))

/** It has no neck, so the scarf goes round the body below the mouth and rests on the arms. */
function scarf(): Mesh {
  const m = new Mesh()
  m.sheet(26, 144, (u, v) => {
    const a = v * TAU + 0.4
    const b = u * TAU
    const fold = 1 + 0.07 * Math.sin(a * 3 + 0.8) + 0.04 * Math.sin(a * 7)
    /* A crease wanders along the outside, where the cloth is folded over itself. */
    const crease = 1 - 0.32 * Math.exp(-(((Math.sin(b) - 0.12 - 0.3 * Math.sin(a * 2 + 1)) / 0.2) ** 2)) * Math.max(0, Math.cos(b))
    /* A flat strap pulled snug: its edges go down into the pile, and the pile laps over them. */
    return over(a, lies(a) + Math.sin(b) * wide(a) * fold, Math.sign(Math.cos(b)) * Math.abs(Math.cos(b)) ** 0.7 * 0.088 * crease - 0.022 + 0.018 * shoulder(a))
  }, (u, v) => {
    const sunk = 0.5 + 0.5 * smooth(0, 0.6, Math.cos(u * TAU))
    return stripes(v * 19).map((c) => c * sunk) as Vec3
  }, [11, 190], KNIT)
  const KNOT_AT = 0.52
  const end = (from: number, to: number, long: number, lift: number) => {
    const at = (side: number, thick: number, v: number): Vec3 => {
      const half = lerp(0.085, 0.135, smooth(0, 0.45, v))
      const y = lies(KNOT_AT) - 0.03 - v * long
      /* It hangs from the knot, clear of the belly as that curves away under it. */
      const [x, , z] = over(lerp(from, to, v), lies(KNOT_AT), 0.07 - v * 0.05 + lift + thick * 0.024 + 0.014 * Math.sin(v * 6 + side))
      return [x + side * half, y + side * (to - from) * 0.12, z - side * half * 0.35]
    }
    m.sheet(28, 34, (u, v) => {
      const a = u * TAU
      return at(Math.cos(a), Math.sin(a), v)
    }, (_u, v) => stripes(v * 3 + 0.5), [15, Math.round(long * 80)], KNIT)
    for (let i = 0; i < 8; i++) {
      const side = (i / 7) * 1.8 - 0.9
      m.tube((v) => {
        const [px, py, pz] = at(side, 0, 1)
        return [px + Math.sin(i * 2.4 + from * 9) * 0.012 * v, py + 0.012 - v * 0.085, pz + v * 0.01 + 0.008 * Math.sin(v * 3 + i)]
      }, 0.014, 0.014, 6, i % 2 ? CREAM : RASPBERRY, YARN, [0, 0, 1])
    }
  }
  end(0.55, 0.7, 0.44, 0)
  end(0.46, 0.36, 0.34, 0.045)
  const [kx, ky, kz] = over(KNOT_AT, lies(KNOT_AT), 0.07)
  m.sheet(26, 18, (u, v) => {
    const a = u * TAU
    const b = lerp(0.02, Math.PI - 0.02, v)
    const waist = 1 - 0.14 * Math.cos(b) ** 2
    const [px, pz] = [Math.sin(b) ** 0.7 * Math.cos(a) * 0.115 * waist, Math.sin(b) ** 0.7 * Math.sin(a) * 0.085]
    const [c, d] = [Math.cos(KNOT_AT), Math.sin(KNOT_AT)]
    return [kx + px * c + pz * d, ky + Math.cos(b) * 0.135, kz - px * d + pz * c]
  }, () => RASPBERRY, [12, 7], KNIT)
  return m
}

/** The radius of the straw hat's crown, wide enough for the foot of an elder's rope. */
const WELL = 0.37

/** Open at the crown: it sits round the foot of the topknot, which stands out of the top. */
function hat(): Mesh {
  const m = new Mesh()
  const tilt = -0.13
  const seat = (x: number, y: number, z: number): Vec3 => {
    const [c, s] = [Math.cos(tilt), Math.sin(tilt)]
    const [a, b] = [Math.cos(-0.1), Math.sin(-0.1)]
    const [px, py] = [c * x - s * y, s * x + c * y]
    return [px + 0.02, -0.035 + a * py - b * z, b * py + a * z]
  }
  const lathe = (radius: (v: number) => number, height: (v: number) => number, wave: number, color: (v: number) => Vec3, rows: number, stuff: Stuff) =>
    m.sheet(64, 26, (u, v) => {
      const a = u * TAU
      const r = radius(v)
      return seat(Math.cos(a) * r, height(v) + wave * v * v * Math.sin(a * 2 + 0.6), Math.sin(a) * r)
    }, (_u, v) => color(v), [90, rows], stuff)
  const straw = (v: number) => (Math.floor(v * 9) % 2 ? STRAW_GOLD : (STRAW_GOLD.map((c, i) => lerp(c, STRAW_DARK[i], 0.4)) as Vec3))
  lathe((v) => WELL + v * 0.3, (v) => -0.05 - 0.05 * v + 0.05 * v * v, 0.035, straw, 13, STRAW)
  /* The crown goes up, over a rounded lip, and a little way back down inside. */
  lathe((v) => WELL - 0.02 * v - 0.05 * smooth(0.6, 0.85, v), (v) => -0.05 + 0.17 * Math.sin(Math.min(1, v / 0.72) * Math.PI * 0.5) - 0.09 * smooth(0.76, 1, v), 0, (v) => straw(v).map((c) => c * lerp(1, 0.45, smooth(0.8, 0.92, v))) as Vec3, 16, STRAW)
  /* Seen from under the brim, the inside of the crown is in shade. */
  lathe((v) => WELL - 0.001 - 0.075 * v, (v) => -0.053 + v * 0.08, 0, () => STRAW_DARK.map((c) => c * 0.45) as Vec3, 6, STRAW)
  lathe((v) => WELL + 0.014 - 0.008 * v, (v) => -0.035 + v * 0.085, 0, () => INK_BLUE, 4, RIBBON)
  return m
}

/** How far forward the face is at the eyes. */
const FRONT = form(facing(EYE_AT[0], EYE_AT[1]))[2]
/** The face between the eyes, as far up and down as the rims reach once it is squashed in sleep. */
const BROW = form(facing(0, EYE_AT[1] + 0.29))
const CHEEK = form(facing(0, EYE_AT[1] - 0.29))

/** How far the face has tipped from upright: asleep it slopes back, and what sits on it leans the same way. */
export function tipped(nib: Pick<Nib, 'seat'>) {
  const slope = (top: Vec3, foot: Vec3) => Math.atan2(top[2] - foot[2], top[1] - foot[1])
  return slope(nib.seat(BROW), nib.seat(CHEEK)) - slope(BROW, CHEEK)
}

function glasses(): Mesh {
  const m = new Mesh()
  const [ex, ey] = EYE_AT
  const front = FRONT
  const frame = (side: number) => {
    const turn = side * 0.3
    m.tube((v) => {
      const a = v * TAU
      const x = Math.cos(a) * 0.17
      return [side * ex + x * Math.cos(turn), ey - 0.004 + Math.sin(a) * 0.165, front + 0.085 - x * Math.sin(turn)]
    }, 0.019, 0.019, 64, TORTOISE, SHELL, [0, 0, 1])
    /* The arm lies along the fur, then dives into it. */
    m.tube((v) => {
      const a = lerp(0.47, 1.15, v)
      const at = form(norm([Math.sin(a), ey + 0.02 + v * 0.06, Math.cos(a)]))
      const off = lerp(0.1, -0.42, smooth(0.15, 0.75, v))
      const hinge = [ex + 0.17 * Math.cos(turn * side), ey + 0.02, front + 0.085 - 0.17 * Math.sin(0.3)]
      const back = smooth(0, 0.55, v)
      return [side * lerp(hinge[0], at[0] + off, back), lerp(hinge[1], at[1], back), lerp(hinge[2], at[2] + off, back)]
    }, 0.015, 0.018, 16, TORTOISE, SHELL)
  }
  frame(-1)
  frame(1)
  m.tube((v) => [(v - 0.5) * 0.28, ey + 0.03 + Math.sin(v * Math.PI) * 0.028, front + 0.13 + Math.sin(v * Math.PI) * 0.03], 0.015, 0.015, 12, TORTOISE, SHELL)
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
    program.int('uPart', this.on === 'hat' ? PART.tie : PART.body)
    /* Cloth goes where the body under it goes. */
    program.num('uCloth', this.on === 'scarf' ? 1 : 0)
    program.num('uCheek', nib.p.cheek.v)
    program.num('uCheekS', nib.chewSide)
    program.num('uMelt', nib.melt)
    program.num('uTall', nib.tall)
    program.vec2('uLean', nib.p.lean.v, nib.p.nod.v)
    /* Glasses keep their shape, and go where the eyes go when the face sinks or spreads. */
    const [ex, ey] = EYE_AT
    const [nose, eye] = [nib.seat([0, ey, FRONT]), nib.seat([ex, ey, FRONT])]
    const facial = this.on === 'glasses'
    /* The young have less of a neck to their pleats, so a hat rides higher on them, clear of the fur. So it does when the fur swells in sleep. */
    const ride = this.on === 'hat' ? 0.11 * smooth(2, 0, nib.p.age.v) + 0.05 * nib.melt : 0
    program.vec3('uShift', facial ? [nose[0], nose[1] - ey, nose[2] - FRONT - 0.035 * nib.melt] : [0, ride, 0])
    program.num('uPitch', facial ? tipped(nib) : 0)
    program.vec3('uHinge', [0, ey, FRONT])
    program.num('uSpread', facial ? (eye[0] - nose[0]) / ex : 1)
    program.num('uSettle', settle.v)
    program.vec3('uDrag', [drag.v, 0, 0])
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(array)
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
  }
}
