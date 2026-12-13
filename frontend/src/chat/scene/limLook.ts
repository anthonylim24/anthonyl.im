/**
 * How Lim looks: palette, expressions, and the TSL materials. The body is a
 * gelatin shader (soft toon ramp, light bleeding through the thin edges, a
 * studio-window highlight that shimmers with the wobble) with the mouth,
 * blush and brows painted in rest space. The eyes are painted spheres with
 * real lids, so a blink is a lid closing and a smile is a cheek pushing up.
 */
import { BUBBLES } from './gel'
import * as THREE from 'three/webgpu'
import {
  abs,
  atan,
  attribute,
  BRDF_GGX,
  BRDF_Lambert,
  cameraWorldMatrix,
  exp,
  log,
  positionView,
  refract,
  sqrt,
  clearcoatNormalView,
  clearcoatRoughness,
  cross,
  diffuseContribution,
  F_Schlick,
  dFdx,
  dFdy,
  normalWorld,
  roughness,
  specularColor,
  specularColorBlended,
  specularF90,
  cameraNear,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  color,
  cos,
  dot,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  length,
  max,
  min,
  mix,
  modelViewProjection,
  normalLocal,
  normalView,
  normalViewGeometry,
  normalize,
  output,
  positionGeometry,
  positionLocal,
  positionPrevious,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  sign,
  saturate,
  saturation,
  screenCoordinate,
  screenSize,
  screenUV,
  sin,
  smoothstep,
  texture,
  toneMapping,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexStage,
} from 'three/tsl'
import type { Node } from 'three/webgpu'
import type { Vec3 } from '../../three/jelly'
import type { Paint } from '../world/spec'
import { createProxies, GEL_IOR, MARGIN, shadeFloor, surfaceLight, type Proxies } from './proxies'

export type F = Node<'float'>
export type V2 = Node<'vec2'>
export type V3 = Node<'vec3'>

export const PAL = {
  top: '#FF8B6E',
  bottom: '#FF6F7D',
  belly: '#FFC9B2',
  shade: '#D9476C',
  light: '#FFC7AE',
  glow: '#FFB07A',
  rim: '#FFE6F2',
  nightRim: '#B7A4FF',
  ink: '#4A2F5C',
  nightInk: '#140E28',
  mouth: '#3A1838',
  tongue: '#FF8FA8',
  blush: '#FF4F86',
  brow: '#3A2350',
  pupil: '#2B2140',
  iris: '#6B3F86',
  irisLight: '#F79A6B',
  eyeShade: '#DCD4EE',
  shadow: '#5B2D55',
  heart: '#FF4F86',
}
export const CONFETTI = ['#FF7E6B', '#9EE6C8', '#C7B6FF', '#FFD978', '#9FD3FF', '#FF9FC5']

/* ── Expressions ─────────────────────────────────────────────────── */

export type Face = {
  /** Mouth half-width, curvature (+ smile), opening, and roundness (0 lens → 1 "o"). */
  w: number
  curve: number
  open: number
  o: number
  blush: number
  /** Lids: how far the top and bottom lids are open (0 shut → 1 wide). */
  lidTop: number
  lidBot: number
  /** Where the lids meet, and the seam's bend (+ is a happy arch). */
  seam: number
  smile: number
  /** Outer corners of the top lid: + droops (sad), − frowns (focused). */
  tilt: number
  brow: number
  browL: [number, number]
  browR: [number, number]
  sad: number
  droop: number
  pupil: number
  heart: number
  dizzy: number
}
const face = (f: Partial<Face>): Face => ({
  w: 0.16, curve: 2.4, open: 0, o: 0, blush: 0.5, lidTop: 0.92, lidBot: 1, seam: -0.3, smile: -0.35, tilt: 0,
  brow: 0, browL: [0, 0], browR: [0, 0], sad: 0, droop: 0, pupil: 1, heart: 0, dizzy: 0, ...f,
})
const HAPPY_EYES = { lidTop: 0, lidBot: 0, seam: 0.05, smile: 1 }
export const FACES = {
  idle: face({}),
  typing: face({ w: 0.11, curve: 1.6, open: 0.03, blush: 0.55, lidTop: 1, tilt: -0.06, brow: 0.9, browL: [-0.14, 0.03], browR: [0.14, 0.03], pupil: 1.08 }),
  thinking: face({ w: 0.1, curve: 0, open: 0.1, o: 0.6, blush: 0.4, lidTop: 0.78, brow: 1, browL: [-0.22, 0.07], browR: [0.1, -0.01] }),
  talking: face({ w: 0.15, curve: 1.8, open: 0.02, blush: 0.6 }),
  happy: face({ w: 0.19, curve: 2.6, open: 0.1, blush: 0.95, ...HAPPY_EYES }),
  sad: face({ w: 0.12, curve: -2.4, blush: 0.2, lidTop: 0.7, tilt: 0.3, brow: 1, browL: [0.4, 0.01], browR: [-0.4, 0.01], sad: 1, droop: 0.09, pupil: 0.9 }),
  grabbed: face({ w: 0.075, curve: 0, open: 0.12, o: 1, blush: 0.6, lidTop: 1.05, brow: 1, browL: [-0.16, 0.09], browR: [0.16, 0.09], pupil: 0.72 }),
  whee: face({ w: 0.17, curve: 2.2, open: 0.17, blush: 0.8, lidTop: 1.05, brow: 1, browL: [-0.1, 0.1], browR: [0.1, 0.1], pupil: 0.85 }),
  poked: face({ w: 0.18, curve: 2.4, open: 0.09, blush: 1, ...HAPPY_EYES }),
  worried: face({ w: 0.09, curve: -1.2, open: 0.02, blush: 0.75, lidTop: 1.05, brow: 1, browL: [0.34, 0.06], browR: [-0.34, 0.06], pupil: 0.7 }),
  sleepy: face({ w: 0.1, curve: 1, blush: 0.45, lidTop: 0.42, lidBot: 0.9 }),
  yawn: face({ w: 0.1, curve: 0, open: 0.2, o: 1, blush: 0.5, lidTop: 0.04, lidBot: 0.2, seam: -0.1, brow: 1, browL: [0.12, 0.08], browR: [-0.12, 0.08] }),
  asleep: face({ w: 0.07, curve: 1.4, open: 0.015, blush: 0.6, lidTop: 0, lidBot: 0, seam: -0.25, smile: -0.8 }),
  aah: face({ w: 0.27, curve: 0.6, open: 0.36, o: 1, blush: 0.7, lidTop: 1.05, brow: 1, browL: [-0.12, 0.1], browR: [0.12, 0.1], pupil: 1.15 }),
  flying: face({ w: 0.17, curve: 2.4, open: 0.14, blush: 0.85, lidTop: 1.05, pupil: 0.9 }),
  munch: face({ w: 0.13, curve: 2.2, open: 0, blush: 0.9, lidTop: 0.95, lidBot: 1, brow: 1, browL: [-0.1, 0.06], browR: [0.1, 0.06] }),
  chew: face({ w: 0.13, curve: 2.2, open: 0, blush: 0.95, ...HAPPY_EYES }),
  hit: face({ w: 0.11, curve: -1.6, open: 0.02, blush: 0.6, lidTop: 0, lidBot: 0, seam: -0.1, smile: -1, brow: 1, browL: [-0.45, -0.02], browR: [0.45, -0.02] }),
  dizzy: face({ w: 0.15, curve: 0, open: 0.03, blush: 0.7, lidTop: 1, dizzy: 1, brow: 1, browL: [0.2, 0.08], browR: [0.2, 0.02] }),
  love: face({ w: 0.17, curve: 2.6, open: 0.12, blush: 1, lidTop: 1.05, heart: 1 }),
  shock: face({ w: 0.06, curve: 0, open: 0.1, o: 1, blush: 0.3, lidTop: 1.1, brow: 1, browL: [0.1, 0.12], browR: [-0.1, 0.12], pupil: 0.55 }),
  squint: face({ w: 0.13, curve: -0.8, blush: 0.5, lidTop: 0.22, lidBot: 0.3, seam: 0, brow: 1, browL: [-0.3, -0.02], browR: [0.3, -0.02] }),
  ooh: face({ w: 0.06, curve: 0, open: 0.08, o: 1, blush: 0.6, lidTop: 1.08, brow: 1, browL: [-0.1, 0.1], browR: [0.1, 0.1], pupil: 1.2 }),
  smug: face({ w: 0.17, curve: 2.7, blush: 0.85, lidTop: 0.62, brow: 1, browL: [0.04, -0.01], browR: [-0.2, 0.09] }),
} satisfies Record<string, Face>
export type FaceName = keyof typeof FACES

/* ── Shared uniforms ─────────────────────────────────────────────── */

/**
 * `lit` picks the look for the scene's whole life: the toon gel, or physically lit sorbet plastic
 * under the studio's environment and lights (see `lighting.ts`). Every material factory reads it.
 */
export function createLimUniforms(night: boolean, lit = false) {
  return {
    lit,
    night: uniform(night ? 1 : 0),
    time: uniform(0),
    meals: Array.from({ length: 3 }, () => uniform(new THREE.Vector4())),
    air: BUBBLES.map(() => uniform(new THREE.Vector4())),
    sad: uniform(0),
    /** How far Lim's squash is from settled (0 at rest, 1 a landing's): its base is rippled while this is up (`aboveBase`). */
    give: uniform(0),
    mouthW: uniform(0.16),
    mouthCurve: uniform(2.4),
    mouthOpen: uniform(0),
    mouthO: uniform(0),
    /** Sideways shift of the mouth (chewing, pursing while thinking). */
    mouthX: uniform(0),
    blush: uniform(0.5),
    brow: uniform(0),
    browL: uniform(new THREE.Vector2()),
    browR: uniform(new THREE.Vector2()),
    /** A bean Lim just ate shows through for a while. */
    tint: uniform(new THREE.Color('#9EE6C8')),
    tintAmt: uniform(0),
    /** How far the studio's rug has spread, 0 to 1: it grows in under Lim once Lim is on stage. */
    rugGrow: uniform(1),
    /** How far from the belly the tint has spread, in rest units. */
    tintLevel: uniform(3),
    disco: uniform(0),
    rot: uniform(new THREE.Matrix3()),
    /** The lit look's outline, in device pixels. */
    lineWidth: uniform(2),
    /** The stage's bodies as the lit look's analytic light sees them (`proxies.ts`). */
    proxies: lit ? createProxies(FLOOR_Y) : null,
  }
}
export type LimUniforms = ReturnType<typeof createLimUniforms>

/* ── Shading ─────────────────────────────────────────────────────── */

// View-space key light, upper left and in front: camera-relative so the bands
// and the window highlight stay put however the stage is framed.
const L = new THREE.Vector3(-0.45, 0.72, 0.53).normalize()
// The window highlight sits further up and round the crown than the key
// itself, clear of the brows and eyes.
const H = new THREE.Vector3(-0.52, 1.45, 0.3).normalize()
const LR = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), H).normalize()
const LU = new THREE.Vector3().crossVectors(H, LR).normalize()
export const LIGHT = vec3(L.x, L.y, L.z)

/** A colour constant, typed as the vec3 it behaves as. */
export const col = (hex: string) => color(hex) as unknown as V3

export const aaStep = (d: F, aa = 0.006) => float(1).sub(smoothstep(-aa, aa, d))

/**
 * Soft-body normals carry every ripple of the particle sim; blending in the
 * rest normal (turned by the body's rotation) keeps the shading bands smooth
 * while the silhouette still squashes. `spec` keeps more of the ripple so the
 * highlight shimmers when Lim jiggles.
 */
export function smoothNormals(rot: Node<'mat3'>, amount: number): { local: V3; view: V3; spec: V3 } {
  const restN = attribute('restNormal', 'vec3') as unknown as V3
  const turned = rot.mul(restN) as unknown as V3
  const turnedView = normalize(cameraViewMatrix.mul(vec4(turned, 0)).xyz)
  const live = normalize(normalView)
  return {
    local: normalize(mix(normalLocal, turned, amount)),
    view: normalize(mix(live, turnedView, amount)),
    spec: normalize(mix(live, turnedView, Math.min(0.9, amount * 1.4))),
  }
}

export function addRestNormals(geo: THREE.BufferGeometry) {
  geo.setAttribute('restNormal', geo.attributes.normal.clone())
}

type GelOptions = {
  base: V3
  shade: V3
  light: V3
  rim: V3
  rimAmt: F
  /** Light that bleeds through the thin far edge. */
  glow: V3
  /** Size of the window highlight (0 = a plain round glint). */
  window: number
  /** Where the highlight may draw (1 = anywhere). */
  gloss?: F
}

/** Gelatin: soft toon ramp + edge translucency + floor bounce + window glint. */
export function gel(n: V3, spec: V3, o: GelOptions): V3 {
  const v = positionViewDirection
  const ndl = dot(n, LIGHT)
  const wrap = saturate(ndl.add(0.45).div(1.45))
  let c: V3 = mix(o.shade, o.base, smoothstep(0.12, 0.54, wrap))
  c = mix(c, o.light, smoothstep(0.74, 0.94, wrap).mul(0.42))
  const ndv = saturate(dot(n, v))
  const thin = pow(float(1).sub(ndv), 1.5)
  // Light crossing the body lights up the thin rim on the shadow side.
  c = c.add(o.glow.mul(thin.mul(saturate(float(0.35).sub(ndl))).mul(0.6)))
  // The floor bounces a little warmth into the underside.
  c = c.add(o.light.mul(saturate(n.y.negate().sub(0.2)).mul(0.16)))
  c = c.add(o.rim.mul(pow(float(1).sub(ndv), 2.6).mul(o.rimAmt)))

  const r = reflect(v.negate(), spec)
  const hx = dot(r, vec3(LR.x, LR.y, LR.z))
  const hy = dot(r, vec3(LU.x, LU.y, LU.z))
  const facing = smoothstep(0.2, 0.5, dot(r, vec3(H.x, H.y, H.z)))
  if (o.window > 0) {
    const s = o.window * 0.84
    // A softbox with a mullion: the "there's a window in the room" highlight.
    const q = vec2(abs(hx).sub(0.2 * s), abs(hy).sub(0.27 * s))
    const box = length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(0.1 * s)
    const pane = smoothstep(0.012, 0.03, abs(hx.add(0.02))).mul(smoothstep(0.012, 0.03, abs(hy.sub(0.05))))
    const win = float(1).sub(smoothstep(-0.02, 0.03, box)).mul(mix(float(0.55), float(1), pane)).mul(facing)
    c = mix(c, vec3(1, 1, 1), win.mul(0.7).mul(o.gloss ?? 1))
    const dot2 = float(1).sub(smoothstep(0.045 * s, 0.075 * s, length(vec2(hx.sub(0.52 * s), hy.add(0.3 * s)))))
    c = mix(c, vec3(1, 1, 1), dot2.mul(facing).mul(0.6))
  } else {
    const glint = float(1).sub(smoothstep(0.16, 0.24, length(vec2(hx, hy))))
    c = mix(c, vec3(1, 1, 1), glint.mul(facing).mul(0.8))
  }
  return c
}

type LitOptions = {
  rough?: number
  coat?: number
  coatRough?: number | F
  /** Light that bleeds through the thin far edge, which the lit look keeps as a glow. */
  glow?: V3
  normal?: V3
  /** The colour of the line drawn round the silhouette (see `edgeDistance`). */
  line?: V3
  /** How much of that line shows (1 by default): an eye's lid takes it away. */
  lineShare?: F
  /** The first proxy slot that can shade it: Lim's own parts start past slot 0, which is Lim (`surfaceLight`). */
  from?: number
  /** How much larger than the studio's own window this surface mirrors it (`softbox`): 1 unless the body is bigger than Lim. */
  softbox?: F
  /** Light of its own (a lamp at night), added after the view transform so the view transform cannot grey it. */
  lamp?: V3
}

/**
 * The entire pit shares one moulded-plastic shader. Three multiplies the
 * instance's linear pigment and crowd occlusion into output.rgb. A pair of
 * broad studio reflections stays visible even on a ten-pixel ball.
 */
export function pitMaterial(u: LimUniforms) {
  const mat = new THREE.MeshBasicNodeMaterial()
  const n = normalize(normalViewGeometry)
  const view = positionViewDirection
  const key = u.proxies ? normalize(cameraViewMatrix.mul(vec4(u.proxies.key, 0)).xyz) : LIGHT
  const light = saturate(dot(n, key).mul(0.76).add(0.24))
  const up = saturate(n.y.mul(0.5).add(0.5))
  // Coloured plastic under a colourless dielectric coat (IOR 1.5).
  // A broad GGX lobe survives subpixel motion. The reflected studio strip
  // gives even the smallest spheres a readable cartoon catchlight.
  const edge = float(1).sub(saturate(dot(n, view)))
  const fresnel = pow(edge, 5).mul(0.96).add(0.04)
  const spec = ggx({ lightDirection: key, normalView: n, roughness: float(0.37), f0: vec3(0.04), f90: float(1) })
  const reflection = reflect(view.negate(), n)
  const strip = pow(saturate(dot(reflection, normalize(vec3(0.88, 0.44, -0.18)))), 13)
  // The lip picks up sky, the underside catches a little pink floor light.
  const sky = mix(col('#FFF4DE'), col('#AFC9FF'), u.night)
  const room = mix(col('#FFAFA0'), sky, up)
  const fill = room.mul(up.mul(0.29).add(0.22))
  const keyTint = u.proxies ? u.proxies.keyColor.mul(0.54) : sky
  const pigment = saturation(output.rgb, 1.16).max(0)
  const diffuse = pigment.mul(fill.add(keyTint.mul(light))).mul(fresnel.oneMinus())
  const softbox = spec.mul(keyTint).mul(saturate(dot(n, key))).mul(8)
  const coat = softbox.add(sky.mul(strip.mul(0.92).add(fresnel.mul(up).mul(1.25))))
  const radiance = diffuse.add(coat).mul(mix(float(1), float(0.68), u.night))
  mat.outputNode = toneMapping(THREE.NeutralToneMapping, float(EXPOSURE), vec4(radiance, 1))
  return mat
}

/** The Blender studio's view transform (Khronos PBR Neutral, +0.4 EV), applied per lit material so the unlit sky, floor and ink keep their exact colours. */
const EXPOSURE = 2 ** 0.4

/**
 * The key's softbox, as half-width and half-height at unit distance (the other lights are small ones),
 * and how far above the key's own direction it hangs: its mirror sits up toward a body's crown, clear
 * of a face's brows and eyes. At 0.36 × 0.26 its mirror on Lim's crown was a dim smudge, not a reflection.
 */
const KEY_WINDOW = { w: 0.2, h: 0.13, lift: 0.4 }
const WINDOW = 0.07
const CLEARCOAT_F0 = vec3(0.04)
const CLEARCOAT_F90 = float(1)

/**
 * The key's softbox as a mirror off `n` (view space) sees it: a rounded window, brightest in its middle
 * and falling off toward its rim, its edge as soft as the lobe that mirrors it. Returns the window's
 * radiance per unit of the light's irradiance: a window of solid angle Ω gives 1 / Ω, and the studio's
 * softbox burns four times brighter than its light on the floor would say, as a cartoon's highlight does.
 *
 * `spread` is how much larger than the studio's own window this body mirrors (1 for most): the window's
 * angular size is the same whatever a body's size, so on a big one the same mirror covered more pixels at
 * the same edge gradient and read as a chip of white pasted on. A body mirrors a window as big as itself.
 */
function softbox(l: V3, n: V3, rough: F, spread: F): F {
  const r = reflect(positionViewDirection.negate(), n)
  const x = normalize(cross(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz, l))
  const y = cross(l, x)
  const toward = dot(r, l)
  const off = r.div(max(toward, 0.05)).sub(l)
  const p = vec2(dot(off, x), dot(off, y).sub(KEY_WINDOW.lift))
  const size = vec2(KEY_WINDOW.w, KEY_WINDOW.h).mul(spread) as V2
  const corner = size.y.mul(0.6)
  const q = abs(p).sub(size.sub(corner))
  const d = length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(corner)
  // A mirror of a window is as soft as the lobe mirroring it, which the surface's roughness sets, plus a
  // little of the window's own size: a diffused softbox has no hard rim either. A quarter of the coat's
  // 0.03 roughness softened it over a hundredth of its height, and at 2× its edge read as cut out.
  const soft = rough.mul(1.2).add(size.y.mul(0.2))
  const window = float(1).sub(smoothstep(soft.negate(), soft, d)).mul(smoothstep(0.05, 0.3, toward))
  // Brightest in the middle of the pane and down to about a third at its rim, as the light through a
  // diffuser falls off: filled flat, the window read as a decal rather than as a reflection.
  const across = p.div(size)
  const middle = exp(dot(across, across).mul(-1.1))
  return window.mul(middle).mul(4 / (4 * KEY_WINDOW.w * KEY_WINDOW.h))
}

// The BSDF helpers, typed as this file calls them.
const ggx = BRDF_GGX as unknown as (o: { lightDirection: V3; f0: V3; f90: F; roughness: F; normalView?: V3 }) => V3
const lambert = BRDF_Lambert as unknown as (o: { diffuseColor: V3 }) => V3
const schlick = F_Schlick as unknown as (o: { f0: V3; f90: F; dotVH: F }) => V3
const coatNormal = clearcoatNormalView as unknown as V3
const coatRough = clearcoatRoughness as unknown as F
const rough = roughness as unknown as F

/**
 * The physical model under the studio's lights as the renders draw them. The clear coat mirrors the
 * key's softbox (`softbox`) and no other light: a mirror of a small window is a hard white chip. The
 * base layer's highlights stay GGX, widened by each window's size so a large one reads as a sheen.
 */
class Softboxes extends THREE.PhysicalLightingModel {
  /** How much larger than the studio's own window this body mirrors it (`softbox`). */
  spread: F = float(1)
  direct(input: Parameters<THREE.PhysicalLightingModel['direct']>[0]) {
    const l = input.lightDirection as V3
    const light = input.lightColor as V3
    const out = input.reflectedLight as unknown as { directDiffuse: V3; directSpecular: V3 }
    const isKey = (input as { lightNode?: { light?: THREE.Light } }).lightNode?.light?.userData.softbox === true
    const n = normalView
    const v = positionViewDirection
    if (this.clearcoat && isKey) {
      const coat = schlick({ f0: CLEARCOAT_F0, f90: CLEARCOAT_F90, dotVH: saturate(dot(coatNormal, v)) })
      ;(this.clearcoatSpecularDirect as unknown as V3).addAssign(coat.mul(light).mul(softbox(l, coatNormal, coatRough, this.spread)))
    }
    const f0 = specularColor as unknown as V3
    const f90 = specularF90 as unknown as F
    const fresnel = schlick({ f0, f90, dotVH: saturate(dot(v, normalize(l.add(v)))) })
    const irradiance = saturate(dot(n, l)).mul(light)
    out.directDiffuse.addAssign(irradiance.mul(lambert({ diffuseColor: diffuseContribution as unknown as V3 })).mul(fresnel.oneMinus()))
    // A source of half-width w widens the lobe as if alpha grew by about w / 4 (Karis's sphere-light trick, without its renormalisation: the wider lobe keeps the light's energy).
    const wide = sqrt(rough.mul(rough).add((isKey ? KEY_WINDOW.w : WINDOW) * 0.25))
    const brdf = ggx({ lightDirection: l, f0: specularColorBlended as unknown as V3, f90, roughness: wide })
    out.directSpecular.addAssign(irradiance.mul(brdf).mul(this.multiScatteringCompensation as unknown as V3))
  }
}

/** The lit look's material: physical, under the studio's softboxes. */
class StudioMaterial extends THREE.MeshPhysicalNodeMaterial {
  /** How much larger than the studio's own window this surface mirrors it (`softbox`): a big jelly mirrors a big window. */
  softboxSpread: F = float(1)
  static get type() {
    return 'StudioMaterial'
  }
  setupLightingModel() {
    const model = new Softboxes(this.useClearcoat, this.useSheen, this.useIridescence, this.useAnisotropy, this.useTransmission, this.useDispersion)
    model.spread = this.softboxSpread
    return model
  }
}

/** What the stage's other bodies do to a lit surface: the sky they hide (as occlusion) and the colour they bounce onto it. */
function nearBodies(u: LimUniforms, m: THREE.MeshPhysicalNodeMaterial, albedo: V3, emissive: V3 | null, from = 0) {
  if (!u.proxies) return emissive
  // Their light changes slowly across a surface, so it is worked out at the vertices and blended between them.
  const near = vertexStage(surfaceLight(u.proxies, positionWorld, normalWorld, from)) as unknown as Node<'vec4'>
  m.aoNode = float(1).sub(near.a.mul(0.55))
  const bounce = albedo.mul(near.rgb)
  return emissive ? emissive.add(bounce) : bounce
}

/**
 * Sorbet plastic, as the Blender renders draw it: a soft dielectric under a clear coat, lit by the
 * studio. `albedo` is the colour the toon look would shade; the glow stands in for subsurface light.
 */
export function plastic(u: LimUniforms, albedo: V3, o: LitOptions = {}): THREE.MeshPhysicalNodeMaterial {
  const m = new StudioMaterial()
  // A touch richer than the toon colour: the neutral view transform softens saturated hues as they brighten.
  m.colorNode = saturation(albedo, 1.14)
  m.roughness = o.rough ?? 0.32
  m.clearcoat = o.coat ?? 1
  if (o.softbox) m.softboxSpread = o.softbox
  if (typeof o.coatRough === 'number' || o.coatRough === undefined) m.clearcoatRoughness = (o.coatRough as number | undefined) ?? 0.06
  else m.clearcoatRoughnessNode = o.coatRough
  if (o.normal) m.normalNode = o.normal
  let glow: V3 | null = null
  if (o.glow) {
    const n = o.normal ?? normalize(normalView)
    const thin = pow(float(1).sub(saturate(dot(n, positionViewDirection))), 1.5)
    glow = o.glow.mul(thin.mul(saturate(float(0.35).sub(dot(n, LIGHT)))).mul(0.35))
  }
  const emissive = nearBodies(u, m, albedo, glow, o.from)
  if (emissive) m.emissiveNode = emissive
  const toned = toneMapping(THREE.NeutralToneMapping, float(EXPOSURE), output) as unknown as Node<'vec4'>
  const n = o.normal ?? normalize(normalView)
  // A drawn surface (a toy) sits on the floor with a soft crease in place of a line at its contact.
  const creased = vec4(toned.rgb.mul(mix(float(0.78), float(1), contact())).add(o.lamp ?? vec3(0)), toned.a)
  if (o.line) {
    // A line round a curve no wider than itself aliased (the rocket's fins and nose under WebGL2, which has
    // no temporal resolve to smooth it): it fades out as the curve's radius falls from 2.5 lines to 0.8.
    const edge = edgeOf()
    const fade = smoothstep(u.lineWidth.mul(0.8), u.lineWidth.mul(2.5), edge.radius)
    m.outputNode = inked(creased, o.line, lineCover(u, edge.distance, n).mul(fade).mul(o.lineShare ?? 1))
  } else m.outputNode = toned
  return m
}

/**
 * How far this pixel is from the silhouette, in device pixels, judged from how fast the view angle
 * turns across the screen. The lit look draws its outline from it, inside the surface rather than as
 * a hull behind it: anti-aliased, as even as the pixels, and with no far side to fight the body. It
 * reads the mesh's own normal, the one its silhouette follows, never a smoothed one (whose view angle
 * stops short of zero at the edge, thinning the line to nothing).
 */
function edgeDistance(): F {
  return edgeOf().distance
}

/**
 * `edgeDistance`, and the radius of the curve the silhouette turns round there, in device pixels: near a
 * rounded edge the view angle's cosine is about `sqrt(2d / R)` and its slope `1 / (R × cos)`, so `R` is
 * one over their product. Where `R` is no wider than a line (a fin's thin rim, a cone's tip, a small
 * toy far off) the guess flips from pixel to pixel and a line drawn by it came out ragged.
 */
function edgeOf(): { distance: F; radius: F } {
  const facing = abs(dot(normalize(normalViewGeometry), positionViewDirection))
  const slope = max(length(vec2(dFdx(facing), dFdy(facing))), 1e-4)
  // Near a rounded silhouette the view angle falls off as the square root of the distance, so the
  // straight-line guess lands twice as far out as the edge really is.
  return { distance: facing.div(slope).mul(0.5), radius: float(1).div(max(facing.mul(slope), 1e-4)) }
}

/**
 * How much of the line covers a pixel `distance` from the edge with normal `n` (view space): the line
 * is heavier where the key does not reach and lighter where it does, as a brush follows the form, and
 * it lifts where the surface meets the floor, since a contact is not a silhouette (`contact` darkens
 * it). The lifting also keeps a resting jelly's base, pressed into ripples by the floor, from drawing
 * its ripples as teeth.
 */
function lineCover(u: LimUniforms, distance: F, n: V3, rise: [F | number, F | number] = [0.08, 0.42]): F {
  const key = u.proxies ? normalize(cameraViewMatrix.mul(vec4(u.proxies.key, 0)).xyz) : LIGHT
  const width = u.lineWidth.mul(mix(float(1.45), float(0.6), saturate(dot(n, key).mul(0.5).add(0.5))))
  return saturate(width.add(0.5).sub(distance)).mul(smoothstep(rise[0], rise[1], positionWorld.y.sub(FLOOR_Y)))
}

/** How far a surface sits clear of the floor: 0 at a contact, 1 a fifth of a unit up (a contact's crease, in place of its line). */
const contact = () => smoothstep(0.03, 0.32, positionWorld.y.sub(FLOOR_Y))

/** `color` under a line of `tone` with coverage `line`. */
const inked = (color: Node<'vec4'>, tone: V3, line: F) => vec4(mix(color.rgb, tone, line), max(color.a, line))

/**
 * The colours a shared toy material carries (in `userData`): its own, the shade the toon look falls
 * to, and a painted pattern's. An outline material carries its width instead.
 */
export type Drawn = {
  base: THREE.Color
  shade: THREE.Color
  ink: THREE.Color
  inkShade: THREE.Color
  width: number
  /** 1 for a glowing toy's body: it lights up at night (`toyFill`). */
  lamp: number
  /** 1 for a gummy toy's body: its colour deepens through its thickness (`toyFill`). */
  gummy: number
}

/**
 * A value read per draw from the material being drawn. three.js keys a shader build by its node
 * instances, not their values, so materials that share these nodes and differ only in `userData`
 * share one build: a new toy reuses shaders the stage built while it loaded.
 */
function drawn(key: 'base' | 'shade' | 'ink' | 'inkShade'): V3 {
  const node = uniform(new THREE.Color()).onObjectUpdate(({ material }) => (material?.userData as Partial<Drawn> | undefined)?.[key])
  return node as unknown as V3
}
export function drawnWidth(): F {
  return uniform(0).onObjectUpdate(({ material }) => (material?.userData as Partial<Drawn> | undefined)?.width) as unknown as F
}
function drawnLamp(): F {
  return uniform(0).onObjectUpdate(({ material }) => (material?.userData as Partial<Drawn> | undefined)?.lamp ?? 0) as unknown as F
}
function drawnGummy(): F {
  return uniform(0).onObjectUpdate(({ material }) => (material?.userData as Partial<Drawn> | undefined)?.gummy ?? 0) as unknown as F
}
/** 1 while the drawn object is in hand (`userData.onTop`), for `nearDepth`. */
export function drawnOnTop(): F {
  return uniform(0).onObjectUpdate(({ object }) => (object?.userData.onTop as number | undefined) ?? 0) as unknown as F
}

/**
 * Clear glass for the lit look (a snow globe's dome, a crystal, an ice cube): tinted, thin face-on and
 * denser at the rim, under the studio's reflections. It is blended, not transmissive, because the
 * floor and sky are transparent (they fade into the page) and transmission sees only opaque surfaces.
 * Writing no depth keeps it out of the screen-space passes, which would grain it with occlusion.
 */
export function glassFill(u: LimUniforms, onTop: F): THREE.MeshPhysicalNodeMaterial {
  const m = new StudioMaterial({ transparent: true, depthWrite: false, roughness: 0.05, ior: 1.45 })
  m.colorNode = drawn('base').mul(mix(float(1), float(0.86), u.night))
  const rim = pow(float(1).sub(saturate(dot(normalize(normalView), positionViewDirection))), 2)
  m.opacityNode = mix(float(0.12), float(0.8), rim)
  m.outputNode = toneMapping(THREE.NeutralToneMapping, float(EXPOSURE), output)
  m.vertexNode = nearDepth(onTop)
  return m
}

/**
 * The clip position with its depth pulled most of the way to the near plane while `on` is 1, so a
 * toy in hand draws in front of everything yet still hides its own far side. The near plane is
 * found through the projection, so it holds for WebGPU's depth range and WebGL's.
 */
export function nearDepth(on: F) {
  const clip = modelViewProjection as unknown as Node<'vec4'>
  const plane = cameraProjectionMatrix.mul(vec4(0, 0, cameraNear.negate(), 1))
  const near = plane.z.div(plane.w).mul(clip.w)
  return vec4(clip.xy, mix(clip.z, near.add(clip.z.sub(near).mul(0.05)), on), clip.w)
}

export function hullMaterial(ink: V3, width: number | F, normal: V3 = normalLocal) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide })
  m.positionNode = positionLocal.add(normal.mul(width))
  m.colorNode = ink
  return m
}

export const inkOf = (u: LimUniforms): V3 => mix(col(PAL.ink), col(PAL.nightInk), u.night)

/** Lim's skin tones under the current tint, mood and time of day. */
function skin(u: LimUniforms, base: V3, reach: F) {
  const filled = float(1).sub(smoothstep(u.tintLevel.sub(0.8), u.tintLevel, reach))
  const tinted = mix(base, u.tint as unknown as V3, u.tintAmt.mul(filled))
  const b = mix(tinted, col('#D9939B'), u.sad.mul(0.4)).mul(mix(float(1), float(0.84), u.night))
  const shade = mix(mix(col(PAL.shade), (u.tint as unknown as V3).mul(0.62), u.tintAmt), col('#9A3A7C'), u.night)
  return {
    base: b,
    shade,
    light: mix(col(PAL.light), vec3(1, 1, 1), u.tintAmt.mul(0.4)).mul(mix(float(1), float(0.86), u.night)),
    rim: mix(col(PAL.rim), col(PAL.nightRim), u.night),
    rimAmt: mix(float(0.5), float(0.95), u.night),
    glow: mix(mix(col(PAL.glow), u.tint as unknown as V3, u.tintAmt), col('#8E7BFF'), u.night),
  }
}

/**
 * Which of the litter a mini Lim is. The six are one model, one mesh and one draw (`limJelly`), and left at
 * that they read as a model copied six times rather than as six little characters. Each carries its own
 * number instead -- `cast`, about -1 to 1 -- and everything about it follows from that one number: how big
 * it is, how wide its mouth sits and which way it curves, how warm its jelly is, and (its own, since its
 * eyes are its own meshes) how big its eyes are, how far apart they sit and how far its lids come down.
 *
 * The material works the same number out from the slot each mini carries in its vertices, so the scene and
 * the shader agree about which mini is which: `miniCastNode` is `cast` in TSL.
 */
const MINI_CAST = 2.4
const MINI_CAST0 = 0.9
export const miniCastNode = (slot: F) => sin(slot.mul(MINI_CAST).add(MINI_CAST0))
export const miniLook = (i: number) => {
  const cast = Math.sin(i * MINI_CAST + MINI_CAST0)
  return {
    cast,
    /** Times `MINI`: the smallest of the six is about four fifths of the biggest. */
    build: 1 + 0.22 * cast,
    /** Times the eye's own radius, and how far down the lid comes over it. */
    eye: 1 + 0.18 * Math.cos(i * 1.9 + 0.4),
    lid: 1 - 0.24 * (0.5 + 0.5 * Math.sin(i * 3.1 + 1.2)),
    /** Times the gap between Lim's own eyes. */
    apart: 1 + 0.16 * Math.cos(i * 1.7),
  }
}

type FaceAnchors = { restC: Vec3; eyeX: number; eyeY: number }

/** Lim's skin at this point of the body: coral, warmer up top, paler on the belly, with a bean's tint blooming out from the belly. */
function bodySkin(u: LimUniforms, view: V3, a: FaceAnchors, cast: F) {
  const rest = attribute('rest', 'vec3') as unknown as V3
  const rn = normalize(rest.sub(vec3(...a.restC)))
  const front = smoothstep(0.3, 0.55, rn.z).mul(smoothstep(0.3, 0.55, view.z))
  // `cast` is 0 for Lim and each mini's own number for a mini: the same jelly, mixed a shade warmer or
  // cooler, so a litter of six reads as six of them rather than one copied six times.
  let base: V3 = mix(col(PAL.bottom), col(PAL.top), smoothstep(-0.8, 0.9, rest.y)).mul(vec3(1, 1, 1).add(vec3(0.1, -0.015, -0.1).mul(cast)))
  const belly = float(1).sub(smoothstep(0.22, 0.62, length(vec2(rest.x.mul(0.85), rest.y.add(0.42))))).mul(front)
  base = mix(base, col(PAL.belly), belly.mul(0.55))
  // The tint spreads from the belly outward (a bloom, not a waterline).
  return skin(u, base, length(rest.sub(vec3(0, -0.45, 0.55))))
}

/**
 * The bubbles seen from this point of the surface: the view ray is followed into the body in its rest
 * space, so they ride every squash and sit at their true depth as Lim turns. Their bright rim, their
 * slightly lighter middle, and a glint up toward the key light.
 */
function bubbles(u: LimUniforms, rest: V3, centre: Vec3) {
  const o = rest.sub(vec3(...centre))
  // `v × M` is Mᵀv: world into rest space.
  const d = normalize(normalize(cameraPosition.sub(positionWorld)).mul(u.rot as unknown as Node<'mat3'>)).negate() as unknown as V3
  // Find the closest projected disc in radius units. Only shade that
  // pocket, once, even where two cross. W packs the reciprocal radius.
  const nearest = Fn(() => {
    const best = vec4(1, 1, 1, 1).toVar()
    for (const sphere of u.air) {
      const delta = o.sub(sphere.xyz)
      const q = delta.sub(d.mul(min(dot(delta, d), 0))).mul(sphere.w)
      const r2 = dot(q, q)
      best.assign(r2.lessThan(best.w).select(vec4(q, r2), best))
    }
    return best
  })()
  // Turn the ray offset back with the body so the catchlight stays up
  // toward the studio window even in a somersault.
  const off = u.rot.mul(nearest.xyz)
  const dist = sqrt(nearest.w)
  const fill = float(1).sub(smoothstep(0.82, 1, dist))
  const edge = smoothstep(0.45, 0.95, dist).mul(fill)
  const glint = float(1).sub(smoothstep(0.14, 0.32, length(off.xy.sub(vec2(-0.38, 0.4)))))
  const caught = smoothstep(0.05, 0.55, off.y.negate()).mul(fill)
  // The dark band sits where the rim's ramp is halfway up, about 0.7 of the radius.
  return { edge, fill, glint: glint.mul(fill), dark: edge.mul(float(1).sub(edge)).mul(4), caught }
}

/**
 * Lim's body: gel shading, the bubbles inside, then the painted blush, brows and mouth. `alpha` is
 * how much of what is behind the jelly it hides: the middle lets most through, the edges (the long
 * way through) little, the paint none.
 */
export function limBodyColor(
  u: LimUniforms,
  n: { view: V3; spec: V3 },
  a: FaceAnchors,
  window = 1,
  /** 0 for Lim; a mini's own number, about -1 to 1, which gives it its own tint and its own mouth. */
  cast: F = float(0),
): { color: V3; alpha: F; paint: F; eyes: F; blush: F; skin: ReturnType<typeof skin>; bubbles: ReturnType<typeof bubbles> } {
  const rest = attribute('rest', 'vec3') as unknown as V3
  const rn = normalize(rest.sub(vec3(...a.restC)))
  const front = smoothstep(0.3, 0.55, rn.z).mul(smoothstep(0.3, 0.55, n.view.z))
  const p = rest.xy as V2
  const s = bodySkin(u, n.view, a, cast)
  // The highlight keeps off the face: nothing glossy crosses a brow or an eye.
  const gloss = float(1).sub(front.mul(float(1).sub(smoothstep(a.eyeY + 0.43, a.eyeY + 0.5, rest.y))))
  let c = u.lit ? s.base : gel(n.view, n.spec, { ...s, window, gloss })
  // At night the jelly glows a little from inside.
  c = c.add(s.rim.mul(u.night).mul(u.lit ? 0.03 : 0.07))
  const bub = bubbles(u, rest, a.restC)
  c = mix(c, s.light, bub.fill.mul(0.22))
  c = mix(c, s.rim, bub.edge.mul(0.75))
  c = mix(c, vec3(1, 1, 1), bub.glint.mul(0.9))

  // The back of the head isn't blank: a small swirl, like the knot on a balloon.
  const back = smoothstep(0.3, 0.55, rn.z.negate())
  const sw = vec2(p.x, p.y.sub(0.3))
  const swR = length(sw)
  const swirl = aaStep(abs(swR.sub(atan(sw.y, sw.x).add(3.1416).mul(0.044).add(0.09))).sub(0.03), 0.014)
    .mul(float(1).sub(smoothstep(0.38, 0.44, swR)))
  c = mix(c, s.shade, swirl.mul(back).mul(0.9))

  const cheekY = a.eyeY - 0.29
  const cheekX = a.eyeX + 0.24
  // By night the blush glows, and a glow with the day's edge looked stuck on: it fades out over a wider ring.
  // Peach cheeks are two layers of colour under the clear coat. Mirror
  // the brush and its three tiny cream flecks with one signed coordinate.
  const dab = vec2(abs(p.x).sub(cheekX), p.y.sub(cheekY))
  const oval = length(dab.mul(vec2(1, 1.28)))
  const cheek = float(1).sub(smoothstep(mix(float(0.08), float(0.05), u.night), mix(float(0.19), float(0.22), u.night), oval))
  const blush = cheek.mul(u.blush).mul(front)
  const fleck = min(length(dab.sub(vec2(-0.054, 0.013))), min(length(dab.sub(vec2(0.005, -0.021))), length(dab.sub(vec2(0.058, 0.024)))))
  const freckles = float(1).sub(smoothstep(0.009, 0.023, fleck)).mul(front).mul(u.blush.min(0.82))
  // By night the lit blush has no milk over it, and at full share it turned magenta under the blue moon.
  c = mix(c, col(PAL.blush), blush.mul(u.lit ? mix(float(0.55), float(0.3), u.night) : 0.78))

  c = mix(c, col('#FFF0CB'), freckles)

  // Brows: rounded segments, tilt (radians) + raise per side.
  const brow = (x: number, b: typeof u.browL) => {
    const qx = p.x.sub(x)
    const qy = p.y.sub(b.y.add(a.eyeY + 0.31))
    const cs = cos(b.x)
    const sn = sin(b.x)
    const rx = qx.mul(cs).add(qy.mul(sn))
    const ry = qy.mul(cs).sub(qx.mul(sn))
    return aaStep(length(vec2(max(abs(rx).sub(0.085), 0), ry)).sub(0.024))
  }
  const brows = brow(-a.eyeX, u.browL).add(brow(a.eyeX, u.browR)).min(1).mul(u.brow).mul(front)
  c = mix(c, col(PAL.brow), brows)

  // Mouth: the lens between two parabolas, rounding into an "o"; teeth and a
  // tongue show once it opens.
  const mx = p.x.sub(u.mouthX)
  const my = p.y.sub(a.eyeY - 0.33)
  // A mini's mouth keeps Lim's own shape and every expression he wears, pitched its own way: a wider grin
  // one side of the litter, a smaller pout the other.
  const mouthW = u.mouthW.mul(float(1).add(cast.mul(0.22)))
  const q = mx.div(mouthW)
  const ex = max(float(1).sub(q.mul(q)), 0)
  const mid = u.mouthCurve.add(cast.mul(0.5)).mul(mx.mul(mx))
  const top = mid.add(0.022).add(u.mouthOpen.mul(ex).mul(0.28))
  const bot = mid.sub(0.022).sub(u.mouthOpen.mul(ex))
  const lens = max(abs(mx).sub(mouthW), max(my.sub(top), bot.sub(my)))
  const oRx = mouthW.mul(0.85).add(0.03)
  const oRy = u.mouthOpen.mul(0.62).add(0.03)
  const oY = my.add(u.mouthOpen.mul(0.36))
  const round = length(vec2(mx.div(oRx), oY.div(oRy))).sub(1).mul(min(oRx, oRy))
  const d = mix(lens, round, saturate(u.mouthO.mul(1.25)))
  // The mouth fades before it can reach the outline in a turn.
  const mouth = aaStep(d).mul(front).mul(smoothstep(0.45, 0.7, n.view.z))
  const tongue = aaStep(my.sub(bot.add(u.mouthOpen.mul(0.5)))).mul(smoothstep(0.035, 0.075, u.mouthOpen))
  const teeth = aaStep(top.sub(0.03).sub(u.mouthOpen.mul(0.16)).sub(my))
    .mul(smoothstep(0.06, 0.1, u.mouthOpen))
    .mul(float(1).sub(saturate(u.mouthO.mul(2.5))))
  let inside: V3 = mix(col(PAL.mouth), col(PAL.tongue), tongue)
  inside = mix(inside, col('#FFF8F2'), teeth)
  const through = pow(float(1).sub(saturate(dot(n.view, positionViewDirection))), 1.3)
  // The base stays fuller, so the floor shows through as a tint rather than greying it. The lit look's
  // temporal resolve follows Lim, not the floor seen through it, so there the floor shows least.
  const fuller = float(1).sub(smoothstep(-0.75, -0.1, rest.y.sub(a.restC[1]))).mul(u.lit ? 0.24 : 0.14)
  const jelly = mix(float(u.lit ? 0.7 : 0.6), float(0.96), through).add(fuller).add(bub.edge.mul(0.2)).add(bub.glint)
  const paint = max(max(mouth, brows), max(swirl.mul(back), blush.mul(0.5)))
  // Round each eye: a squash tips the face up into the key's mirror, which then lay across a shut eye's line.
  const eyes = float(1).sub(smoothstep(0.24, 0.34, length(vec2(abs(p.x).sub(a.eyeX), p.y.sub(a.eyeY))))).mul(front)
  return { color: mix(c, inside, mouth), alpha: saturate(max(jelly, paint)), paint: saturate(paint.add(bub.glint).add(freckles)), eyes, blush, skin: s, bubbles: bub }
}

/**
 * Which proxy ellipsoid is this body's own (`proxies.ts`): 0 for Lim; each mini Lim carries its own slot in a
 * vertex attribute, so every mini is drawn through one jelly material and one draw (`limJelly`).
 */
type Slot = number | Node<'int'>

/** Gelatin bends light about as much as water (1.33); a little less keeps the stage behind Lim the right way up. */
const IOR = GEL_IOR

/**
 * How far toward white the jelly's milk scatters the room's light by day (`limJelly`): milky jelly
 * scatters paler than the colour it absorbs to. A shut lid takes the same, or it reads as a red cap.
 */
const MILK_WHITE = 0.25

/** How fast the jelly clouds along the unbent chord (`jellyFilter`), and how fast it absorbs to its colour along the bent one. */
const MILK = 0.18
const ABSORB = 0.92

/** How much of its hue the night stage keeps through the jelly (`limJelly`), and how brightly the night jelly glows from inside. */
const NIGHT_GREY = 0.9
const NIGHT_GLOW = 0.11

/** How bright the night jelly's moonlit rim is (`limJelly`). */
const NIGHT_RIM = 0.7

/**
 * The view ray's way through the jelly at this point: bent in at the surface, along a chord of Lim's
 * proxy ellipsoid, and bent out again. `thick` is that chord in the ellipsoid's unit-sphere space, taken
 * from the point of the sphere this pixel stands for, so it holds however Lim's shape strays from the
 * sphere; bent, it never falls much below a radius, even at the outline. `depth` is the chord of the
 * unbent ray, which falls to nothing at the outline: the jelly a blend sees what is straight behind through.
 */
function crossing(px: Proxies, view: V3, slot: Slot) {
  const at = (px.place.element(slot) as unknown as Node<'vec4'>).xyz
  // Lim's own size: the proxy's half-axes carry a margin for the shadows, which a chord must not.
  const inv = (px.inverse.element(slot) as unknown as Node<'vec4'>).xyz.mul(MARGIN)
  const toWorld = (d: V3) => normalize(cameraWorldMatrix.mul(vec4(d, 0)).xyz)
  const eye = normalize(positionView)
  const inward = toWorld(refract(eye, view, 1 / IOR))
  const o = normalize(positionWorld.sub(at).mul(inv))
  const d = inward.mul(inv)
  const thick = max(dot(o, d).mul(-2).div(dot(d, d)), 0)
  const far = o.add(d.mul(thick))
  const straight = toWorld(eye).mul(inv)
  const depth = max(dot(o, straight).mul(-2).div(dot(straight, straight)), 0)
  // The chords are world lengths, and a mini's are a third of Lim's: through so little jelly it came out pale
  // and glassy, the mat's mint on its crown. A body smaller than Lim absorbs (`thick`) and clouds (`deep`) as
  // if its chords were Lim's; Lim itself, squashed or not, is never smaller than `LIM_HALF`. `depth` stays the
  // body's own: it places the screen read, and grown it threw a mini's taps far past its outline, as streaks.
  const grow = max(float(LIM_HALF).mul(inv.x.add(inv.y).add(inv.z)).div(3), 1)
  return {
    thick: thick.mul(grow), depth, deep: depth.mul(grow), inward, exit: at.add(far.div(inv)), exitN: normalize(far.mul(inv)), eye: toWorld(eye),
    far, inv, grow,
    behind: at.add(o.add(straight.mul(depth)).div(inv)),
  }
}

/** Below Lim's mean half-axis (about 1 at rest), so Lim's own chords are never scaled (`crossing`). */
const LIM_HALF = 0.85

/** How far past the jelly the stage seen through it lies, along the bent ray, for the lens's shift on screen. */
const BEHIND = 0.7

/**
 * How much the jelly lifts what differs from the page behind it, so the mat's edge and its dots read through coral.
 * Night's was 4: the back wall, a shade lighter than the night page, came through 4 times over and washed the body flat.
 */
const DETAIL = 1.5

/** How much of the bend the stage seen through keeps: whole, a ball of jelly shows the sky in its lower half and the floor round Lim never. */
const LENS = 0.4
const F0 = ((IOR - 1) / (IOR + 1)) ** 2

/** How far past the jelly a ray heading down may go before it meets the floor; further, it shows the floor's far side as the near. */
const FLOOR_REACH = 1.6

let painting = false

/**
 * Draws a picture of the stage (`draw`), the only time the jelly's screen copy (`StageCopy`) is taken.
 * `compileAsync` runs the same copy with the canvas as its source: WebGPU refused it (an 8-bit canvas
 * into the frame's half-float copy), and fetching the canvas's texture outside a frame presented it
 * blank, so under reduced motion the stage stayed empty until something asked for a new picture.
 */
export function paintStage(draw: () => void) {
  painting = true
  try {
    draw()
  } finally {
    painting = false
  }
}

/** The screen copy `seenThrough` reads, taken only while `paintStage` draws. */
class StageCopy extends THREE.ViewportSharedTextureNode {
  updateBefore(frame: THREE.NodeFrame) {
    return painting ? super.updateBefore(frame) : undefined
  }
}

/**
 * The stage already drawn behind Lim, seen along the bent ray: the screen is read (one copy a frame,
 * `StageCopy`) where the ray lands, so the floor's ring and a toy behind show through the body, shifted
 * as a lens shifts them. Heading down, the ray goes on until it meets the floor (at most `FLOOR_REACH`
 * past its way out), so the ring behind Lim reads as the ring; heading up, `BEHIND` past it. Toward the
 * outline, where little jelly lies on the way, the read eases back to what is straight behind: there a
 * bent read jumped past the edge and dragged a toy beside Lim into its rim as a smear. Three taps soften
 * it, so what shows through is a soft jelly image and the lens draws no hard band.
 * Where the canvas is clear the page shows behind it, in its own colour (`page`). One copy: the two
 * further taps read its texture, since each further node of its kind copies the screen again.
 */
function seenThrough(exit: V3, out: V3, page: V3, interior: F, { depth, milk }: { depth: F; milk: F }): V3 {
  const onScreen = (p: V3) => {
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1))
    const ndc = clip.xy.div(max(clip.w, 1e-3))
    return vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(-0.5).add(0.5))
  }
  const toFloor = float(FLOOR_Y).sub(exit.y).div(min(out.y, -1e-3)).clamp(0, FLOOR_REACH)
  const reach = mix(float(BEHIND), toFloor, smoothstep(0.05, 0.25, out.y.negate()))
  const at = mix(screenUV, onScreen(exit.add(out.mul(reach))), smoothstep(0.05, 0.6, depth)).clamp(0.002, 0.998)
  // Three taps on a triangle round the point, wider where the jelly is milky, turned a different way at each
  // pixel (interleaved gradient noise): read up and down the screen only, a hard level edge seen through
  // (a toy's top, the floor's ring) smeared into a vertical streak.
  const r = mix(float(0.003).add(milk.mul(0.006)), float(0.0011), interior)
  const turn = fract(fract(screenCoordinate.x.mul(0.06711056).add(screenCoordinate.y.mul(0.00583715))).mul(52.9829189)).mul(Math.PI * 2)
  // The radius is a share of the screen's height, so across it is scaled to the same pixels.
  // Rotate the same vector ±120° instead of evaluating three sin/cos pairs.
  const x = cos(turn)
  const y = sin(turn)
  const radius = vec2(screenSize.y.div(screenSize.x), 1).mul(r)
  const tapAt = (v: V2) => at.add(v.mul(radius)).clamp(0.001, 0.999)
  const copy = new StageCopy(tapAt(vec2(x, y)))
  const tap = (side: number) => {
    const s = side * Math.sqrt(3) / 2
    const v = vec2(x.mul(-0.5).sub(y.mul(s)), y.mul(-0.5).add(x.mul(s)))
    return texture(copy.value, tapAt(v)) as unknown as Node<'vec4'>
  }
  const stage = (copy as unknown as Node<'vec4'>).add(tap(1)).add(tap(-1)).div(3)
  return stage.rgb.add(page.mul(float(1).sub(stage.a))) as unknown as V3
}

/**
 * What jelly of colour `base` does to light crossing it (`crossing`): it absorbs along the bent chord
 * (Beer–Lambert, tuned so the body's own colour comes through after about one radius) and clouds with
 * depth. Deep jelly is milky: a toy or a tree straight behind the middle of the body is frosted away,
 * and only the thin rim shows it.
 */
function jellyFilter(base: V3, { thick, depth }: { thick: F; depth: F }) {
  const sigma = log(max(base, vec3(0.02))).negate().mul(ABSORB)
  const milk = float(1).sub(exp(depth.mul(-MILK)))
  return { milk, clear: exp(sigma.mul(thick).negate()).mul(float(1).sub(milk)) }
}

/**
 * How far this point of Lim sits above its base: the floor by day, and at night the floor or, off it,
 * Lim's lowest point (its proxy box's), so a hop's squash-rippled underside is cut as the rested hem is.
 * Off the floor at night the height is taken on Lim's proxy ellipsoid, at the point this one stands for
 * (seen from its middle): the skin's own height crossed the cut ripple by ripple, and the hem and its
 * ink came out as teeth along the underside. A landing's squash ripples the base on the floor as well,
 * so the proxy's height holds while the squash springs (`give`). Settled on the floor it is the skin's,
 * so the pressed base still fades.
 */
function aboveBase(u: LimUniforms, px: Proxies, slot: Slot): { height: F; skin: F } {
  const at = px.place.element(slot) as unknown as Node<'vec4'>
  const inv = (px.inverse.element(slot) as unknown as Node<'vec4'>).xyz
  const lowest = at.y.sub(float(1 / MARGIN).div(inv.y))
  const base = max(lowest, FLOOR_Y)
  const onProxy = at.y.add(normalize(positionWorld.sub(at.xyz).mul(inv)).y.div(inv.y.mul(MARGIN)))
  const aloft = max(smoothstep(0.02, 0.15, lowest.sub(FLOOR_Y)), u.give).mul(u.night)
  const skin = positionWorld.y.sub(mix(float(FLOOR_Y), base, u.night))
  return { height: mix(skin, onProxy.sub(base), aloft), skin }
}

/**
 * The jelly thins to nothing over the last few hundredths of a unit above its base (`aboveBase`): the hem
 * pressed on the floor, or rippled by a hop, is no silhouette. Cut on the proxy, the ripples' tips still
 * hung below the smooth cut as hairs, so the skin's own height takes its last 0.06 away too.
 */
const hem = ({ height, skin }: { height: F; skin: F }) => smoothstep(0.045, 0.11, height).mul(smoothstep(0.01, 0.06, skin))

/**
 * Lim's body in the lit look, a jelly you look into. The view ray bends in at the surface, crosses
 * the body (Lim's proxy ellipsoid gives the chord) and bends out again; what it then meets (the floor
 * and its ring, a toy behind, the page) is read from one copy of the stage already drawn, where the
 * ray lands on screen (`seenThrough`), and shows as much as the jelly lets through. On the way the jelly absorbs (Beer–Lambert: deep coral where it is thick, nearly
 * clear at the rim), clouds (a milky share that takes the studio's light like a surface) and traces
 * a second chord for internally reflected light, so it glows when lit from behind. The paint, the bubbles
 * and the softbox highlights sit on top.
 */
export function limJelly(u: LimUniforms, px: Proxies, n: { view: V3; spec: V3 }, a: FaceAnchors, slot: Slot = 0, cast: F = float(0)): THREE.MeshBasicNodeMaterial {
  const body = limBodyColor(u, n, a, 1, cast)
  const s = body.skin
  // This body's mean half-axis (world), from its proxy: an embiggened Lim mirrors a window as big as itself.
  const axes = (px.inverse.element(slot) as unknown as Node<'vec4'>).xyz
  const spread = float(3 / MARGIN).div(axes.x.add(axes.y).add(axes.z)).div(LIM_HALF).clamp(1, 2.2)
  // Integrate the surface and volume into one radiance estimate. No Three
  // physical lighting loop, environment lookup or clearcoat pass on the body.
  const m = new THREE.MeshBasicNodeMaterial()
  const bare = float(1).sub(max(body.paint, body.eyes))
  const way = crossing(px, n.view, slot)
  const { thick, inward, exit, exitN, eye } = way
  const bent = refract(inward, exitN.negate(), IOR)
  // Past the critical angle the ray reflects back in; carrying on straight is close enough there. Near it
  // the way out grazes the surface, so ease to the straight ray first: a hard switch cuts sharp shapes
  // into the base, where the rays leave at a slant.
  const cosOut = dot(inward, exitN)
  const critical = float(1).sub(cosOut.mul(cosOut).oneMinus().mul(IOR * IOR))
  const out = normalize(mix(inward, bent, smoothstep(0, 0.3, critical)))
  // What the bent ray meets: the stage already drawn, read from the screen where the ray's way out points
  // (`seenThrough`). The floor's ring, a toy behind, the page: whatever lies behind Lim shows through it,
  // shifted as a lens shifts it, and frosted the deeper it is seen.
  const page = mix(col('#FCE9DE'), col('#2A2250'), u.night)
  const { milk, clear } = jellyFilter(s.base, { thick, depth: way.deep })
  // Read from near the unbent chord's far end: bent whole, the lower body's ray leaves high on the back and
  // reads the far floor and the page, so the mat behind Lim never showed.
  // During a swallow focus on the contents, about a third of the way
  // down the refracted chord. Keep one stage copy and the same three taps.
  let interior: F = float(0)
  if (slot === 0) {
    for (const meal of u.meals) {
      const delta = meal.xyz.sub(positionWorld)
      const miss = length(cross(delta, inward)).div(max(meal.w, 0.001))
      interior = max(interior, smoothstep(0, 0.15, meal.w).mul(smoothstep(0.23, 0.445, miss).oneMinus()))
    }
  }
  const origin = mix(mix(way.behind, exit, LENS), positionWorld.add(inward.mul(thick.div(way.grow).mul(0.32))), interior)
  const direction = normalize(mix(mix(eye, out, LENS), eye, interior))
  const stage = seenThrough(origin, direction, page, interior, { depth: way.depth, milk })
  // At night the stage behind is the moon's violet, and multiplied through coral jelly it came out maroon,
  // the floor's violet bleeding into the lower body: by night the jelly takes the stage's light, not its hue.
  const grey = (c: V3) => mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), u.night.mul(NIGHT_GREY))
  const ground = grey(page)
  // What is lighter than the page is lifted, so the mat's edge and its dots read through coral. What is darker
  // is not, and by day it darkens as a grey, not per channel: the mint mat has little red, and through red
  // jelly it read as a grey-brown band across the belly. By night the stage is grey already and the old lift holds.
  const differs = grey(stage).sub(ground)
  const lighter = max(differs, 0).mul(DETAIL)
  const darker = mix(vec3(min(dot(differs, vec3(0.2126, 0.7152, 0.0722)), 0)), min(differs, 0).mul(DETAIL), u.night)
  const backdrop = max(ground.add(lighter).add(darker), 0)
  // A bubble's dark band hides some of what is behind it as well as darkening the jelly's own light.
  const bub = body.bubbles
  const through = clear.mul(float(1).sub(body.paint)).mul(float(1).sub(bub.dark.mul(0.45)))
  // Secondary chord after specular reflection on the back wall. Trace
  // in unit ellipsoid coordinates, then transform its normal by inverse transpose.
  const bounce = reflect(inward, exitN).mul(way.inv)
  const chord = max(dot(way.far, bounce).mul(-2).div(max(dot(bounce, bounce), 1e-6)), 0)
  const secondN = normalize(way.far.add(bounce.mul(chord)).mul(way.inv))
  const path = thick.add(chord.mul(way.grow))
  const trapped = float(1).sub(smoothstep(-0.05, 0.38, critical))
  const warm = mix(s.base, s.glow, 0.25)
  const scatter = float(1).sub(exp(thick.mul(-1.4))).mul(float(1).sub(body.paint))
  const facing = float(1).sub(saturate(dot(n.view, positionViewDirection)))
  const graze = pow(facing, 3)
  const touch = contact()
  const nWorld = normalize(cameraWorldMatrix.mul(vec4(n.view, 0)).xyz) as unknown as V3
  const fill = saturate(nWorld.y.mul(0.5).add(0.5))
  const key = saturate(dot(nWorld, px.key).mul(0.58).add(0.42))
  const side = saturate(dot(nWorld, px.rim))
  const litMilk = mix(col('#FFBFA0'), col('#FFF4FC'), fill).mul(0.31).add(px.keyColor.mul(key.mul(0.55)))
  const density = milk.mul(0.84).add(0.055)
  const diffuse = mix(mix(body.color, vec3(1), float(MILK_WHITE).mul(u.night.oneMinus())).mul(density), body.color, body.paint)
  // Gather nearby lamp radiance and contact shade once per vertex, like
  // the toys. Skip the main body’s own proxy when it occupies slot zero.
  const near = vertexStage(surfaceLight(px, positionWorld, normalWorld, slot === 0 ? 1 : 0)) as unknown as Node<'vec4'>
  const studio = litMilk.mul(mix(float(1), float(0.69), u.night)).mul(near.a.mul(0.55).oneMinus())
  const skinLight = diffuse.mul(studio.add(near.rgb))

  // A soft sunset through the second interface. Backlighting is strongest
  // near total internal reflection, attenuated over both segments.
  const back = pow(saturate(dot(secondN, px.key)), 5).mul(px.keyColor)
    .add(px.rimColor.mul(pow(saturate(dot(secondN, px.rim)), 3)))
  const reflected = back.mul(exp(path.mul(-0.57))).mul(trapped.mul(1.4).add(0.24)).mul(warm).mul(bare)
  const align = saturate(dot(exitN, px.key.negate()))
  const sun = smoothstep(0.86, 0.99, align)
  const crescent = sun.mul(sun.oneMinus()).mul(4)
  const pool = warm.mul(px.keyColor).mul(sun.mul(0.46).add(crescent.mul(0.54))).mul(scatter)
  const core = warm.mul(scatter).mul(mix(float(0.16), float(0.085), u.night))
  const flush = col(PAL.blush).mul(body.blush.mul(0.12))
  const moon = mix(s.base, col(PAL.rim), 0.24).mul(u.night.mul(NIGHT_GLOW)).mul(body.paint.oneMinus())

  // The studio is three analytic emitters. Stretch the strip in elevation,
  // leaving a narrow white line inside a wider coloured shoulder.
  const light = normalize(cameraViewMatrix.mul(vec4(px.key, 0)).xyz)
  const fresnel = pow(facing, 5).mul(1 - F0).add(F0)
  const specular = ggx({ lightDirection: light, f0: vec3(F0), f90: float(1), roughness: float(0.31), normalView: n.spec })
    .mul(saturate(dot(n.spec, light))).mul(px.keyColor)
  const pane = softbox(light, n.spec, float(0.045), spread).mul(0.022)
  const r = reflect(positionViewDirection.negate(), n.spec)
  const strip = vec3(r.x.sub(0.87).mul(5), r.y.sub(0.46).mul(2.7), r.z.add(0.15).mul(9))
  const falloff = dot(strip, strip)
  const ribbon = exp(falloff.negate()).mul(0.39).add(exp(falloff.mul(-5)).mul(1.6))
  const dome = smoothstep(0.42, 0.95, r.y).mul(0.11)
  const rail = exp(r.y.sub(0.86).mul(r.y.sub(0.86)).mul(-360)).mul(smoothstep(0.04, 0.48, r.x)).mul(smoothstep(-0.3, 0.4, r.z))
  // A pixel covers a cone of reflected directions. Match its per-axis
  // variance (two tangent axes, box variance 1/12) with a wider, dimmer
  // cosine lobe so the small studio lights do not blink between pixels.
  const dx = dFdx(r)
  const dy = dFdy(r)
  const variance = dot(dx, dx).add(dot(dy, dy)).div(24).min(0.04)
  const catchlight = (direction: V3, power: number) => {
    const weight = float(1).div(variance.mul(power).add(1))
    return pow(saturate(dot(r, normalize(direction))), weight.mul(power)).mul(weight)
  }
  const pearl = catchlight(vec3(-0.84, 0.46, 0.28), 76)
  const pin = catchlight(vec3(-0.67, 0.66, 0.34), 650)
  const lights = vec3(dome.add(rail.mul(1.1)).add(pearl.mul(2)).add(pin.mul(2.4)))
  const glint = lights.add(specular).add(px.keyColor.mul(pane.mul(1.48))).add(mix(col('#FFF2C3'), col('#B4E6FF'), u.night).mul(ribbon))
  const edgeLight = mix(s.light, col('#FFF0CD'), 0.55).mul(side.mul(1.4).add(key.mul(0.65))).mul(graze)
    .add(vec3(smoothstep(0.42, 0.82, facing).mul(fill).mul(fill).mul(1.75)))
  const band = smoothstep(0.02, 0.23, critical).mul(float(1).sub(smoothstep(0.23, 0.42, critical)))
  const edgeTint = mix(col('#FF8859'), col('#FFEC9B'), saturate(critical.mul(3)))
  const sheen = glint.add(edgeLight).add(edgeTint.mul(band.mul(facing).mul(0.28))).mul(bare).mul(touch)
  const rigged = (px.back as unknown as V3).mul(warm.add(0.4)).mul(graze.add(scatter.mul(0.5))).mul(px.rigged).mul(bare)
  const moonRim = s.rim.mul(graze.mul(u.night).mul(NIGHT_RIM)).mul(bare)
  // The bubbles as light, not only as the milk's colour (which thin jelly barely shows): a bright rim, the
  // crescent of light each gathers low inside it, and the glint, a little softer at night.
  const airLight = mix(s.light, vec3(1), 0.6).mul(bub.edge.mul(0.3).add(bub.caught.mul(0.28))).add(vec3(bub.glint.mul(0.55)))
  const air = airLight.mul(mix(float(1), float(0.6), u.night)).mul(float(1).sub(body.paint.sub(bub.glint).max(0)))
  m.colorNode = skinLight.add(reflected).add(pool).add(flush).add(core).add(sheen).add(rigged).add(moonRim).add(moon).add(air)
  // Everything the eye gets from this pixel is tone-mapped as one, the stage seen through included, so the
  // sum cannot clip a channel and turn coral to tomato. The stage is a display colour already: divided by
  // the exposure, it comes out as it went in. Where Lim sits on the floor the line gives way to a soft
  // crease in the jelly's own light (the floor hides the sky there).
  // The rig's light against the calm studio's (`pool`) colours the jelly's own light as well as the floor: the
  // body's milk takes the room's light, and the environment that gives most of it has no gel of its own.
  const rigLight = mix(vec3(1), px.pool as unknown as V3, 0.6)
  const own = output.rgb.mul(rigLight).mul(mix(float(0.7), float(1), touch)).mul(float(1).sub(bub.dark.mul(0.3)))
  const transmission = through.mul(backdrop).mul(fresnel.oneMinus()).div(EXPOSURE)
  // Shorter absorption path to floating food. Paint and reflections remain on top.
  const inner = stage.mul(max(s.base, vec3(0.02)).pow(thick.mul(0.09))).div(EXPOSURE)
  const window = interior.mul(bare).mul(fresnel.oneMinus()).mul(0.83)
  const radiance = mix(own.add(transmission), inner.add(sheen).add(air), window)
  const toned = toneMapping(THREE.NeutralToneMapping, float(EXPOSURE), vec4(max(radiance, 0), 1)) as unknown as Node<'vec4'>
  const seen = vec4(toned.rgb, 1)
  const edge = edgeDistance()
  // The base is rippled, by the floor at rest and by the squash at a hop, and a line there drew each
  // ripple as a tooth: the line gives way where the jelly faces the floor, as it does at a contact. At
  // night it judges that from Lim's proxy ellipsoid, whose normal has no ripples (the mesh's own turned
  // the give-way into teeth of its own), and the base's edge against the night floor is drawn instead
  // as a rim of ink below a fixed height, the hem's own top: one smooth arc, a line's width in pixels
  // however steeply the base curves under. By day the pale floor keeps the edge without it.
  const self = { at: px.place.element(slot) as unknown as Node<'vec4'>, inv: px.inverse.element(slot) as unknown as Node<'vec4'> }
  const proxyUp = normalize(positionWorld.sub(self.at.xyz).mul(self.inv.xyz).mul(self.inv.xyz)).y
  const under = smoothstep(-0.6, -0.2, mix(nWorld.y, proxyUp, u.night))
  const base = aboveBase(u, px, slot)
  const height = base.height
  const rim = saturate(u.lineWidth.add(0.5).sub(height.sub(0.11).div(max(length(vec2(dFdx(height), dFdy(height))), 1e-5)))).mul(u.night)
  const rise: [F, F] = [mix(float(0.08), float(0.03), u.night), mix(float(0.42), float(0.2), u.night)]
  // At night the line is nearly the night's ink: in the body's shade it was no darker than the sky behind.
  // By day the line is a soft rim in the body's own shade, and it gives way where the key grazes the skin:
  // there the jelly's edge mirrors the room and reads as light, so a line across it was the dark fringe
  // measured all the way round the silhouette (at 2× on the key's own side: 230,143,136 against a body of
  // 247,164,149, nineteen levels down). In the shade the edge still needs its soft darkening to hold.
  const tone = mix(mix(s.shade, s.base, 0.3).mul(0.8), mix(s.shade.mul(0.4), col(PAL.nightInk), 0.85), u.night)
  const grazed = smoothstep(0.05, 0.45, saturate(dot(nWorld, px.key)))
  const day = mix(float(0.34), float(0.06), grazed)
  const lined = inked(seen, tone, max(lineCover(u, edge, n.view, rise).mul(under).mul(mix(day, float(1), u.night)), rim))
  m.outputNode = lined.mul(hem(base))
  // The skin is moved on the CPU, so the velocity the temporal resolve reprojects by comes from where each
  // vertex was when last drawn (`previous`, kept by `trackMotion` in `limScene.ts`): the resolve keeps
  // Lim's history and smooths its edges as it does every other body's.
  m.positionNode = Fn(() => {
    positionPrevious.assign(attribute('previous', 'vec3'))
    return positionGeometry
  })()
  m.transparent = true
  // Blended over the stage, so the reflection pass must hear from it that nothing reflects here (`post.ts`).
  m.userData.seeThrough = true
  m.blending = THREE.CustomBlending
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.OneMinusSrcAlphaFactor
  m.blendSrcAlpha = THREE.OneFactor
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor
  return m
}

/* ── Eyes ────────────────────────────────────────────────────────── */

/**
 * One eye, painted on a unit sphere facing +z: sclera, iris, pupil, two
 * catch-lights, hearts and dizzy spirals, then the lids over the top.
 * `side` is −1 for Lim's right eye (screen left), +1 for the other.
 */
export function createEyeMaterial(lim: LimUniforms, side: number) {
  const u = {
    look: uniform(new THREE.Vector2()),
    pupil: uniform(1),
    lidTop: uniform(0.92),
    lidBot: uniform(1),
    seam: uniform(-0.3),
    smile: uniform(-0.35),
    tilt: uniform(0),
    heart: uniform(0),
    dizzy: uniform(0),
  }
  const p = positionLocal.xy as V2
  const nv = normalize(normalView)
  const lit = dot(nv, LIGHT)

  let c: V3 = lim.lit ? col('#FFFFFF') : mix(col(PAL.eyeShade), col('#FFFFFF'), smoothstep(-0.3, 0.6, lit))
  const IR = u.pupil.mul(0.6)
  const PR = u.pupil.mul(0.33)
  // However far Lim looks, the iris stops short of the rim, so a crescent of white always shows round it.
  const travel = max(float(0), float(0.86).sub(IR))
  const look = u.look.mul(min(float(1), travel.div(max(length(u.look), 1e-4))))
  const q = p.sub(look)
  const r = length(q)
  const ang = atan(q.y, q.x)
  const plain = float(1).sub(max(u.heart, u.dizzy))

  // Iris: plum up top, a warm crescent underneath (where the light pools).
  let iris: V3 = mix(col(PAL.irisLight), col(PAL.iris), smoothstep(-0.75, 0.25, q.y.div(IR)))
  const radial = r.div(IR)
  const fibres = sin(ang.mul(22).add(radial.mul(3))).mul(0.16)
  const arc = smoothstep(0.54, 0.68, radial).mul(float(1).sub(smoothstep(0.68, 0.86, radial)))
  const honey = arc.mul(saturate(q.y.negate().div(IR)))
  iris = iris.mul(fibres.add(1)).add(col('#FFBD72').mul(honey.mul(0.68)))
  iris = mix(iris, col(PAL.pupil), smoothstep(0.74, 1, r.div(IR)))
  c = mix(c, iris, aaStep(r.sub(IR), 0.02).mul(plain))
  c = mix(c, col(PAL.pupil), aaStep(r.sub(PR), 0.02).mul(plain))

  // Hearts.
  const hp = vec2(abs(q.x).div(0.62), q.y.div(0.62).add(0.28))
  const hd = length(vec2(hp.x, hp.y.sub(pow(hp.x, 0.62).mul(0.72)))).sub(0.72)
  c = mix(c, col(PAL.heart), aaStep(hd, 0.03).mul(u.heart))

  // Dizzy: a spiral that keeps turning.
  const pr = length(p)
  const spiral = sin(atan(p.y, p.x).mul(side).add(pr.mul(15)).sub(lim.time.mul(9)))
  c = mix(c, col(PAL.pupil), smoothstep(0.1, 0.35, spiral).mul(float(1).sub(smoothstep(0.7, 0.8, pr))).mul(u.dizzy))

  // Catch-lights sit on the cornea, so they barely move with the iris.
  const glint = (x: number, y: number, rad: number) =>
    aaStep(length(p.sub(look.mul(0.55)).sub(vec2(x, y))).sub(rad), 0.02)
  // A bowed reflection of the skylight, with the smaller reflected
  // bulb below it. The cornea turns less than the eye behind it.
  const sky = p.sub(look.mul(0.3))
  const reflection = length(vec2(sky.x.mul(0.72), sky.y.sub(0.44).add(sky.x.mul(sky.x).mul(0.52)).mul(2.2)))
  c = mix(c, col('#E9E5FF'), float(1).sub(smoothstep(0.06, 0.44, reflection)).mul(plain).mul(0.32))
  const spots = glint(-0.2, 0.25, 0.17).add(glint(0.21, -0.2, 0.084)).add(glint(0.055, 0.34, 0.054))
  c = mix(c, vec3(1, 1, 1), spots.min(1).mul(float(1).sub(u.dizzy)))

  // Lids. The top lid can tilt; both close toward a shared seam.
  const tilt = u.tilt.mul(side)
  const lx = p.x.mul(cos(tilt)).sub(p.y.mul(sin(tilt)))
  const ly = p.x.mul(sin(tilt)).add(p.y.mul(cos(tilt)))
  const seamAt = (x: F) => u.seam.add(u.smile.mul(float(0.14).sub(x.mul(x).mul(0.55))))
  const topLine = mix(seamAt(lx), float(1.4).sub(lx.mul(lx).mul(0.25)), u.lidTop)
  const botLine = mix(seamAt(p.x), float(-1.4), u.lidBot)
  const topLid = smoothstep(-0.02, 0.02, ly.sub(topLine))
  const botLid = smoothstep(-0.02, 0.02, botLine.sub(p.y))
  // The top lid shades the eyeball just under it.
  c = c.mul(mix(float(1), float(0.8), smoothstep(-0.42, 0, ly.sub(topLine)).mul(float(1).sub(u.dizzy))))
  const s = skin(lim, mix(col(PAL.bottom), col(PAL.top), 0.62), float(0.75))
  // Lids take the same ramp as the skin around them, so a shut eye melts into the face.
  const lidWrap = saturate(lit.add(0.45).div(1.45))
  // A lit lid is an opaque surface under the room's light, where the jelly round it lets the dark night
  // through: at night the lid is held to about 0.62, with the jelly's own faint inner light (at full strength
  // and with the toon look's lilac it was a quarter lighter and more orange than the face), and held as the
  // body is, less in red and green than in blue, or it is pinker than the face under the blue moon. By day
  // it takes the jelly's milk (`MILK_WHITE`).
  const lidCol = lim.lit ? mix(s.base, vec3(1), mix(float(MILK_WHITE), float(0), lim.night)).mul(mix(vec3(1), vec3(0.77, 0.73, 0.76), lim.night)) : mix(mix(s.shade, s.base, smoothstep(0.12, 0.54, lidWrap)), s.light, smoothstep(0.74, 0.94, lidWrap).mul(0.42))
  const lidNight = lidCol.add(s.rim.mul(lim.night).mul(lim.lit ? 0.03 : 0.07))
  const closing = float(1).sub(smoothstep(0.85, 1, u.lidTop))
  const lash = aaStep(abs(ly.sub(topLine)).sub(0.05), 0.02).mul(closing)
  const lashBot = aaStep(abs(p.y.sub(botLine)).sub(0.05), 0.02).mul(float(1).sub(smoothstep(0.75, 0.95, u.lidBot)))
  c = mix(c, lidNight, max(topLid, botLid))
  const lashes = max(lash.mul(float(1).sub(botLid)), lashBot)
  c = mix(c, inkOf(lim), lashes)
  if (lim.lit) {
    // The eyeball is clear-coated glass; a lid is jelly, soft and without the coat, and lit from
    // within as the body around it is (`limJelly`'s scatter and night glow), or it reads as a grey cap.
    // The eye's line is drawn inside it, as the body's is (the toon look's ink ring drew a second
    // line round it); a lid has none, so a shut eye melts into the face.
    const lid = max(topLid, botLid).mul(float(1).sub(lashes))
    const mat = plastic(lim, c, { rough: 0.2, coatRough: 0.02, from: 1, line: mix(s.shade.mul(0.62), s.shade.mul(0.4), lim.night), lineShare: float(1).sub(lid) })
    // Nor does a lash: it is ink on the lid's edge, not glass.
    mat.clearcoatNode = float(1).sub(max(lid, lashes))
    mat.roughnessNode = mix(float(0.2), float(0.45), lid)
    const within = mix(s.base, col(PAL.glow), mix(float(0.35), float(0.08), lim.night)).mul(mix(float(0.12), float(0.08), lim.night)).mul(lid)
    mat.emissiveNode = within.add((mat.emissiveNode as V3 | null) ?? vec3(0))
    // A lid is jelly over the eye: the body drawn behind it shows through, wholly where the ball sinks
    // into the face (its front cap stands out of the jelly to about half its depth). Opaque to where it
    // met the face, a shut eye read as a sticker (a flat milky disc by day, an oval of another colour at night).
    mat.opacityNode = mix(float(1), smoothstep(0.4, 0.95, positionLocal.z).mul(0.75), lid)
    return { mat, u }
  }
  const mat = new THREE.MeshBasicNodeMaterial()
  mat.colorNode = c
  return { mat, u }
}

/* ── Toys, floor, shadows ────────────────────────────────────────── */

// The twelve corners of an icosahedron: where a football's dark patches sit.
const PHI = (1 + Math.sqrt(5)) / 2
const ICO = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI],
  [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize())

/** How much of a second colour is painted at a direction from the part's centre (0..1). */
function paintMask(kind: Paint, d: V3): F {
  const line = (x: F, w = 0.034) => aaStep(x.sub(w), 0.012)
  if (kind === 'seams') {
    // A basketball: the equator, the meridian, and a bowed seam either side of it.
    const bowed = abs(abs(d.x).sub(d.y.mul(d.y).mul(0.2).add(0.6)))
    return max(max(line(abs(d.y)), line(abs(d.x))), line(bowed))
  }
  if (kind === 'stripes') return aaStep(abs(fract(d.y.mul(2.2).add(0.25)).sub(0.5)).sub(0.25), 0.02)
  if (kind === 'patches' || kind === 'spots') {
    let best: F = float(-1)
    let second: F = float(-1)
    for (const v of ICO) {
      const k = dot(d, vec3(v.x, v.y, v.z))
      second = max(second, min(best, k))
      best = max(best, k)
    }
    // A pentagon is where one corner beats its neighbours by a margin; a spot is just near a corner.
    return kind === 'spots' ? aaStep(float(0.9).sub(best), 0.012) : aaStep(float(0.3).sub(best.sub(second)), 0.012)
  }
  return float(0)
}

/**
 * A toy's surface in one colour, with a painted pattern laid over it along `dir` (from the part's
 * centre). The colours come from the material drawn (`Drawn`), so one shader serves every colour.
 */
export function toyFill(u: LimUniforms, onTop: F, paint?: { kind: Paint; dir: V3 }): THREE.NodeMaterial {
  const base = drawn('base')
  const mask = paint && paint.kind !== 'plain' ? paintMask(paint.kind, paint.dir) : null
  const painted = mask ? mix(base, drawn('ink'), mask) : base
  let mat: THREE.NodeMaterial
  if (u.lit) {
    // The line leans toward ink, so a pale toy keeps its edge on the pale sky, and more at night, so toys
    // side by side stay apart when the light is low.
    const line = mix(base.mul(0.42), inkOf(u), mix(float(0.45), float(0.6), u.night))
    const m = plastic(u, painted.mul(mix(float(1), float(0.86), u.night)), { glow: base, line, lamp: lampLight(u, base), rough: 0.42, coatRough: 0.09 })
    m.emissiveNode = toyDepth(u, base).add((m.emissiveNode as V3 | null) ?? vec3(0))
    mat = m
  } else {
    const n = normalize(normalView)
    const shade = mask ? mix(drawn('shade'), drawn('inkShade'), mask) : drawn('shade')
    mat = new THREE.MeshBasicNodeMaterial()
    mat.colorNode = gel(n, n, {
      base: painted.mul(mix(float(1), float(0.8), u.night)),
      shade: shade.mul(mix(float(1), float(0.7), u.night)),
      light: col('#FFFFFF').mul(0.92),
      rim: mix(col('#FFFFFF'), col(PAL.nightRim), u.night),
      rimAmt: float(0.45),
      glow: base,
      window: 0,
    }).add(lampLight(u, base))
  }
  mat.vertexNode = nearDepth(onTop)
  return mat
}

/**
 * What makes a toy soft-touch rather than hard plastic: light carried under its skin into the side away
 * from the key, in a deeper version of its colour (a gummy's much more, and its middle, the long way
 * through, deeper still), and a soft sheen at the graze from the satin coat.
 */
function toyDepth(u: LimUniforms, base: V3): V3 {
  const n = normalize(normalView)
  const facing = saturate(dot(n, positionViewDirection))
  const gummy = drawnGummy()
  const deep = base.mul(base).mul(1.2)
  const under = saturate(float(0.55).sub(dot(n, LIGHT).mul(0.6)))
  const carried = deep.mul(under.mul(mix(float(0.07), float(0.2), gummy)))
  const core = deep.mul(smoothstep(0.55, 1, facing).mul(gummy).mul(0.12))
  const sheen = mix(base, vec3(1), 0.7).mul(pow(float(1).sub(facing), 3).mul(mix(float(0.1), float(0.05), u.night)))
  return carried.add(core).add(sheen).mul(mix(float(1), float(0.6), u.night)) as unknown as V3
}

/**
 * A glowing toy's own light at night: warm whatever its colour (a violet lamp read as a bruise on the
 * night), and brightest face-on, where the light comes straight through, to a pale yellow middle. By
 * day it is off: the room's light outshines it.
 */
function lampLight(u: LimUniforms, base: V3): V3 {
  const facing = saturate(dot(normalize(normalView), positionViewDirection))
  return mix(base, col('#FFC46B'), 0.6).mul(drawnLamp().mul(u.night).mul(mix(float(0.25), float(1.2), facing)))
}

const rainbow = (h: F): V3 => cos(vec3(0, 0.33, 0.67).add(h).mul(6.2832)).mul(0.5).add(0.5) as unknown as V3

/** What the floor, and the jelly that shows it, need to know about the place Lim is in (see scene/env.ts). */
export type FloorPlace = {
  amount: F
  /** The sky's colour at the horizon: what a ray bent up through Lim's lower body meets. */
  sky: Node<'color'>
  floor: Node<'color'>
  dots: Node<'color'>
  rug: Node<'color'>
  /** Weights for dots, stripes, checks, waves, plain. */
  pattern: F[]
}

/** The floor's height: a hair below the contact plane, so a line closes under every body. */
export const FLOOR_Y = -0.045

/** The studio rug's radius in world units, scaled by its spread (`rugGrow`), and its scalloped edge in the same units. */
function rugShape(u: LimUniforms, wp: V2) {
  const angle = atan(wp.y, wp.x)
  const scale = max(u.rugGrow, 0.01)
  return { r: length(wp).div(scale), edge: float(1.6).add(cos(angle.mul(18)).mul(0.035)), angle, scale }
}

/** The dot grid's cell offset at `wp` (from the cell's middle) and how far that is. */
function dotCell(wp: V2) {
  const off = fract(wp.mul(1.5)).sub(0.5)
  return { off, dd: length(off) }
}

/**
 * The floor's own colour at `wp` (world x, z) before any light: the studio's rug and dots, or the place's
 * ground, each edge as soft as a pixel.
 */
function floorColor(u: LimUniforms, place: FloorPlace, wp: V2, shape: ReturnType<typeof rugShape>, cell: ReturnType<typeof dotCell>): V3 {
  return Fn(() => {
    // Patterns fade out toward the horizon before they can shimmer.
    const far = smoothstep(-6, -1.5, wp.y)
    const { r, edge, angle } = shape
    const ea = fwidth(r).mul(1.5)
    const rug = float(1).sub(smoothstep(edge.sub(ea), edge.add(ea), r))
    const ring = smoothstep(1.16, 1.18, r).mul(float(1).sub(smoothstep(1.24, 1.26, r)))
    const grid = wp.mul(1.5)
    const { dd } = cell
    const aa = fwidth(dd).mul(1.2)
    const dots = float(1).sub(smoothstep(float(0.085).sub(aa), float(0.085).add(aa), dd)).mul(far)
    const dotCol = mix(col('#F7CDBF'), col('#3B3170'), u.night).toVar()
    const placeDots = vec3(place.dots as unknown as V3).toVar()
    // Disco: every dot picks its own colour and they all change on the beat. The studio and every place
    // skip it unless the disco is on (a branch on a uniform costs every pixel the same).
    If(u.disco.greaterThan(0), () => {
      const id = floor(grid)
      const hash = fract(sin(dot(id, vec2(12.9898, 78.233))).mul(43758.5453))
      const lit = rainbow(hash.add(floor(u.time.mul(4)).mul(0.37)))
      dotCol.assign(mix(dotCol, mix(lit, vec3(1, 1, 1), 0.42), u.disco))
      placeDots.assign(mix(placeDots, mix(lit, vec3(1, 1, 1), 0.3), u.disco))
    })
    const c = mix(mix(col('#FCE5D8'), col('#2A2250'), u.night), dotCol, dots.mul(mix(float(0.8), float(1), u.disco))).toVar()
    // Somewhere else: the place's own ground, pattern and mat. The studio skips it.
    If(place.amount.greaterThan(0), () => {
      const [wDots, wStripes, wChecks, wWaves] = place.pattern
      const sw = fwidth(wp.x).mul(1.5)
      const stripes = smoothstep(float(0.25).sub(sw), float(0.25).add(sw), abs(fract(wp.x.mul(0.9)).sub(0.5)))
      const chk = fract(grid.mul(0.5))
      const checks = abs(smoothstep(0.48, 0.52, chk.x).sub(smoothstep(0.48, 0.52, chk.y)))
      const waves = smoothstep(0.55, 0.75, sin(wp.y.mul(5).add(sin(wp.x.mul(2.2)).mul(1.2))).mul(0.5).add(0.5))
      const mark = wDots.mul(dots).add(wStripes.mul(stripes).mul(far)).add(wChecks.mul(checks).mul(far)).add(wWaves.mul(waves).mul(far))
      const ground = mix(place.floor as unknown as V3, placeDots, saturate(mark).mul(0.85))
      c.assign(mix(c, ground, place.amount))
    })
    const rugCol = mix(mix(col('#C8F0E0'), col('#3D3474'), u.night), place.rug as unknown as V3, place.amount)
    const ringCol = mix(mix(col('#A6E3CA'), col('#4F4592'), u.night), (place.rug as unknown as V3).mul(0.86), place.amount)
    const onRug = mix(c, rugCol, rug.mul(mix(float(1), float(0.82), u.disco)))
    // A running stitch just inside the scallops. Filter both axes and
    // fade to plain fabric when the advancing hem is smaller than a pixel.
    const hem = abs(r.sub(edge).add(0.115))
    const thread = float(1).sub(smoothstep(0.014, ea.add(0.019), hem))
    const stitch = smoothstep(-0.5, 0.15, cos(angle.mul(54)))
    const resolved = float(1).sub(smoothstep(0.04, 0.12, ea))
    // Interlocking loops of two threads cross in the woven border.
    // Their derivative footprint fades the pattern at distance.
    const loop = cos(angle.mul(36)).mul(0.056)
    const seam = abs(abs(r.sub(1.32)).sub(abs(loop)))
    const braid = float(1).sub(smoothstep(0.008, ea.add(0.017), seam)).mul(resolved).mul(rug)
    const cloth = mix(onRug, ringCol, ring.mul(rug))
    const floss = mix(col('#FFFCED'), col('#AEA3EE'), u.night)
    return mix(cloth, floss, max(thread.mul(stitch).mul(resolved).mul(0.88).mul(rug), braid.mul(0.79)))
  })() as unknown as V3
}

/** `smoothstep(a, b, x)` and its slope in `x`. */
function ramp(a: number, b: number, x: F): { v: F; d: F } {
  const t = saturate(x.sub(a).div(b - a))
  return { v: t.mul(t).mul(float(3).sub(t.mul(2))), d: t.mul(float(1).sub(t)).mul(6 / (b - a)) }
}

/**
 * The floor as a lit surface, not a print: a soft-touch rug whose tufted dots, raised mat (with its
 * scalloped lip) and seam pressed in along the ring catch the key on their near slopes and fall into shade
 * on the far ones, a pool of the key's light round the middle of the stage falling off toward its edges,
 * and a soft fabric sheen where the floor is seen at a graze. Only the relief's slope toward the key is
 * drawn, worked out in closed form at the pixel (each part is a smoothstep, whose slope is known): no
 * texture, no pass, no second sample.
 */
function floorShade(u: LimUniforms, px: Proxies, place: FloorPlace, wp: V2, c: V3, shape: ReturnType<typeof rugShape>, cell: ReturnType<typeof dotCell>): V3 {
  const toKey = normalize(vec2(px.key.x, px.key.z).add(vec2(1e-4, 0)))
  const { r, edge } = shape
  // How fast the rug's radius and a dot's grow toward the key.
  const dr = dot(normalize(wp.add(vec2(1e-4, 0))), toKey).div(shape.scale)
  const { off, dd } = cell
  const ddr = dot(off.div(max(dd, 1e-3)), toKey).mul(1.5)
  const tuft = ramp(0.02, 0.11, dd)
  const mat = ramp(-0.05, 0.02, r.sub(edge))
  const seamAt = r.sub(1.21)
  const seam = ramp(0, 0.06, abs(seamAt))
  const tufts = tuft.d.mul(ddr).mul(-0.3).mul(mix(float(1), place.pattern[0], place.amount))
  const slope = tufts.sub(mat.d.mul(dr).mul(0.9)).add(seam.d.mul(sign(seamAt)).mul(dr).mul(float(1).sub(mat.v)).mul(0.4))
  // The key comes in low enough that a slope facing it brightens by about its own steepness.
  const relief = slope.mul(mix(float(0.022), float(0.04), u.night)).mul(smoothstep(-6, -1.5, wp.y)).clamp(-0.12, 0.12)
  // The key's pool (`spot`): a soft spot on the floor beside Lim on the key's side, or over the action while the
  // key follows it, in the rig's light against the calm studio's (`pool`), which tints the whole floor a little and the pool most.
  const spot = wp.sub(px.spot.xy)
  const pool = exp(dot(spot, spot).mul(mix(float(-0.1), float(-0.5), px.spot.w)))
  // Half its hue: a gold gel on the mint mat at full multiplied it to olive.
  // Both only while the rig is off its calm studio (`rigged`): calm, the tint is white and the glow black.
  const lit = Fn(() => {
    const v = c.mul(float(1).add(relief).mul(mix(px.spot.w.mul(-0.12).add(0.94), px.spot.z.add(1.05), pool))).toVar()
    If(px.rigged.greaterThan(0), () => {
      const gelled = mix(vec3(dot(px.pool as unknown as V3, vec3(0.2126, 0.7152, 0.0722))), px.pool as unknown as V3, 0.55)
      const tint = mix(vec3(1), gelled, float(0.4).add(pool.mul(0.6)))
      // A reveal's backlight (`back`) glows on the floor round Lim's base, as a lamp hidden behind Lim would.
      const round = wp.sub((px.place.element(0) as unknown as Node<'vec4'>).xz)
      v.assign(v.mul(tint).add((px.back as unknown as V3).mul(exp(dot(round, round).mul(-0.35)).mul(0.5))))
    })
    return v
  })() as unknown as V3
  const graze = pow(float(1).sub(saturate(normalize(cameraPosition.sub(positionWorld)).y)), 4)
  const sheen = mix(vec3(1), px.keyColor, 0.5).mul(graze.mul(mix(float(0.06), float(0.03), u.night)))
  return lit.add(sheen) as unknown as V3
}

/** How the lit look's floor wears the proxies' light (`shadeFloor`). */
const floorLook = (u: LimUniforms) => ({
  shadow: col(PAL.shadow),
  shade: mix(float(0.42), float(0.62), u.night),
  occlusion: float(0.3),
  bounce: float(0.35),
  caustic: mix(float(0.42), float(0.3), u.night),
  // At night Lim read pasted on the floor: the sky's share alone left its foot no darker than the floor around.
  crease: mix(float(0.2), float(0.45), u.night),
})

/** The floor thins out with distance: into the page in the studio, into the backdrop's ground (the same colour) anywhere else. */
const floorOpacity = (wp: V2) => smoothstep(-7.5, -2.5, wp.y).mul(float(1).sub(smoothstep(9, 12, abs(wp.x))))

export function floorMaterial(u: LimUniforms, place: FloorPlace) {
  const mat = u.lit ? new THREE.MeshStandardNodeMaterial({ transparent: true }) : new THREE.MeshBasicNodeMaterial({ transparent: true })
  if (mat instanceof THREE.MeshStandardNodeMaterial) {
    // Unlit all the same (the floor keeps its exact colours and takes shadows from the catcher), but
    // it tells the reflection pass how polished it is: the studio's floor a little, the disco floor more.
    mat.lights = false
    // Premultiplied, so its own opacity, not its reflectivity, weighs what it leaves in the reflection pass's targets.
    mat.premultipliedAlpha = true
    mat.metalnessNode = float(0.22).mul(float(1).sub(place.amount)).add(u.disco.mul(0.3))
    mat.roughnessNode = float(0.06)
  }
  const wp = positionWorld.xz as V2
  const shape = rugShape(u, wp)
  const cell = dotCell(wp)
  const c = floorColor(u, place, wp, shape, cell)
  mat.colorNode = u.proxies ? shadeFloor(u.proxies, wp, floorShade(u, u.proxies, place, wp, c, shape, cell), floorLook(u)) : c
  mat.opacityNode = floorOpacity(wp)
  return mat
}

/**
 * Soft contact shadow. `caustic` adds what real gelatin does: the shadow takes
 * the jelly's colour and a bright spot where the body focuses the light.
 */
/** A soft contact shadow; how dark each one is comes from its mesh (`userData.strength`), so the toys share one. */
export function shadowMaterial(u: LimUniforms, tint: string | null) {
  const strength = uniform(0.3).onObjectUpdate(({ object }) => object?.userData.strength as number | undefined)
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  const d = length(uv().sub(0.5)).mul(2)
  let c: V3 = mix(col(PAL.shadow), col('#07040F'), u.night)
  const alpha: F = pow(saturate(float(1).sub(d)), 1.5).mul(strength)
  if (tint) {
    const through = mix(col(tint), u.tint as unknown as V3, u.tintAmt)
    c = mix(c, through.mul(mix(float(0.7), float(0.5), u.night)), 0.24)
    const spot = float(1).sub(smoothstep(0, 0.42, length(uv().sub(vec2(0.57, 0.46))).mul(2)))
    c = mix(c, mix(col('#FFC2A6'), through, u.tintAmt).mul(mix(float(1), float(0.6), u.night)), spot.mul(0.5))
  }
  mat.colorNode = c
  mat.opacityNode = alpha
  return mat
}

/** A ring that spreads across the floor (landings, taps). */
export function rippleMaterial(u: LimUniforms) {
  const k = uniform(1)
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  const d = length(uv().sub(0.5)).mul(2)
  const width = mix(float(0.16), float(0.05), k)
  const band = smoothstep(float(1).sub(width.mul(2)), float(1).sub(width), d).mul(float(1).sub(smoothstep(float(1).sub(width.mul(0.6)), 1, d)))
  mat.colorNode = mix(col('#FFFFFF'), col(PAL.nightRim), u.night)
  mat.opacityNode = band.mul(float(1).sub(k)).mul(0.75)
  return { mat, k }
}

/** A net: an open diamond lattice of cord (the rest is cut away), lit flat. `cells` is the mesh count across the uv square. */
export function netMaterial(u: LimUniforms, hex: string, cells: [number, number]) {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 })
  const p = uv().mul(vec2(cells[0], cells[1]))
  const cord = (x: F) => aaStep(abs(fract(x).sub(0.5)).sub(0.085), 0.02)
  mat.colorNode = col(hex).mul(mix(float(1), float(0.72), u.night))
  mat.opacityNode = max(cord(p.x.add(p.y)), cord(p.x.sub(p.y)))
  return mat
}

/** A puff of floor dust: a soft-edged, mostly transparent disc lying on the floor. */
export function dustMaterial(u: LimUniforms) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  const d = length(uv().sub(0.5)).mul(2)
  mat.colorNode = mix(col('#F6DCCB'), col('#6E60B8'), u.night)
  mat.opacityNode = float(1).sub(smoothstep(0.3, 1, d)).mul(0.42)
  return mat
}

/** The bubble Lim blows from its nose while asleep: a rim, a glint, not much else. */
export function bubbleMaterial(u: LimUniforms) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  const n = normalize(normalView)
  const fres = pow(float(1).sub(saturate(dot(n, positionViewDirection))), 2.2)
  const glint = float(1).sub(smoothstep(0.1, 0.2, length(n.xy.sub(vec2(-0.42, 0.45)))))
  mat.colorNode = mix(mix(col('#CFE9FF'), col('#B7A4FF'), u.night), vec3(1, 1, 1), glint)
  mat.opacityNode = fres.mul(0.8).add(0.3).add(glint.mul(0.7)).min(1)
  return mat
}

/** The pool of light a glowing toy throws on the floor; each instance's colour carries its tint and strength. */
export function floorGlowMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  // Light falls off from the toy and fades into the floor with no rim. A cone, (1 - r)², pushed its colour
  // past white over most of its width, and it read as a flat yellow disc laid on the floor.
  const r2 = length(uv().sub(0.5)).mul(2).pow2()
  mat.opacityNode = exp(r2.mul(-5)).mul(float(1).sub(r2).max(0)).mul(0.6)
  return mat
}

/** Night glow behind Lim. */
export function haloMaterial(u: LimUniforms) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  const d = length(uv().sub(0.5)).mul(2)
  mat.colorNode = mix(col('#FF8FA8'), col('#8E7BFF'), 0.55)
  mat.opacityNode = pow(saturate(float(1).sub(d)), 2.2).mul(u.night).mul(0.34)
  return mat
}
