/**
 * Landing hero: a soft-body glass droplet (three-blocks MeshTransmissionNodeMaterial)
 * floating over a hand-painted ultramarine field, with an ink core that sloshes
 * inside it. Physics is a small set of damped springs on the CPU; the surface
 * deformation, normals and post-processing are TSL.
 *
 * Interaction: drag the droplet (mouse/pen), tap/click to poke it, hover to
 * make it lean toward you. Scrolling lifts it with inertia and floods the frame
 * with ink so the hero hands off to the dark section below.
 */
import { heroDensity, QueuePressure } from '../../../three/queuePressure'
import * as THREE from 'three/webgpu'
import {
  Fn,
  If,
  abs,
  color,
  cross,
  dot,
  exp,
  float,
  fwidth,
  length,
  max,
  mix,
  modelPosition,
  mx_fractal_noise_float,
  mx_fractal_noise_vec3,
  mx_noise_float,
  normalGeometry,
  normalize,
  pass,
  positionGeometry,
  positionWorld,
  positionViewDirection,
  pow,
  reflect,
  screenUV,
  select,
  smoothstep,
  texture,
  time,
  transformNormalToView,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { Node } from 'three/webgpu'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { MeshTransmissionNodeMaterial } from 'three-blocks/transmission'
import { biplanarTexture, filmHD } from 'three-blocks/core-tsl-effects'
import { BACKDROP_OVERSCAN, layoutBlend, type PaintedField } from './painter'

type V3 = Node<'vec3'>
type F = Node<'float'>

export type HeroSceneOptions = {
  canvas: HTMLCanvasElement
  /** Element whose box defines scroll progress and receives pointer input. */
  host: HTMLElement
  field: PaintedField
  reducedMotion: boolean
  onFirstFrame: () => void
  onLost: () => void
}

export type HeroScene = { dispose: () => void }

const SLOTS = 4
const FOV = 32
const CAM_Z = 9
const BACKDROP_Z = -2.6

function paintEnvironment(): THREE.CanvasTexture {
  // Equirect studio: warm-grey room, two long softboxes and a floor bounce.
  const w = 1024
  const h = 512
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const g = cv.getContext('2d')!
  const sky = g.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#f4f1ea')
  sky.addColorStop(0.48, '#bdb7ad')
  sky.addColorStop(0.52, '#8d887f')
  sky.addColorStop(1, '#3b3a44')
  g.fillStyle = sky
  g.fillRect(0, 0, w, h)
  g.filter = 'blur(6px)'
  g.fillStyle = '#ffffff'
  g.fillRect(w * 0.12, h * 0.16, w * 0.16, h * 0.22)
  g.fillRect(w * 0.6, h * 0.1, w * 0.07, h * 0.36)
  g.fillStyle = '#c9d0ff'
  g.fillRect(w * 0.8, h * 0.3, w * 0.12, h * 0.05)
  g.fillStyle = '#2433e0'
  g.globalAlpha = 0.55
  g.fillRect(0, h * 0.62, w, h * 0.08)
  const tex = new THREE.CanvasTexture(cv)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Deformable unit-sphere surface: radial field + volume-preserving stretch. */
function softSurface(radial: (n: V3) => F, stretchDir: V3, stretch: F) {
  const surf = (n: V3) => n.mul(radial(n).add(1))
  const n0 = normalGeometry
  const up = select(abs(n0.y).lessThan(0.98), vec3(0, 1, 0), vec3(1, 0, 0))
  const t1 = normalize(cross(n0, up))
  const t2 = cross(n0, t1)
  const e = 0.012
  const pA = surf(n0)
  const pB = surf(normalize(n0.add(t1.mul(e))))
  const pC = surf(normalize(n0.add(t2.mul(e))))
  const nR = normalize(cross(pB.sub(pA), pC.sub(pA)))

  // S = a·ddᵀ + b·(I − ddᵀ); a·b² ≈ 1 keeps the volume honest.
  const a = stretch.add(1)
  const b = float(1).div(a.sqrt())
  const along = (v: V3) => stretchDir.mul(dot(v, stretchDir))
  const position = along(pA).mul(a).add(pA.sub(along(pA)).mul(b))
  const normal = normalize(along(nR).div(a).add(nR.sub(along(nR)).div(b)))
  return { position, normal: varying(normal, 'vSoftNormal') }
}

/** Perturb a local-space normal with the painted normal map (biplanar, no pole pinch). */
function paintedNormal(base: V3, normalTex: THREE.Texture, scale: number, strength: F) {
  const sample = biplanarTexture(texture(normalTex), null, null, scale, positionGeometry, normalGeometry, 6) as Node<'vec4'>
  const pn = sample.xyz.mul(2).sub(1)
  const up = select(abs(base.y).lessThan(0.98), vec3(0, 1, 0), vec3(1, 0, 0))
  const t1 = normalize(cross(base, up))
  const t2 = cross(base, t1)
  return normalize(base.add(t1.mul(pn.x).add(t2.mul(pn.y)).mul(strength)))
}

type Spring = { x: number; v: number }

export async function createHeroScene(opts: HeroSceneOptions): Promise<HeroScene> {
  const { canvas, host, field, reducedMotion, onFirstFrame, onLost } = opts
  const narrow = () => host.clientWidth < 820
  // Shader clock; frozen under reduced motion so on-demand frames stay still.
  const T: F = reducedMotion ? float(0) : time

  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false })
  let lost = false
  let released = false
  const onDeviceLost = renderer.onDeviceLost
  renderer.onDeviceLost = (info) => {
    if (lost || released) return
    lost = true
    onDeviceLost.call(renderer, info)
    onLost()
  }
  const ceiling = Math.min(window.devicePixelRatio, narrow() ? 1.5 : 1.75)
  renderer.setPixelRatio(ceiling)
  renderer.toneMapping = THREE.NoToneMapping
  // three loses a WebGL2 fallback's context only when it made the canvas
  // itself; this one is ours, so hand the context back here. Browsers cap
  // how many a tab may hold, and every orientation flip builds a new one.
  const releaseRenderer = () => {
    released = true
    const backend = renderer.backend as { isWebGLBackend?: boolean; gl?: WebGL2RenderingContext | null }
    const gl = backend.isWebGLBackend ? backend.gl : null
    void renderer
      .dispose()
      .catch(() => {})
      .then(() => gl?.getExtension('WEBGL_lose_context')?.loseContext())
  }
  await renderer.init()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#EDE8DF')
  const env = paintEnvironment()
  scene.environment = env
  scene.environmentIntensity = 0.95

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60)
  camera.position.set(0, 0, CAM_Z)

  // ── Painted backdrop ──────────────────────────────────────────────
  const colorTex = new THREE.CanvasTexture(field.color)
  colorTex.colorSpace = THREE.SRGBColorSpace
  colorTex.anisotropy = 4
  const normalTex = new THREE.CanvasTexture(field.normal)
  normalTex.colorSpace = THREE.NoColorSpace
  normalTex.wrapS = normalTex.wrapT = THREE.RepeatWrapping

  const uLight = uniform(new THREE.Vector3(-0.55, 0.6, 0.6).normalize())
  // Centre, inverse projected radius and glass strain on the card.
  const footprint = uniform(new THREE.Vector4(0, 0, 1, 0))
  const backdropMat = new THREE.MeshBasicNodeMaterial()
  {
    const albedo = texture(colorTex, uv()).rgb
    const n = normalize(texture(normalTex, uv()).xyz.mul(2).sub(1))
    const lambert = dot(n, uLight)
    const glint = pow(max(dot(reflect(uLight.negate(), n), vec3(0, 0, 1)), 0), 28)
    const relief = float(1).sub(n.z) // 0 on flat paper, >0 on ridges
    // Light through a curved drop concentrates in a broken cusp on
    // the far side of the shadow. The card's ridges break its fine edge.
    const p = positionWorld.xy.sub(footprint.xy).mul(footprint.z)
    const lens = p.add(uLight.xy.mul(0.46))
    const reach = dot(lens, lens)
    const shadow = float(1).sub(smoothstep(0.34, 1.32, reach))
    const fold = lens.x.mul(lens.y).mul(footprint.w.add(0.32)).add(lens.x.mul(6).sin().mul(0.052))
    const contour = reach.add(fold).add(n.x.mul(0.04))
    const bow = float(1).sub(smoothstep(0.015, 0.18, abs(contour.sub(0.82))))
    const far = smoothstep(-0.22, 0.57, dot(lens, uLight.xy.negate()))
    const focus = bow.mul(far)
    backdropMat.colorNode = albedo
      .mul(lambert.mul(0.2).add(0.88))
      .add(glint.mul(relief.mul(6).min(1)).mul(0.16))
      .mul(mix(vec3(1), vec3(0.6, 0.65, 0.9), shadow.mul(0.64)))
      .add(vec3(0.28, 0.26, 0.24).mul(focus))
  }
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), backdropMat)
  backdrop.position.z = BACKDROP_Z
  scene.add(backdrop)

  // ── Main droplet: soft-body uniforms ─────────────────────────────
  const uSlot = Array.from({ length: SLOTS }, () => uniform(new THREE.Vector4(0, 0, 1, 0)))
  const uQuad = uniform(new THREE.Vector4())
  const uHover = uniform(new THREE.Vector4(0, 0, 1, 0))
  const uStretchDir = uniform(new THREE.Vector3(0, 1, 0))
  const uStretch = uniform(0)
  const uIdle = uniform(reducedMotion ? 0 : 0.055)
  const uPaint = uniform(0.12)

  const quadAmp = [uQuad.x, uQuad.y, uQuad.z, uQuad.w]
  const radial = (n: V3): F => {
    let d: F = mx_noise_float(n.mul(1.25).add(vec3(0, T.mul(0.11), 3.1))).mul(uIdle)
    for (let k = 0; k < SLOTS; k++) {
      const c = dot(n, uSlot[k].xyz)
      d = d.add(uSlot[k].w.mul(exp(c.sub(1).mul(5.5))))
      d = d.add(quadAmp[k].mul(c.mul(c).mul(1.5).sub(0.5)))
    }
    return d.add(uHover.w.mul(exp(dot(n, uHover.xyz).sub(1).mul(3))))
  }
  const soft = softSurface(radial, uStretchDir, uStretch)

  const glass = new MeshTransmissionNodeMaterial({
    color: 0xffffff,
    transmission: 1,
    roughness: 0.03,
    metalness: 0,
    ior: 1.33,
    thickness: 1.2,
    dispersion: 0.5,
    chromaticAberration: 0.008,
    anisotropicBlur: 0.02,
    distortion: 0.015,
    distortionScale: 0.5,
    temporalDistortion: reducedMotion ? 0 : 0.01,
    attenuationColor: new THREE.Color('#DDE1FF'),
    attenuationDistance: 3.5,
    specularIntensity: 1,
    samples: 4,
  })
  glass.positionNode = soft.position
  glass.normalNode = transformNormalToView(paintedNormal(soft.normal, normalTex, 0.55, uPaint))

  // A tall reflected window moves with the same key as the paint.
  // Use the displaced surface, so a poke stretches the reflection too.
  const windowLight = (normal: V3) => {
    const ray = reflect(positionViewDirection.negate(), normalize(normal))
    const delta = ray.sub(uLight).mul(vec3(5, 2.1, 3))
    const d2 = dot(delta, delta)
    const crossbar = delta.x.add(delta.y.mul(0.21))
    const blur = max(0.04, fwidth(crossbar).mul(0.5))
    // Integrate both edges so the reflected sash fades as it narrows.
    const edge = (x: number) => smoothstep(blur.negate(), blur, crossbar.add(x))
    const sash = float(1).sub(edge(0.08).sub(edge(-0.08)))
    const pane = float(1).sub(smoothstep(0.55, 0.83, d2)).mul(sash.mul(0.62).add(0.38))
    const grazing = float(1).sub(dot(normalize(normal), positionViewDirection).clamp(0, 1))
    const rim = grazing.mul(grazing).mul(grazing)
    const strip = smoothstep(0.68, 0.97, ray.x.sub(ray.y.mul(0.45)))
    const window = vec3(1, 0.98, 0.94).mul(exp(d2.mul(-0.85)).mul(0.14).add(pane.mul(0.68)))
    return window.add(vec3(0.8, 0.88, 1).mul(strip.mul(0.23).add(rim.mul(0.52))))
  }
  const smoothView = transformNormalToView(soft.normal)
  glass.emissiveNode = windowLight(smoothView)
  // The long path at a grazing angle picks up more of the ink tint.
  glass.colorNode = mix(color('#a1b2ff'), vec3(1), smoothstep(0.03, 0.44, dot(normalize(smoothView), positionViewDirection)))

  const RADIUS_GEO = narrow() ? [128, 96] : [192, 144]
  const droplet = new THREE.Mesh(new THREE.SphereGeometry(1, RADIUS_GEO[0], RADIUS_GEO[1]), glass)
  scene.add(droplet)

  // ── Ink core: suspended pigment, refracted by the droplet ────────
  const coreMat = new THREE.MeshBasicNodeMaterial()
  {
    // Advect the pigment on the vertices of a folded surface. Only
    // the linework runs per fragment. It stays sharp through the lens.
    const t = T.mul(0.12)
    const q = normalGeometry.mul(1.15).add(vec3(0, 0, t))
    const warp = mx_fractal_noise_vec3(q, 2, 2, 0.5)
    const f = mx_fractal_noise_float(q.add(warp.mul(0.86)).add(t), 2, 2, 0.5)
    coreMat.positionNode = positionGeometry.mul(f.mul(0.29).add(1)).add(warp.mul(0.12))
    const ink = varying(f.add(normalGeometry.y.mul(0.7)).add(warp.x.mul(0.35)))
    const phase = ink.mul(15).add(ink.mul(7).sin().mul(0.83))
    const unresolved = smoothstep(0.6, Math.PI, fwidth(phase))
    const wave = phase.sin()
    const ridge = mix(smoothstep(0.8, 1, wave), 0.14, unresolved).mul(smoothstep(-0.72, 0.55, ink))
    const wash = smoothstep(-0.55, 0.65, ink.add(wave.mul(float(1).sub(unresolved)).mul(0.18)))
    const body = mix(color('#070e68'), color('#3048ff'), wash)
    coreMat.colorNode = mix(body, color('#c4d5ff'), ridge.mul(0.84))
  }
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 14), coreMat)
  scene.add(core)

  // A tapering sheet of pigment winds off the core in three dimensions.
  // Twist it through the lens in the transmission pass, so the near
  // folds hide the far ones without a transparent sorting pass.
  const plumeMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
  {
    const along = uv().x
    const spread = along.mul(Math.PI).sin()
    const across = uv().y.sub(0.5)
    const turn = along.mul(10.6).add(T.mul(0.17))
    const curl = turn.mul(1.72).add(T.mul(0.31))
    const width = across.mul(spread).mul(0.17)
    const r = spread.mul(0.32).add(0.21).add(curl.sin().mul(0.048)).add(width.mul(curl.cos()))
    plumeMat.positionNode = vec3(
      turn.cos().mul(r),
      turn.sin().mul(r).mul(0.52).add(width).add(curl.sin().mul(0.064)),
      turn.sin().mul(r).mul(0.82).sub(width.mul(curl.sin())),
    )
    const line = smoothstep(0.26, 0.5, abs(across))
    const thread = smoothstep(0.56, 1, across.mul(24).add(turn).sin())
    plumeMat.colorNode = mix(color('#1722aa'), color('#9fbcff'), line.mul(0.67).add(thread.mul(0.3)))
  }
  const plume = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 128, 4), plumeMat)
  scene.add(plume)

  // ── Satellite droplets: idle wobble only, trail the main drop ────
  const satGlass = new MeshTransmissionNodeMaterial({
    color: 0xffffff,
    transmission: 1,
    roughness: 0.03,
    ior: 1.33,
    thickness: 0.6,
    dispersion: 0.4,
    chromaticAberration: 0.012,
    attenuationColor: new THREE.Color('#D5DAFF'),
    attenuationDistance: 1.6,
    samples: 2,
  })
  {
    const seed = modelPosition.mul(0.7)
    const satRadial = (n: V3): F =>
      mx_noise_float(n.mul(1.8).add(seed).add(vec3(0, T.mul(0.35), 0))).mul(0.05)
    const s = softSurface(satRadial, vec3(0, 1, 0), float(0))
    satGlass.positionNode = s.position
    satGlass.normalNode = transformNormalToView(s.normal)
    satGlass.emissiveNode = windowLight(transformNormalToView(s.normal))
  }
  const satGeo = new THREE.SphereGeometry(1, 64, 48)
  const satellites = [
    { home: new THREE.Vector3(1.25, 0.95, -0.5), r: 0.3 },
    { home: new THREE.Vector3(-1.2, -0.7, 0.6), r: 0.2 },
    { home: new THREE.Vector3(0.55, -1.25, 1.1), r: 0.14 },
  ].map((s, i) => {
    const mesh = new THREE.Mesh(satGeo, satGlass)
    scene.add(mesh)
    return { ...s, mesh, pos: new THREE.Vector3(), vel: new THREE.Vector3(), phase: i * 2.1 }
  })

  // ── Post: TSL bloom → ink dissolve + vignette → three-blocks film ─
  const uDissolve = uniform(0)
  const uAspect = uniform(1)
  const pipeline = new THREE.RenderPipeline(renderer)
  const scenePass = pass(scene, camera)
  const sceneColor = scenePass.getTextureNode('output')
  const glow = bloom(sceneColor, 0.24, 0.35, 0.95)
  const graded = Fn(() => {
    const st = screenUV
    const base = sceneColor.rgb.add(glow.rgb).toVar()
    const d = length(st.sub(0.5).mul(vec2(1, 0.85)))
    base.mulAssign(mix(1, 0.9, smoothstep(0.4, 0.95, d)))
    // Ink rises from the bottom edge: a crisp, wet front whose raggedness
    // grows with scroll, a thin ultramarine bleed ahead of it, and a band of
    // pigment just inside. A sliver of ink always holds the bottom edge.
    const yb = float(1).sub(st.y)
    // Only the advancing edge needs four octaves of noise. Leave room
    // on either side for the noise envelope, bleed and pigment band.
    const width = uDissolve.mul(0.1).add(0.035)
    const e = yb.sub(uDissolve.mul(1.25).add(0.05)).toVar()
    If(abs(e).lessThan(width.mul(3).add(0.04)), () => {
      const n = mx_fractal_noise_float(vec3(st.x.mul(uAspect).mul(2.4), st.y.mul(2.4), T.mul(0.035)), 4, 2, 0.5)
      e.subAssign(n.mul(width))
    })
    const ink = float(1).sub(smoothstep(-0.002, 0.002, e))
    const bleed = float(1).sub(smoothstep(0, 0.018, e)).mul(float(1).sub(ink)).mul(0.22)
    const band = smoothstep(-0.03, -0.002, e).mul(ink)
    const inked = mix(color('#0E1024'), color('#2433E0'), band.mul(0.9))
    const bled = mix(base, color('#2433E0'), bleed)
    return vec4(mix(bled, inked, ink), 1)
  })()
  pipeline.outputNode = filmHD(graded, {
    intensityNode: uniform(0.2),
    grainScaleNode: uniform(1.7),
    grainSpeedNode: uniform(reducedMotion ? 0 : 10),
    scanlineIntensityNode: uniform(0),
  })

  // ── Layout ───────────────────────────────────────────────────────
  const home = new THREE.Vector3()
  let R = 1.45
  let halfW = 1
  let halfH = 1
  const layout = () => {
    const w = host.clientWidth
    const h = Math.max(1, host.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    uAspect.value = camera.aspect
    halfH = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * CAM_Z
    halfW = halfH * camera.aspect
    const dist = CAM_Z - BACKDROP_Z
    const bh = 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * dist * BACKDROP_OVERSCAN
    backdrop.scale.set(bh * camera.aspect, bh, 1)
    // Desktop: droplet sits right of the headline. Portrait: lower centre.
    const t = layoutBlend(camera.aspect)
    home.set(THREE.MathUtils.lerp(0, halfW * 0.48, t), THREE.MathUtils.lerp(-halfH * 0.55, 0.05, t), 0)
    R = THREE.MathUtils.lerp(Math.min(halfW * 0.5, halfH * 0.25), Math.min(halfH * 0.46, halfW * 0.28), t)
  }
  layout()

  // Before any input handler goes on the host: shaders a GPU cannot compile
  // leave the painted still, with no drag handlers for a droplet never drawn.
  try {
    await renderer.compileAsync(scene, camera)
    if (lost) throw new Error('Hero GPU context lost during setup')
  } catch (error) {
    releaseRenderer()
    throw error
  }

  // ── Physics state ────────────────────────────────────────────────
  const pos = home.clone()
  const vel = new THREE.Vector3()
  const target = home.clone()
  const axis = new THREE.Vector3(0, 1, 0)
  const stretch: Spring = { x: 0, v: 0 }
  const coreOff = new THREE.Vector3()
  const coreVel = new THREE.Vector3()
  const dents: Spring[] = Array.from({ length: SLOTS }, () => ({ x: 0, v: 0 }))
  const quads: Spring[] = Array.from({ length: SLOTS }, () => ({ x: 0, v: 0 }))
  const hover = { amp: 0, dir: new THREE.Vector3(0, 0, 1) }
  let nextSlot = 0

  const pointer = { ndc: new THREE.Vector2(0, 0), world: new THREE.Vector3(), inside: false }
  const parallax = new THREE.Vector2()
  let dragging: { pointerId: number; offset: THREE.Vector3; moved: number; dir: THREE.Vector3 } | null = null
  const raycaster = new THREE.Raycaster()
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)

  const updatePointer = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    pointer.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointer.ndc, camera)
    raycaster.ray.intersectPlane(plane, pointer.world)
    pointer.inside = true
  }
  const hitDroplet = (): THREE.Vector3 | null => {
    raycaster.setFromCamera(pointer.ndc, camera)
    const sphere = new THREE.Sphere(pos, R * 1.02)
    const hit = raycaster.ray.intersectSphere(sphere, new THREE.Vector3())
    return hit ? hit.sub(pos).normalize() : null
  }
  const poke = (dir: THREE.Vector3, strength: number) => {
    const k = nextSlot++ % SLOTS
    uSlot[k].value.set(dir.x, dir.y, dir.z, 0)
    dents[k].v -= 1.9 * strength
    quads[k].v += 1.1 * strength
  }

  const isControl = (t: EventTarget | null) =>
    t instanceof Element && Boolean(t.closest('a, button, input, textarea, select, [role="button"]'))

  const onMove = (e: PointerEvent) => {
    updatePointer(e)
    if (dragging && e.pointerId === dragging.pointerId) {
      dragging.moved += Math.abs(e.movementX) + Math.abs(e.movementY)
      return
    }
    if (!reducedMotion && e.pointerType === 'mouse') {
      host.style.cursor = hitDroplet() && !isControl(e.target) ? 'grab' : ''
    }
  }
  const onDown = (e: PointerEvent) => {
    if (reducedMotion || isControl(e.target) || e.button > 0) return
    updatePointer(e)
    const dir = hitDroplet()
    if (!dir) return
    if (e.pointerType === 'touch') {
      // Touch keeps native vertical scroll; a tap pokes instead of dragging.
      poke(dir, 0.9)
      return
    }
    e.preventDefault()
    dragging = { pointerId: e.pointerId, offset: pointer.world.clone().sub(pos), moved: 0, dir }
    host.setPointerCapture(e.pointerId)
    host.style.cursor = 'grabbing'
  }
  const onUp = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== dragging.pointerId) return
    if (dragging.moved < 6) poke(dragging.dir, 1)
    dragging = null
    host.style.cursor = ''
    if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId)
  }
  const onLeave = () => {
    pointer.inside = false
  }
  host.addEventListener('pointermove', onMove)
  host.addEventListener('pointerdown', onDown)
  host.addEventListener('pointerup', onUp)
  host.addEventListener('pointercancel', onUp)
  host.addEventListener('pointerleave', onLeave)

  // ── Frame ────────────────────────────────────────────────────────
  let last = performance.now()
  let clock = 0
  let firstFrame = true
  const tmp = new THREE.Vector3()
  const tmp2 = new THREE.Vector3()

  const step = (dt: number) => {
    clock += dt
    const rect = host.getBoundingClientRect()
    const progress = THREE.MathUtils.clamp(-rect.top / Math.max(1, rect.height), 0, 1)
    uDissolve.value = progress

    // Target: home + idle drift + scroll lift (+ drag).
    if (dragging) {
      target.copy(pointer.world).sub(dragging.offset)
      target.x = THREE.MathUtils.clamp(target.x, -halfW * 0.95, halfW * 0.95)
      target.y = THREE.MathUtils.clamp(target.y, -halfH * 0.95, halfH * 0.95)
    } else {
      target.copy(home)
      if (!reducedMotion) {
        target.x += Math.sin(clock * 0.31) * 0.07 + parallax.x * 0.18
        target.y += Math.sin(clock * 0.43 + 1.2) * 0.09 + parallax.y * 0.12
      }
      target.y += progress * halfH * 0.85
    }

    const sub = 3
    const h = dt / sub
    for (let i = 0; i < sub; i++) {
      // Centre of mass: underdamped spring toward target.
      tmp.copy(target).sub(pos).multiplyScalar(dragging ? 90 : 38).addScaledVector(vel, dragging ? -13 : -6.5)
      vel.addScaledVector(tmp, h)
      pos.addScaledVector(vel, h)

      // Stretch tracks speed through an underdamped spring: the drop
      // elongates while it travels and squashes, then jiggles, when it stops.
      const speed = vel.length()
      if (speed > 0.08) axis.lerp(tmp2.copy(vel).divideScalar(speed), 1 - Math.exp(-h * 12)).normalize()
      stretch.v += (62 * (Math.min(speed * 0.075, 0.34) - stretch.x) - 4.2 * stretch.v) * h
      stretch.x += stretch.v * h

      // Ink core sloshes against the glass, opposite the acceleration.
      coreVel.addScaledVector(coreOff, -26 * h).addScaledVector(coreVel, -3.2 * h).addScaledVector(tmp, -0.75 * h)
      coreOff.addScaledVector(coreVel, h)

      for (let k = 0; k < SLOTS; k++) {
        const d = dents[k]
        d.v += (-95 * d.x - 7.5 * d.v) * h
        d.x += d.v * h
        const q = quads[k]
        q.v += (-48 * q.x - 2.6 * q.v) * h
        q.x += q.v * h
      }
    }
    uStretchDir.value.copy(axis)
    uStretch.value = THREE.MathUtils.clamp(stretch.x, -0.24, 0.38)
    for (let k = 0; k < SLOTS; k++) {
      uSlot[k].value.w = THREE.MathUtils.clamp(dents[k].x * 0.16, -0.32, 0.32)
    }
    uQuad.value.set(
      THREE.MathUtils.clamp(quads[0].x * 0.07, -0.16, 0.16),
      THREE.MathUtils.clamp(quads[1].x * 0.07, -0.16, 0.16),
      THREE.MathUtils.clamp(quads[2].x * 0.07, -0.16, 0.16),
      THREE.MathUtils.clamp(quads[3].x * 0.07, -0.16, 0.16),
    )

    // Hover: lean toward the pointer when it is near.
    const near = pointer.inside && !dragging && pointer.world.distanceTo(pos) < R * 1.6
    hover.amp = THREE.MathUtils.lerp(hover.amp, near && !reducedMotion ? 0.07 : 0, 1 - Math.exp(-dt * 6))
    if (near) hover.dir.copy(pointer.world).sub(pos).setZ(R * 0.9).normalize()
    uHover.value.set(hover.dir.x, hover.dir.y, hover.dir.z, hover.amp)

    droplet.position.copy(pos)
    droplet.scale.setScalar(R)
    const projection = (CAM_Z - BACKDROP_Z) / (CAM_Z - pos.z)
    footprint.value.set(pos.x * projection, pos.y * projection, 1 / (R * projection), uStretch.value)
    const coreR = R * 0.325
    coreOff.clampLength(0, R * 0.42)
    core.position.copy(pos).add(coreOff).setZ(pos.z - R * 0.08)
    core.scale.setScalar(coreR)
    // The outer fold lags behind the heavier drop as the core sloshes.
    plume.position.copy(pos).addScaledVector(coreOff, 0.52)
    plume.scale.setScalar(R * 0.86)
    plume.rotation.z = 0.53 + coreOff.y * 0.26
    if (!reducedMotion) core.rotation.y = clock * 0.12

    for (const sat of satellites) {
      tmp.copy(pos).addScaledVector(sat.home, R)
      tmp.x += Math.sin(clock * 0.5 + sat.phase) * 0.12
      tmp.y += Math.cos(clock * 0.37 + sat.phase) * 0.14
      sat.vel.addScaledVector(tmp.sub(sat.pos), 9 * dt).multiplyScalar(Math.exp(-dt * 2.6))
      sat.pos.addScaledVector(sat.vel, dt)
      sat.mesh.position.copy(sat.pos)
      sat.mesh.scale.setScalar(sat.r * R)
    }

    // Parallax + raking light follow the pointer.
    const px = pointer.inside ? pointer.ndc.x : 0
    const py = pointer.inside ? pointer.ndc.y : 0
    const ease = 1 - Math.exp(-dt * 2.5)
    parallax.x += (px - parallax.x) * ease
    parallax.y += (py - parallax.y) * ease
    camera.position.set(parallax.x * 0.28, parallax.y * 0.18, CAM_Z - progress * 0.8)
    camera.lookAt(0, progress * 0.6, 0)
    uLight.value.set(-0.55 + parallax.x * 0.35, 0.6 + parallax.y * 0.3, 0.6).normalize()
  }

  for (const sat of satellites) sat.pos.copy(home).addScaledVector(sat.home, R)

  const queue = (renderer.backend as { device?: GPUDevice }).device?.queue
  const pressure = new QueuePressure(queue)
  const intervals: number[] = []
  let windowMs = 0
  let spare = 0
  const frame = () => {
    const now = performance.now()
    const elapsed = now - last
    const dt = Math.min(1 / 30, elapsed / 1000)
    last = now
    step(reducedMotion ? 0 : dt)
    pipeline.render()
    if (queue && !reducedMotion && ceiling > 1 && !firstFrame && elapsed > 0) {
      pressure.sample()
      intervals.push(elapsed)
      // A stalled display still needs relief. Limit the weight of a
      // single hitch, keeping at least 15 samples in a slow window.
      windowMs += Math.min(elapsed, 100)
      if (windowMs >= 1500 || intervals.length >= 90) {
        const ms = intervals.sort((a, b) => a - b)[intervals.length >> 1]
        intervals.length = 0
        windowMs = 0
        const busy = pressure.median()
        spare = busy > 0 && busy < 7 && ms < 18 ? spare + 1 : 0
        const current = renderer.getPixelRatio()
        const next = heroDensity(current, ceiling, ms, busy, spare)
        if (next !== current) {
          spare = 0
          pressure.reset()
          renderer.setPixelRatio(next)
        }
      }
    }
    if (firstFrame) {
      firstFrame = false
      onFirstFrame()
    }
  }

  // Only run while the hero is on screen and the tab is visible.
  let onScreen = true
  let running = false
  const sync = () => {
    const want = onScreen && document.visibilityState === 'visible' && !reducedMotion
    if (want === running) return
    running = want
    windowMs = 0
    intervals.length = 0
    spare = 0
    pressure.reset()
    last = performance.now()
    renderer.setAnimationLoop(want ? frame : null)
  }
  const io = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting
    sync()
  })
  io.observe(host)
  document.addEventListener('visibilitychange', sync)

  // Reduced motion: render on demand (first frame, resize, scroll).
  const renderOnce = () => {
    if (reducedMotion && onScreen) frame()
  }
  window.addEventListener('scroll', renderOnce, { passive: true })

  const ro = new ResizeObserver(() => {
    layout()
    renderOnce()
  })
  ro.observe(host)

  frame()
  sync()

  return {
    dispose() {
      renderer.setAnimationLoop(null)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('scroll', renderOnce)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('pointerup', onUp)
      host.removeEventListener('pointercancel', onUp)
      host.removeEventListener('pointerleave', onLeave)
      host.style.cursor = ''
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose()
      })
      for (const m of [backdropMat, glass, coreMat, plumeMat, satGlass]) m.dispose()
      for (const t of [colorTex, normalTex, env]) t.dispose()
      pipeline.dispose()
      releaseRenderer()
    },
  }
}
