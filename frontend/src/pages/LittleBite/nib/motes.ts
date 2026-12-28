import { attribute, QUAD, vertexArray, vertices, type GL, type Program, type View } from './gl'
import { clamp, pick, TAU, unit, type Vec3 } from './math'
import { MOTE } from './shaders'

export const AIR = { mote: MOTE }

const CRUMB = 0
const HEART = 1
const SEED = 2
const FIREFLY = 3
const CONFETTI = 4
const SNORE = 5
const WING = 6

const MAX = 420
const STRIDE = 12

interface Bit {
  kind: number
  x: number
  y: number
  vx: number
  vy: number
  r: number
  color: Vec3
  a: number
  spin: number
  life: number
  t: number
  seed: number
}

const HEART_PINK: Vec3 = unit('#F4557C')
const SEED_WHITE: Vec3 = unit('#FFFCEC')
const CONFETTI_COLORS = ['#103AD5', '#C64679', '#F4CF6B', '#168477', '#FFFBF0', '#BDD7FE'].map(unit)
const WINGS = ['#F4A23A', '#6FA8F0', '#FFF6E2'].map(unit)

/** Where something may fly without crossing words, in CSS pixels. */
export interface Air {
  left: number
  right: number
  top: number
}

interface Butterfly {
  x: number
  y: number
  vx: number
  vy: number
  t: number
  color: Vec3
  side: number
  scared: boolean
}

/** How far a butterfly means to stay from words. */
const SHY = 56

/** What drifts through the air, in CSS pixels, drawn with the scene in one call. */
export class Motes {
  butterfly: Butterfly | null = null
  private readonly gl: GL
  private readonly program: Program
  private readonly array: WebGLVertexArrayObject
  private readonly buffer: WebGLBuffer
  private readonly data = new Float32Array(MAX * STRIDE)
  private count = 0
  private bits: Bit[] = []
  private untilVisit = 6
  private air: Air | null = null

  constructor(gl: GL, program: Program) {
    this.gl = gl
    this.program = program
    let buffer: WebGLBuffer | null = null
    this.array = vertexArray(gl, () => {
      vertices(gl, QUAD)
      attribute(gl, 0, 2)
      buffer = vertices(gl, this.data, gl.DYNAMIC_DRAW)
      for (const i of [1, 2, 3]) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, STRIDE * 4, (i - 1) * 16)
        gl.vertexAttribDivisor(i, 1)
      }
    })
    this.buffer = buffer as unknown as WebGLBuffer
  }

  private add(kind: number, x: number, y: number, speed: number, up: number, rest: Partial<Bit>) {
    const a = Math.random() * TAU
    this.bits.push({
      kind, x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - up, r: 4, color: SEED_WHITE, a: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 9, life: 1, t: 0, seed: Math.random() * TAU, ...rest,
    })
  }
  crumbs(x: number, y: number, n: number, colors: readonly Vec3[]) {
    for (let i = 0; i < n; i++) {
      this.add(CRUMB, x + (Math.random() - 0.5) * 14, y, 30 + Math.random() * 90, 80, { r: 1.4 + Math.random() * 2.4, color: pick(colors) })
    }
  }
  /** `size` is the creature's radius, which hearts keep in proportion to. */
  hearts(x: number, y: number, size: number, n = 1, spread = 14) {
    for (let i = 0; i < n; i++) {
      this.add(HEART, x + (Math.random() - 0.5) * spread, y, 24, 84, { r: clamp(size / 13, 9, 20) * (0.85 + Math.random() * 0.5), color: HEART_PINK, a: 0, spin: 0, life: 1.5 })
    }
  }
  seeds(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) this.add(SEED, x, y, 40 + Math.random() * 110, 10, { r: 3 + Math.random() * 4, life: 1.8 })
  }
  confetti(x: number, y: number, n: number, wide: number) {
    for (let i = 0; i < n; i++) {
      this.add(CONFETTI, x + (Math.random() - 0.5) * wide, y, 120 + Math.random() * 380, 320, { r: 5 + Math.random() * 5, color: pick(CONFETTI_COLORS), life: 3 })
    }
  }
  snore(x: number, y: number, color: Vec3) {
    this.add(SNORE, x, y, 0, 30, { vx: 14, r: 8, color, a: 0, spin: 0, life: 2.6 })
  }
  clear() {
    this.bits = []
    this.butterfly = null
  }

  /** A butterfly crosses now and then when things are going well. */
  visit(dt: number, welcome: boolean, view: View, air: Air | null) {
    const f = this.butterfly
    this.air = air
    const [left, right, top] = [air?.left ?? 0, air?.right ?? view.w, air?.top ?? 0]
    if (!f) {
      this.untilVisit -= dt
      if (!welcome || this.untilVisit > 0) return
      /* It comes and goes by a side that is open to the edge of the screen. */
      const doors = [...(left <= 0 ? [-1] : []), ...(right >= view.w ? [1] : [])]
      if (!doors.length) return
      const side = pick(doors)
      this.butterfly = { x: side < 0 ? -30 : view.w + 30, y: Math.max(top + 40, view.y - view.R * 1.2), vx: 0, vy: 0, t: 0, color: pick(WINGS), side, scared: false }
      return
    }
    f.t += dt
    const leaving = f.scared || !welcome || f.t > 13
    const tx = leaving ? view.x + f.side * (view.w + 90) : clamp(view.x + Math.sin(f.t * 0.7 + 1) * view.R * 1.3, left + SHY, right - SHY)
    const ty = Math.max(top + SHY, view.y - view.R * (leaving ? 1.3 : 0.95 + Math.sin(f.t * 1.1) * 0.4))
    const k = f.scared ? 7 : 2.4
    f.vx += ((tx - f.x) * k * 0.5 - f.vx * 2.1 + Math.sin(f.t * 6.1) * 120) * dt
    f.vy += ((ty - f.y) * k * 0.7 - f.vy * 2.4 + Math.sin(f.t * 9.3) * 210) * dt
    f.x += f.vx * dt
    f.y += f.vy * dt
    if (leaving && (f.y < -40 || f.x < -60 || f.x > view.w + 60)) {
      this.butterfly = null
      this.untilVisit = 22 + Math.random() * 30
    }
  }

  private put(kind: number, x: number, y: number, r: number, a: number, color: Vec3, alpha: number, sx = 1, sy = 1) {
    if (this.count >= MAX) return
    this.data.set([x, y, r, a, color[0], color[1], color[2], alpha, kind, sx, sy, 0], this.count++ * STRIDE)
  }

  draw(dt: number, t: number, view: View, stars: number, gloom: number) {
    this.count = 0
    this.drift(t, view, stars, gloom)
    let kept = 0
    for (const b of this.bits) {
      b.t += dt
      if (b.t > b.life) continue
      this.bits[kept++] = b
      this.fall(b, dt)
    }
    this.bits.length = kept
    this.wings(view)
    if (!this.count) return
    const { gl } = this
    this.program.use().vec2('res', view.w, view.h)
    gl.bindVertexArray(this.array)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * STRIDE)
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count)
    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.bindVertexArray(null)
  }

  /** Fireflies after dark, seeds on the breeze by day. */
  private drift(t: number, view: View, stars: number, gloom: number) {
    const night = clamp(stars * 1.4 - 0.2) * (1 - gloom)
    for (let i = 0; i < 18; i++) {
      const a = i * 2.4
      if (night > 0.02) {
        const x = ((i * 0.618 + 0.1) % 1) * view.w + Math.sin(t * 0.31 + a) * 34
        const y = view.y + view.R * (0.55 + ((i * 0.377) % 1) * 1.2) - Math.abs(Math.sin(t * 0.23 + a * 1.7)) * view.R * 0.9
        const k = Math.max(0, Math.sin(t * 1.3 + a * 3)) ** 2 * night
        if (k > 0.03) this.put(FIREFLY, x, y, 15, 0, [0.9, 0.96, 0.5], k)
      }
      const day = 1 - night
      if (i < 9 && day > 0.05 && gloom < 0.4) {
        const u = (t * 0.018 * (1 + (i % 3) * 0.3) + i * 0.137) % 1
        const y = view.y - view.R * 1.1 + ((i * 0.39) % 1) * view.R * 2.2 + Math.sin(t * 0.8 + a) * 14
        this.put(CRUMB, u * (view.w + 60) - 30, y, 1.2 + (i % 3) * 0.5, 0, SEED_WHITE, 0.55 * Math.sin(u * Math.PI) * day)
      }
    }
  }

  private fall(b: Bit, dt: number) {
    if (b.kind === CRUMB) {
      b.vy += 900 * dt
    } else if (b.kind === CONFETTI) {
      b.vy += 520 * dt
      b.vx *= 1 - 1.4 * dt
      b.vy *= 1 - 1.5 * dt
    } else {
      b.vx *= 1 - 1.6 * dt
      if (b.kind === SEED) b.vy = b.vy * (1 - 2 * dt) + 16 * dt
    }
    const sways = b.kind === HEART || b.kind === SNORE
    b.x += (b.vx + (sways ? Math.sin(b.t * 4 + b.seed) * 16 : 0)) * dt
    b.y += b.vy * dt
    b.a += b.spin * dt
    const u = b.t / b.life
    const alpha = Math.min(1, (1 - u) * 3.2)
    if (b.kind === HEART) {
      this.put(HEART, b.x, b.y, b.r * Math.min(1, b.t * 7) * (1 + Math.sin(b.t * 9) * 0.05), Math.sin(b.t * 3 + b.seed) * 0.2, b.color, alpha)
    } else if (b.kind === SNORE) {
      this.put(SNORE, b.x, b.y, b.r * (0.6 + u * 0.8), 0, b.color, alpha * 0.85 * Math.min(1, b.t * 3))
    } else if (b.kind === CONFETTI) {
      this.put(CONFETTI, b.x, b.y, b.r, b.a, b.color, alpha, 1, Math.cos(b.t * 8 + b.seed))
    } else {
      this.put(b.kind, b.x, b.y, b.r, b.a, b.color, alpha, 1, b.kind === CRUMB ? 0.72 : 1)
    }
  }

  private wings(view: View) {
    const f = this.butterfly
    if (!f) return
    const { air } = this
    /* The page can scroll words under it, so it is never seen where they are. */
    const inside = air ? Math.min(air.left > 0 ? f.x - air.left : 99, air.right < view.w ? air.right - f.x : 99, f.y - air.top) : 99
    const alpha = clamp((inside - 14) / 24)
    const open = 0.22 + Math.abs(Math.sin(f.t * 15)) * 0.78
    const lean = clamp(f.vx / 260, -0.5, 0.5)
    const r = clamp(view.R * 0.08, 9, 17)
    this.put(WING, f.x, f.y, r, lean, f.color, alpha, open)
    this.put(WING, f.x, f.y, r, lean, f.color, alpha, -open)
    this.put(CRUMB, f.x, f.y, r * 0.38, lean, [0.17, 0.11, 0.08], alpha, 0.26, 1)
  }
}
