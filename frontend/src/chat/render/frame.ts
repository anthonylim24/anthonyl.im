/** The frame's uniforms (`Uniforms` in `frame.wgsl`): where each lives, and how the stage's state becomes them. */
import * as THREE from 'three'
import { BASE, type LatticeBody } from '../body/lattice'
import type { PlaceUniforms } from '../scene/env'
import type { Light } from './light'
import type { LimUniforms } from './look'

/** Fields in the shader's order, in vec4s. */
export const FIELDS = {
  res: 1, jitter: 1, camP: 1, camR: 1, camU: 1, camF: 1, oldP: 1, oldR: 1, oldU: 1, oldF: 1,
  cen: 1, oldCen: 1, back0: 1, back1: 1, back2: 1, was0: 1, was1: 1, was2: 1, home: 1, fieldLo: 1, fieldSize: 1,
  eyes: 1, gaze: 1, mouth: 1, cheek: 1, brows: 1, skin: 1, tint: 1, belly: 1, air: 5, misc: 1,
  sunDir: 1, sunCol: 1, skyTop: 1, skyMid: 1, skyLow: 1, fog: 1, box: 1, rim: 1, look: 1, glow: 1,
  place: 1, ground: 1, dots: 1, horizon: 1, orb: 1, zenith: 1, haze: 1, rug: 1, lines: 1, walls: 1, sunView: 4,
} as const
type Field = keyof typeof FIELDS
export const AT = {} as Record<Field, number>
let floats = 0
for (const k of Object.keys(FIELDS) as Field[]) {
  AT[k] = floats
  floats += FIELDS[k] * 4
}
export const FLOATS = floats

/** What a painter needs to draw one frame. */
export type Frame = {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  body: LatticeBody
  /** Lim is not on stage (popped into the litter, or not here yet). */
  hidden: boolean
  u: LimUniforms
  pu: PlaceUniforms
  light: Light
  /** A slick floor: ice, or a wet one. */
  gloss: number
}

const m = new THREE.Matrix4()
const v = new THREE.Vector3()
const x = new THREE.Vector3()
const y = new THREE.Vector3()
const sat = (k: number) => Math.min(1, Math.max(0, k))
/** World to the sun's shadow map (uv and depth): a square of the stage seen from the sun. */
const SHADOW = { half: 4.6, near: 14, deep: 28 }

export class FrameData {
  readonly data = new Float32Array(FLOATS)
  private readonly old = new Float32Array(16)
  private readonly wasTurn = new Float32Array(9)
  private readonly wasAt = new Float32Array(3)
  private fresh = true

  /** The next frame starts over: no history to reproject. */
  reset() {
    this.fresh = true
  }

  private put(k: Field, a: number, b: number, c: number, d = 0) {
    const i = AT[k]
    const f = this.data
    f[i] = a
    f[i + 1] = b
    f[i + 2] = c
    f[i + 3] = d
  }

  write(f: Frame, size: { w: number; h: number; outW: number; outH: number }, jitter: readonly [number, number], n: number, steps: number, things: number) {
    const { data, old, put } = this
    const p = put.bind(this)
    const { camera, body, u, pu, light } = f
    p('res', size.w, size.h, size.outW, size.outH)
    p('jitter', jitter[0], jitter[1], u.time.value, n)

    camera.updateMatrixWorld()
    const e = camera.matrixWorld.elements
    const cam = AT.camP
    p('camP', e[12], e[13], e[14])
    p('camR', e[0], e[1], e[2])
    p('camU', e[4], e[5], e[6])
    p('camF', -e[8], -e[9], -e[10], Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    if (this.fresh) old.set(data.subarray(cam, cam + 16))
    data.set(old, AT.oldP)
    old.set(data.subarray(cam, cam + 16))

    const { center: c, back: b, m: turn, squash, scale, rest0, fieldLo, fieldSize, x: nodes } = body
    if (this.fresh) this.wasAt.set(c)
    p('cen', c[0], c[1], c[2], f.hidden ? 1 : 0)
    p('oldCen', this.wasAt[0], this.wasAt[1], this.wasAt[2], body.lipschitz)
    const det = b[0] * (b[4] * b[8] - b[5] * b[7]) - b[1] * (b[3] * b[8] - b[5] * b[6]) + b[2] * (b[3] * b[7] - b[4] * b[6])
    p('back0', b[0], b[1], b[2], Math.cbrt(Math.abs(det)))
    p('back1', b[3], b[4], b[5])
    p('back2', b[6], b[7], b[8])
    const now = this.wasTurn
    if (this.fresh) for (let k = 0; k < 9; k++) now[k] = turn[k] * squash[(k / 3) | 0] * scale
    p('was0', now[0], now[1], now[2])
    p('was1', now[3], now[4], now[5])
    p('was2', now[6], now[7], now[8])
    for (let k = 0; k < 9; k++) now[k] = turn[k] * squash[(k / 3) | 0] * scale
    this.wasAt.set(c)
    let far = 0
    for (let i = 0; i < nodes.length; i += 3) far = Math.max(far, (nodes[i] - c[0]) ** 2 + (nodes[i + 1] - c[1]) ** 2 + (nodes[i + 2] - c[2]) ** 2)
    p('home', rest0[0], rest0[1] - BASE, rest0[2], Math.sqrt(far) + 0.16 * scale)
    p('fieldLo', fieldLo[0], fieldLo[1], fieldLo[2])
    p('fieldSize', fieldSize[0], fieldSize[1], fieldSize[2])

    const [open, smile] = [u.open.value, u.smile.value]
    p('eyes', open.x, open.y, sat(smile.x), sat(smile.y))
    p('gaze', u.look.value.x, u.look.value.y, u.pupil.value, sat(u.dizzy.value))
    p('mouth', u.mouthW.value * 0.56, u.mouthCurve.value * 0.62, u.mouthOpen.value * 0.62, u.mouthO.value)
    p('cheek', u.blush.value, u.mouthX.value * 0.5, sat(u.heart.value), u.tilt.value)
    p('brows', u.browL.value.x, u.browL.value.y, -u.browR.value.x, u.browR.value.y)
    p('skin', u.brow.value, u.puff.value, 0, u.sad.value)
    p('tint', u.tint.value.r, u.tint.value.g, u.tint.value.b, u.tintAmt.value)
    p('belly', u.tintLevel.value, u.disco.value, u.rugGrow.value, things)
    for (let i = 0; i < 5; i++) {
      const a = u.air[i].value
      data.set([a.x, a.y - BASE, a.z, a.w > 0 ? 1 / a.w : 0], AT.air + i * 4)
    }
    p('misc', u.night.value, u.hat.value, u.arms.value, steps)

    p('sunDir', light.sun[0], light.sun[1], light.sun[2])
    p('sunCol', light.sunCol[0], light.sunCol[1], light.sunCol[2])
    p('skyTop', light.skyTop[0], light.skyTop[1], light.skyTop[2], light.practicals)
    p('skyMid', light.skyMid[0], light.skyMid[1], light.skyMid[2])
    p('skyLow', light.skyLow[0], light.skyLow[1], light.skyLow[2])
    for (const k of ['fog', 'box', 'rim', 'glow'] as const) p(k, light[k][0], light[k][1], light[k][2], light[k][3])
    p('look', light.exposure, light.bloom, light.dof, light.vignette)

    const color = (k: Field, c: THREE.Color, w: number) => p(k, c.r, c.g, c.b, w)
    const [dots, stripes, checks, waves] = pu.pattern
    const [, hills, dunes, sea, mountains, city, trees, wall] = pu.horizon
    p('place', pu.amount.value, f.gloss, pu.stars.value, pu.deep.value)
    color('ground', pu.floor.value, dots.value)
    color('dots', pu.dots.value, stripes.value)
    color('horizon', pu.horizonColor.value, checks.value)
    color('orb', pu.orbColor.value, waves.value)
    color('zenith', pu.skyTop.value, pu.sun.value)
    color('haze', pu.skyBottom.value, pu.moon.value)
    color('rug', pu.rug.value, 0)
    p('lines', hills.value, dunes.value, sea.value, mountains.value)
    p('walls', city.value, trees.value, wall.value, pu.planet.value)

    v.set(light.sun[0], light.sun[1], light.sun[2])
    x.set(0, 1, 0).cross(v).normalize()
    y.crossVectors(v, x)
    const k = 0.5 / SHADOW.half
    // The stage's middle, a little above the floor.
    const [ox, oy, oz] = [0, 0.8, -0.4]
    m.set(
      x.x * k, x.y * k, x.z * k, 0.5 - (x.x * ox + x.y * oy + x.z * oz) * k,
      -y.x * k, -y.y * k, -y.z * k, 0.5 + (y.x * ox + y.y * oy + y.z * oz) * k,
      -v.x / SHADOW.deep, -v.y / SHADOW.deep, -v.z / SHADOW.deep, SHADOW.near / SHADOW.deep + (v.x * ox + v.y * oy + v.z * oz) / SHADOW.deep,
      0, 0, 0, 1,
    )
    data.set(m.elements, AT.sunView)
    this.fresh = false
    return data
  }
}
