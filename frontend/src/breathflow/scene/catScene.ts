/**
 * BreathFlow's breath companion: a watercolour cat that breathes with you,
 * painted in the technique's pigments on cotton paper. Body and head are
 * shape-matching jellies (src/three/jelly.ts); ears, paws and the tail ride
 * them with `attach`. The face (eyes, nose, mouth, whiskers, blush) is painted
 * in rest space so it follows every wobble.
 *
 *  - inhale: the chest swells and lifts the head, ears perk, eyes widen and
 *    the whiskers rise; the tail curls up.
 *  - hold (full): cheeks puff, everything goes still apart from a tiny shiver.
 *  - exhale: a long, soft sigh with the eyes closed (‿), shoulders and ears
 *    drop, and the tail sways slowly.
 *  - hold (empty): eyes closed in a contented squint.
 *  - idle: blinks, ear twitches, a lazy tail swish. Poke for a giggle.
 *  - drag (mouse or touch): the body goes loose and stretches after the
 *    finger, then boings home, wobbles and squashes on the paper.
 *  - yarn (Home and session setup only): a ball of yarn rests beside the
 *    cat. Toss, bat or drag it: it bounces off the paper, the cat and the
 *    edges of the picture (`bodyImpulse` in src/three/physics.ts), the cat
 *    turns to watch it and flinches when hit, the exhale nudges it away and
 *    a hollow in the paper rolls it back.
 *
 * Easter egg: five quick taps and the cat pops (in a paint splash) into a
 * pink puffball who puffs up hugely on the inhale, floats on the hold, and
 * blows little clouds of air on the exhale. Five more taps bring the cat back.
 *
 * Everything is TSL and painted as watercolour: the scene pass stores
 * pigment (absorbance, plus how much of it is ink), not colour, and one
 * composite lays it and the washes (blooms, the pool under the cat, flicked
 * splatter) on the page's own paper (paper.ts): pigment granulates into the
 * paper's valleys, layers glaze multiplicatively, and the tooth shows through
 * thin paint but not thick. By day that is Beer–Lambert over warm paper; by
 * night the same pigment glows in its own hue on ink-blue paper. On WebGPU
 * the main bloom is wet paint (bloomSim.ts); on WebGL2, under reduced motion
 * or once frames fall behind (before the stage lowers the pixel ratio), it is
 * drawn dried.
 */
import * as THREE from 'three/webgpu'
import {
  Fn,
  If,
  abs,
  atan,
  attribute,
  clamp,
  color,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  log,
  max,
  min,
  mix,
  modelViewMatrix,
  normalLocal,
  normalView,
  normalViewGeometry,
  normalWorld,
  normalize,
  pass,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  rtt,
  saturate,
  screenUV,
  select,
  sin,
  cos,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { Node } from 'three/webgpu'
import { KNOTS, YarnThread } from './yarnThread'
import { Jelly, icosphere, type Vec3 } from '@/three/jelly'
import { jellyGeometry, syncJellyGeometry } from '@/three/jellyMesh'
import { bindJellyPointer, type JellyPointer } from '@/three/jellyPointer'
import { bodyImpulse } from '@/three/physics'
import { createStage, type Stage } from '@/three/stage'
import { watchContextLoss } from './contextLoss'
import type { Pigment } from '../pigments'
import type { BreathSample } from './breathDrive'
import { SPLATTER_EXTENT, noiseTexture, splatterTexture } from './paintTextures'
import { PAPER_LIGHT_TINT, PAPER_TILE, paperTexture } from './paper'
import { SIM_K, createBloomSim, type BloomSim } from './bloomSim'

type F = Node<'float'>
type V2 = Node<'vec2'>
type V3 = Node<'vec3'>
type V4 = Node<'vec4'>

export type BloomMode = 'play' | 'calm'

export type BloomSceneOptions = {
  canvas: HTMLCanvasElement
  /** Sizes the canvas; the loop pauses while it is off screen. */
  host: HTMLElement
  /** The cat sits at this element's centre, sized to fit inside it. */
  anchor: HTMLElement
  /** The page's header band, if any: the washes stay below it. */
  ceiling: HTMLElement | null
  /** Receives drag/poke in play mode. */
  pointerHost: HTMLElement
  mode: BloomMode
  reducedMotion: boolean
  night: boolean
  pigment: Pigment
  /** Edge vignette (full-screen session only; the hero blends into the page). */
  vignette: boolean
  /** Nothing of the page is drawn over the canvas (full-screen session), so the scene lights the paper's tooth itself. */
  ownPaper: boolean
  /** The session's progress stroke, brushed on the paper round the cat: a ring per phase, or a box traced once per cycle. */
  stroke: 'ring' | 'box' | null
  read: () => BreathSample
  onFirstFrame: () => void
  /** The GPU device or WebGL context went away; the scene can no longer draw. Fires at most once. */
  onLost: () => void
}

/** The page-owned part of the scene: where it sits and what drives it. */
export type BloomTarget = Pick<BloomSceneOptions, 'host' | 'anchor' | 'ceiling' | 'pointerHost' | 'mode' | 'vignette' | 'ownPaper' | 'stroke' | 'read' | 'onFirstFrame'>

export type BloomScene = {
  /** Move onto another page's host and anchor, keeping the compiled GPU pipeline. */
  attach(target: BloomTarget): void
  /** Stop drawing and drop listeners; the scene waits to be attached again. */
  detach(): void
  setPigment(pigment: Pigment): void
  setNight(night: boolean): void
  /** A gentle press at a client point (session tap). Counts toward the easter egg. */
  poke(clientX: number, clientY: number): void
  requestRender(): void
  dispose(): void
}

type Form = 'cat' | 'puff'
/** Survives remounts, so a puffball on Home is still a puffball in the session. */
let form: Form = 'cat'
const EGG_TAPS = 5
const EGG_WINDOW = 2.5
/** How far the washes reach from the cat at the widest breath, in bloom radii: the breath bloom's wobbliest edge, to either side (the pale glaze reaches about as far left) and above. */
const WASH_REACH = { left: 2.62, right: 2.62, up: 2.45 }
/** Bare paper kept between the washes and the picture's edge or the page's header (CSS px). */
const WASH_MARGIN = 16
/**
 * The breath bloom's radius over its resting one: smallest as an exhale
 * ends, largest at an inhale's peak. The paper keeps a stain as far as
 * `rest` between breaths.
 */
const BREATH_SPREAD = { low: 0.55, high: 1.2, rest: 0.7 }
/**
 * Where the picture has room to the sides (a header above, paper either
 * side), the breath bloom also widens past its resting stain, up to this much
 * wider than tall at an inhale's peak: the chest filling sideways.
 */
const BREATH_WIDEN = 0.35
/**
 * Where the picture has room above instead (a tall screen: paper over the
 * cat, none to spare at the sides), the breath bloom grows taller, upward, up
 * to this much taller than wide at an inhale's peak; its foot stays put, clear
 * of the phase word below.
 */
const BREATH_RISE = 0.35
/** The breath bloom's own reach to either side at the widest breath, in bloom radii (its wobbliest edge). */
const MAIN_REACH = 2.75
const spreadAt = (breath: number) => BREATH_SPREAD.low + (BREATH_SPREAD.high - BREATH_SPREAD.low) * breath

const FOV = 30
const CAM_Z = 10
const PAPER_DAY = '#F7F1E6'
const PAPER_NIGHT = '#10161F'

// Unit layout (1 = cat unit; the whole cat spans about -1.1 … 1.2).
const BODY_Y = -0.6
const HEAD_Y = 0.33
const PUFF_Y = -0.12
// The yarn ball (play mode only): its radius, and where it rests beside the cat.
const YARN_R = 0.19
const YARN_X = -1.02
/** In front of the cat, so it never cuts into the tail or paws. */
const YARN_Z = 0.3

const PAINT = {
  /** Glazes the light brings into the shadows: the floor's warm bounce, a cool core. */
  ochre: '#D9A24E',
  ultra: '#4256A8',
  iris: '#D9A13B',
  nose: '#D9707F',
  earInner: '#E69AA6',
  blush: '#E9737F',
  mouth: '#5A2232',
  puffMass: '#F28AB0',
  puffGlaze: '#FDBDD2',
  puffFeet: '#DA1F4A',
  puffEye: '#15112C',
  puffEyeLow: '#2F5BE8',
  puffBlush: '#F2507C',
  air: '#9CC3E6',
  moonGlint: '#F1F4FF',
}

type Face = {
  open: number // eye opening (0 shut … 1.2 wide)
  lid: number // shut-eye arc: +1 relaxed ‿, -1 happy ∩
  squint: number // shut eyes squeezed into > < (puffball)
  pupil: number // pupil width
  mouth: number // open mouth
  blush: number
  whisker: number // radians up
  ear: number // perk (+) / droop (−)
  puff: number // cheek puff
}
const face = (f: Partial<Face>): Face => ({ open: 1, lid: -1, squint: 0, pupil: 0.35, mouth: 0, blush: 0.2, whisker: 0, ear: 0, puff: 0, ...f })

/** Hex → linear RGB as a vec3 uniform value. */
function rgb(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex)
  return new THREE.Vector3(c.r, c.g, c.b)
}

/**
 * A colour's absorbance (Beer–Lambert, −ln of each channel): the colour is
 * the pigment at density 1, and layers of paint add their absorbance, so
 * overlaps darken and shift hue the way glazes do.
 */
function absorbance(c: THREE.Vector3, into = new THREE.Vector3()): THREE.Vector3 {
  return into.set(-Math.log(Math.max(c.x, 0.002)), -Math.log(Math.max(c.y, 0.002)), -Math.log(Math.max(c.z, 0.002)))
}
const absorb = (hex: string) => vec3(...absorbance(rgb(hex)).toArray()) as unknown as Node<'vec3'>
/** The fixed paints as absorbance. */
const A = Object.fromEntries(Object.entries(PAINT).map(([k, hex]) => [k, absorb(hex)])) as Record<keyof typeof PAINT, Node<'vec3'>>

const smooth01 = (x: number) => Math.min(1, Math.max(0, x))
const aaStep = (d: F, aa = 0.007) => float(1).sub(smoothstep(-aa, aa, d))
/** 1 where `d` < 0, with an edge about 1.5 px wide at any size. */
const crisp = (d: F) => {
  const w = fwidth(d).mul(0.75).max(1e-5)
  return float(1).sub(smoothstep(w.negate(), w, d))
}
const LIGHT = normalize(vec3(-0.45, 0.72, 0.53))
/** Moonlight from behind, upper right (view space), for the night rim. */
const RIM_DIR = normalize(vec3(0.7, 0.45, -0.55))

function shape(detail: number, fn: (x: number, y: number, z: number) => Vec3): { positions: Float32Array; index: Uint32Array } {
  const { positions, index } = icosphere(1, detail)
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = fn(positions[i], positions[i + 1], positions[i + 2])
    positions[i] = x
    positions[i + 1] = y
    positions[i + 2] = z
  }
  return { positions, index }
}

// Sitting cat: a pear, wider and flat at the base.
const catBody = (x: number, y: number, z: number): Vec3 => {
  const low = Math.pow((1 - y) / 2, 1.4)
  let ny = y * 0.62
  if (ny < -0.48) ny = -0.48 + (ny + 0.48) * 0.3
  return [x * 0.53 * (1 + 0.34 * low), ny, z * 0.5 * (1 + 0.28 * low)]
}
// Head: wide, with fuller cheeks low down.
const catHead = (x: number, y: number, z: number): Vec3 => [x * 0.6 * (1 + 0.12 * Math.max(0, -y)), y * 0.5, z * 0.5]
const puffBody = (x: number, y: number, z: number): Vec3 => [x * 0.9, y * 0.86, z * 0.88]

export async function createBloomScene(opts: BloomSceneOptions): Promise<BloomScene> {
  const { canvas, host, reducedMotion } = opts
  // The wet bloom is the scene's one optional effect: when frames fall
  // behind, a slow device drops it before it gives up any sharpness.
  let shed = () => false
  const stage = await createStage({ canvas, host, reducedMotion, maxDpr: 2, shed: () => shed() })
  const stopWatching = watchContextLoss(stage.renderer.backend, canvas, opts.onLost)
  try {
    const scene = await buildScene(opts, stage, (fn) => {
      shed = fn
    })
    return {
      ...scene,
      dispose() {
        // Destroying the device settles `device.lost`; that is not a loss.
        stopWatching()
        scene.dispose()
      },
    }
  } catch (error) {
    stopWatching()
    stage.dispose()
    throw error
  }
}

async function buildScene(opts: BloomSceneOptions, stage: Stage, onShed: (drop: () => boolean) => void): Promise<BloomScene> {
  const { reducedMotion } = opts
  let { host, anchor, ceiling, pointerHost, mode, read, onFirstFrame } = opts
  const { renderer } = stage
  const T = stage.time as F
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100)
  camera.position.set(0, 0, CAM_Z)
  // The scene pass holds pigment (absorbance), not colour: bare paper is none.
  renderer.setClearColor(0x000000, 0)

  // ── Uniforms ─────────────────────────────────────────────────────
  const massColor = rgb(opts.pigment.mass)
  const glazeColor = rgb(opts.pigment.glaze)
  /** The technique's pigments as absorbance: a wash of density d lets colour^d through. */
  const uAMass = uniform(absorbance(massColor))
  const uAGlaze = uniform(absorbance(glazeColor))
  const uNight = uniform(opts.night ? 1 : 0)
  const uBreath = uniform(0.5)
  const uAspect = uniform(1)
  /** Cat centre in screen UV (y down) and its bloom radius in UV-height units. */
  const uCentre = uniform(new THREE.Vector2(0.5, 0.5))
  const uRadius = uniform(0.2)
  /** One cat unit in UV-height units (for the pool under it). */
  const uUnitUV = uniform(0.2)
  /** World units per cat unit. */
  const uUnit = uniform(1)
  const uHull = uniform(0.02)
  const uDrop = uniform(new THREE.Vector2(0.5, 0.5))
  const uDropAge = uniform(1)
  const uDropSize = uniform(1)
  const uVignette = uniform(opts.vignette ? 1 : 0)
  // Face (shared by both forms; only one is on screen at a time).
  const uOpen = uniform(1)
  const uLid = uniform(-1)
  const uPupil = uniform(0.35)
  const uMouth = uniform(0)
  const uBlush = uniform(0.2)
  const uWhisker = uniform(0)
  const uBend = uniform(0)
  let whiskerTip = 0
  const uSquint = uniform(0)
  /** The pool under the cat: x in screen UV, and how far the body is lifted (cat units). */
  const uShadowX = uniform(0.5)
  const uLift = uniform(0)
  /** The yarn ball's pool: x in screen UV, lift in cat units, and 0 when there is no ball. */
  const uYarn = uniform(new THREE.Vector3(0.5, 0, 0))
  /** The canvas in CSS px, and where its top-left sits on the page's paper (CSS px). */
  const uPx = uniform(new THREE.Vector2(1, 1))
  const uPaperAt = uniform(new THREE.Vector2(0, 0))
  /** 1 where the page's `.bf-paper` is not drawn over the canvas, so the scene lights the tooth itself. */
  const uOwnPaper = uniform(opts.ownPaper ? 1 : 0)
  /** Bodies that shade their neighbours (world centre, radius), and the paper's height (world y). */
  const uBodyS = uniform(new THREE.Vector4(0, 0, 0, 1))
  const uHeadS = uniform(new THREE.Vector4(0, 10, 0, 0.01))
  const uFloorY = uniform(0)
  /** Screen UV y of the header band's lower edge: no paint above it. */
  const uCeiling = uniform(-1)
  /** How much wider than tall the breath bloom grows at an inhale's peak (0 where the sides have no room). */
  const uWiden = uniform(0)
  /** How much taller than wide it grows, upward (0 where there is no room above). */
  const uRise = uniform(0)
  /** The progress stroke: kind (0 none, 1 ring, 2 box), how far round it is (0…1), and one unit of the anchor's 200-unit box (UV height). */
  const uStroke = uniform(new THREE.Vector3(0, 0, 0.002))
  let strokeKind = opts.stroke === 'ring' ? 1 : opts.stroke === 'box' ? 2 : 0
  const paperDay = uniform(rgb(PAPER_DAY))
  const paperNight = uniform(rgb(PAPER_NIGHT))

  const noiseTex = noiseTexture()
  const splatterTex = splatterTexture()
  const paperTex = await paperTexture(Math.min(2, window.devicePixelRatio || 1))
  const noise = (uv: V2) => texture(noiseTex, uv)
  /** The page's paper under a screen point: R lit tooth, G fine height, B broad height. */
  const paperAt = (st: V2) => texture(paperTex, st.mul(uPx).add(uPaperAt).div(PAPER_TILE))
  /** Line pigment: the technique's masstone, deepened, so every technique draws in its own dark. */
  const aInk = uAMass.mul(1.05).add(0.6) as V3

  // ── The paper and the washes on it ───────────────────────────────
  /**
   * Washes behind the cat, each dried its own way. The first is the breath
   * bloom: it alone follows the breath (and is wet paint on WebGPU); the rest
   * dried long ago. None straight below the cat, where the session's
   * instructions sit.
   */
  type Bloom = {
    /** Centre from the cat (bloom radii, y down), and radius. */
    at: [number, number]
    size: number
    load: number
    pigment: 'mass' | 'glaze'
    /** The side the water pooled on as it dried (radians, y down): the tide line is heavy there and the edge feathers opposite. */
    heavy: number
    /** How soft the feathered side is (edge width, in radii). */
    feather: number
    /** A broken back-run partway in, where a second wetting stopped. */
    backRun: number
    /** How far the drop ran before it dried: drawn out toward `heavy`, fuller at that end, and out of round. */
    run?: number
  }
  const BLOOMS: Bloom[] = [
    { at: [0.05, 0.12], size: 1.7, load: 0.34, pigment: 'mass', heavy: 0, feather: 0.035, backRun: 0 },
    // Large and pale, upper left, glazed over the breath bloom's edge.
    { at: [-1.3, -0.78], size: 0.98, load: 0.3, pigment: 'glaze', heavy: -2.5, feather: 0.2, backRun: 0.3 },
    // A small, loaded drop to the right and low that ran a little before it
    // dried: dark tide, crisp all round.
    { at: [1.72, 0.28], size: 0.5, load: 0.42, pigment: 'mass', heavy: 0.9, feather: 0.06, backRun: 0, run: 0.35 },
    // A soft puddle lower left, nearly feathered away.
    { at: [-1.42, 1.12], size: 0.42, load: 0.26, pigment: 'glaze', heavy: 2.3, feather: 0.28, backRun: 0 },
  ]
  /** Scallops along a pool's edge. */
  const lobes2 = (p: V2) => noise(p.mul(2.2)).a.mul(0.12)
  const spread = uBreath.mul(BREATH_SPREAD.high - BREATH_SPREAD.low).add(BREATH_SPREAD.low) as F
  const drift = vec2(T.mul(0.0031), T.mul(-0.0023))
  /** Bloom centres on the paper (aspect-corrected screen space). */
  const bloomAt = (i: number) => vec2(uCentre.x.mul(uAspect), uCentre.y).add(vec2(...BLOOMS[i].at).mul(uRadius))
  /** Wobble of the wet edges at a screen point (−1…1), shared by every bloom drawn there. */
  const edgeNoise = new WeakMap<V2, { coarse: F; fine: F }>()
  const wobble = (p: V2) => {
    let n = edgeNoise.get(p)
    if (!n) {
      n = {
        coarse: noise(p.mul(0.55).add(drift)).r.mul(2).sub(1),
        fine: noise(p.mul(1.6).sub(drift.mul(1.3)).add(0.37)).g.mul(2).sub(1),
      }
      edgeNoise.set(p, n)
    }
    return n
  }
  /** Edge distance of bloom `i` at screen point `p` (below 1 inside); `rel` is the point in the bloom's radii. The breath bloom spreads by `s`. */
  /** The breath bloom's width and height over its round shape at a spread: round up to the resting stain, wider (or taller) past it. */
  const stretchAt = (s: F) => vec2(uWiden, uRise).mul(smoothstep(BREATH_SPREAD.rest, BREATH_SPREAD.high, s)).add(1)
  /** The breath bloom's centre at a spread: as it grows taller it rises, so its wobbliest edge below stays where it was. */
  const mainAt = (s: F) => bloomAt(0).sub(vec2(0, stretchAt(s).y.sub(1).mul(s).mul(uRadius).mul(BLOOMS[0].size * 1.3)))
  const bloomEdge = (p: V2, i: number, s: F = spread) => {
    const { size } = BLOOMS[i]
    const { coarse, fine } = wobble(p)
    const rel = i === 0 ? p.sub(mainAt(s)).div(uRadius.mul(size).mul(s).mul(stretchAt(s))) : p.sub(bloomAt(i)).div(uRadius.mul(size))
    // Cauliflower: where the water ran on into damp paint, the edge breaks
    // into rounded lobes with cusps between them.
    const lobes = noise(rel.mul(0.5).add(i * 0.31)).a
    const { run = 0, heavy } = BLOOMS[i]
    if (!run) return { d: length(rel).add(coarse.mul(0.2)).add(fine.mul(0.06)).add(lobes.mul(0.08)), coarse, rel }
    // A drop that ran: drawn out along `heavy`, fuller at that end, with a
    // broad bulge that takes it out of round (too small for the screen's
    // wobble to do that).
    const h = vec2(Math.cos(heavy), Math.sin(heavy))
    const side = vec2(Math.sin(heavy), -Math.cos(heavy))
    const along = dot(rel, h).div(1 + run)
    const across = dot(rel, side).div(along.mul(run).add(1))
    const ran = h.mul(along).add(side.mul(across)) as V2
    const bulge = noise(rel.mul(0.3).add(i * 0.53)).r.sub(0.5).mul(run * 0.6)
    return { d: length(ran).add(coarse.mul(0.2)).add(fine.mul(0.06)).add(lobes.mul(0.08)).add(bulge), coarse, rel: ran }
  }
  /**
   * A bloom as it dried on its own: a paler middle, pigment carried to a
   * drying rim that is heavy where the water pooled and feathers out on the
   * other side, and (for some) a broken back-run where a second wetting
   * stopped.
   */
  const driedBloom = (p: V2, i: number, s: F = spread) => {
    const { heavy, feather, backRun, load } = BLOOMS[i]
    const { d, coarse, rel } = bloomEdge(p, i, s)
    // Around the rim, slowly: 1 where the water pooled, 0 opposite.
    const around = noise(rel.mul(0.3).add(i * 0.43)).g.sub(0.5)
    const pooled = smoothstep(-0.55, 0.75, dot(rel.div(max(length(rel), 1e-3)), vec2(Math.cos(heavy), Math.sin(heavy))).add(around.mul(0.9)).add(coarse.mul(0.25)))
    const soft = mix(float(feather), float(0.03), pooled)
    const inside = float(1).sub(smoothstep(float(1).sub(soft), soft.mul(0.25).add(1), d))
    const body = smoothstep(0.1, 0.95, d).mul(0.2).add(0.3).mul(pooled.mul(0.35).add(0.8))
    const tide = smoothstep(float(0.8), float(0.985), d).mul(float(1).sub(smoothstep(0.985, 1.0, d))).mul(mix(0.12, 1.15, pooled.mul(pooled)))
    let density: F = body.mul(inside).add(tide)
    if (backRun > 0) {
      const r2 = around.mul(0.2).add(0.6)
      const ring = smoothstep(r2.sub(0.07), r2, d).mul(float(1).sub(smoothstep(r2, r2.add(0.02), d)))
      // Only in arcs: the second wetting reached some of the way round.
      density = density.add(ring.mul(smoothstep(0.02, 0.2, around.add(coarse.mul(0.1)))).mul(backRun))
    }
    return density.mul(load)
  }
  /** The main bloom's scale: its centre and resting radius on the paper. */
  const mainR = uRadius.mul(BLOOMS[0].size)
  /**
   * The simulation's grid is as much wider (or taller) as the bloom can grow,
   * so it holds the widest breath; grown taller, it reaches further up, its
   * foot where it was.
   */
  const mainScale = vec2(uWiden.add(1), uRise.add(1)).mul(mainR)
  const gridAt = bloomAt(0).sub(vec2(0, uRise.mul(mainR).mul(SIM_K)))
  const toMain = (p: V2) => p.sub(gridAt).div(mainScale)
  /** The main bloom as wet paint (WebGPU), or null while it is drawn dried (WebGL2, reduced motion, a struggling GPU). */
  let sim: BloomSim | null = null
  /**
   * Pigment densities on the paper at a screen point: x the masstone, y the
   * glaze, z pigment pooled in shade (the cat's and the ball's), each before
   * the paper's granulation; w how wet it still is. `lead` (0…1) is where
   * the paint is fresh (the wet front, pigment still in the water): by
   * moonlight that glows brighter than the dried washes, though never as
   * bright as the cat.
   */
  const washes = (st: V2, tooth: F, wet: BloomSim | null, reserve: F): { paint: V4; lead: F } => {
    const p = vec2(st.x.mul(uAspect), st.y)
    const c = vec2(uCentre.x.mul(uAspect), uCentre.y)
    const { fine } = wobble(p)
    let dm: F = float(0)
    let dg: F = float(0)
    let water: F = float(0)
    let lead: F = float(0)
    BLOOMS.forEach(({ pigment }, i) => {
      if (i === 0 && wet) return
      const density = driedBloom(p, i)
      if (pigment === 'mass') dm = dm.add(density)
      else dg = dg.add(density)
    })
    if (wet) {
      // The main bloom's wet front is drawn exactly where the breath has it;
      // everywhere, the simulation's pigment: still suspended (darker while
      // wet, gathering at the front) and already dried into the paper. Paint
      // the front has drawn back from is still on the paper, drying.
      //
      // The grid's cells are a few pixels wide, and where the drying rim
      // piled up in the last of them the stain would step along the cells.
      // So the stain's outer edge is the reach's contour (smooth between
      // cells, and caught a little on the paper's tooth), and within a few
      // cells of it the paint is read from just inside.
      const q0 = toMain(p)
      const reach = wet.reach(q0).add(tooth.mul(0.004))
      const de = float(0.985).sub(reach)
      const aa = fwidth(reach).max(1e-4)
      const stained = smoothstep(aa.negate(), aa, de)
      const inward = float(1).sub(smoothstep(0.0, 0.03, de)).mul(wet.cell * 3)
      const q = q0.mul(float(1).sub(inward.div(max(length(q0), 0.05))))
      const edge = bloomEdge(p, 0).d
      const inside = float(1).sub(smoothstep(0.965, 1.0, edge))
      const w = wet.wet(q).mul(stained)
      const dry = wet.dry(q).mul(stained)
      water = w.x
      // Wet paint reads darker, and gathers into a thin line at the front.
      const front = smoothstep(0.93, 0.995, edge).mul(inside).mul(0.8)
      const darker = water.mul(0.3).add(1).add(front)
      // Dried paint darkens where it stopped: wherever a stain stands above
      // its surroundings (the inside of its edge, a tide line's crest), the
      // drying rim held more pigment.
      const around = wet.dryAround(q)
      const rise = max(dry.xy.sub(around.xy), vec2(0))
      const rim = rise.mul(1.6).div(rise.mul(2).add(1))
      // Breath over breath the paint builds up, but a glaze over a dried
      // glaze darkens less each time: the paper keeps its resting stain (zw)
      // and what the breaths added on top of it saturates.
      const extra = dry.xy.sub(dry.zw)
      const stain = dry.zw.add(extra.div(max(extra, vec2(0)).mul(1.2).add(1)))
      // The tide line: the stain's own edge, darker by what the wash carried there.
      const tide = float(1).sub(smoothstep(0.0, 0.035, de)).mul(stained).mul(stain.add(w.yz))
      // By moonlight pigment glows, so its drying lines would ring the cat
      // in bright ripples: there they hardly show.
      const lines = rim.add(tide).mul(mix(1, 0.15, uNight))
      dm = dm.add(stain.x).add(w.y.mul(darker)).add(lines.x)
      dg = dg.add(stain.y).add(w.z.mul(darker)).add(lines.y)
      const fresh = w.y.add(w.z)
      lead = saturate(front.add(fresh.div(fresh.add(stain.x).add(stain.y).add(0.05)).mul(0.35)))
    }

    // Pigment pooled under the cat: darkest where it touches the paper, drying
    // to a rim, thrown a little right (the key light is upper left). It
    // follows a dragged body, spreading and fading as it's lifted.
    const spreadUp = uLift.mul(0.5).add(1)
    const fade = float(1).div(uLift.mul(2.2).add(1))
    const sc = vec2(uShadowX.mul(uAspect).add(uUnitUV.mul(0.1)), c.y.add(uUnitUV.mul(1.05)))
    const e = length(p.sub(sc).div(vec2(uUnitUV.mul(0.92), uUnitUV.mul(0.17)).mul(spreadUp))).add(fine.mul(0.1)).add(lobes2(p))
    const pool = float(1).sub(smoothstep(0.6, 1, e)).mul(0.5).add(smoothstep(0.8, 0.97, e).mul(float(1).sub(smoothstep(0.97, 1.02, e))).mul(0.35))
    const ce = length(p.sub(sc.sub(vec2(uUnitUV.mul(0.08), uUnitUV.mul(0.035)))).div(vec2(uUnitUV.mul(0.6), uUnitUV.mul(0.07)).mul(spreadUp)))
    const contact = float(1).sub(smoothstep(0.2, 1, ce)).mul(0.55)
    let shade: F = pool.add(contact).mul(fade)
    // The yarn ball pools a smaller one of its own on the same floor line.
    const ySpread = uYarn.y.mul(0.5).add(1)
    const yc = vec2(uYarn.x.mul(uAspect).add(uUnitUV.mul(0.03)), c.y.add(uUnitUV.mul(1.1)))
    const ye = length(p.sub(yc).div(vec2(uUnitUV.mul(0.26), uUnitUV.mul(0.055)).mul(ySpread))).add(fine.mul(0.12))
    shade = shade.add(float(1).sub(smoothstep(0.35, 1, ye)).mul(0.7).div(uYarn.y.mul(2.2).add(1)).mul(uYarn.z))

    // Flicked splatter: dried paint, still on the paper.
    const su = p.sub(c).div(uRadius.mul(SPLATTER_EXTENT * 2)).add(0.5)
    const splat = texture(splatterTex, su)
    dm = dm.add(splat.r.mul(1.15))
    dg = dg.add(splat.g.mul(1.15))

    // A drop of clean glaze where the cat was poked, spreading as it dries.
    const age = clamp(uDropAge, 0, 1)
    const dd = length(p.sub(vec2(uDrop.x.mul(uAspect), uDrop.y))).div(uRadius.mul(age.mul(0.85).add(0.18)).mul(uDropSize)).add(fine.mul(0.2))
    const drop = float(1).sub(smoothstep(0.55, 1, dd)).mul(0.3)
      .add(smoothstep(0.8, 0.97, dd).mul(float(1).sub(smoothstep(0.97, 1.03, dd))).mul(0.55))
      .mul(float(1).sub(age)).mul(0.6)
    dg = dg.add(drop)

    // Masking fluid kept the washes off the cat and a little way round it;
    // toward the page's header the water ran out.
    const thinsOut = smoothstep(uCeiling, uCeiling.add(0.09), st.y.add(fine.mul(0.02)))
    const off = float(1).sub(reserve).mul(thinsOut)
    return { paint: vec4(dm.mul(off), dg.mul(off), shade, water.mul(off)) as V4, lead: lead.mul(off) }
  }

  // ── Paint on the cat ─────────────────────────────────────────────
  /**
   * What a surface writes into the scene pass: pigment absorbance, and the
   * part of it that is ink (its mean absorbance), which stays dark at night
   * instead of glowing. Both are linear in coverage, so they survive MSAA.
   */
  type Paint = { a: V3; ink: F }
  const out = (q: Paint) => vec4(q.a, q.ink)
  const num = (x: F | number): F => (typeof x === 'number' ? float(x) : x)
  const mean = (a: V3) => a.x.add(a.y).add(a.z).div(3)
  /** Paint `a` over `base` where `mask` is set (an opaque touch: eyes, mouth, lines); `ink` is how much of it is ink. */
  const over = (base: Paint, a: V3, mask: F, ink: F | number = 0): Paint => ({ a: mix(base.a, a, mask) as V3, ink: mix(base.ink, mean(a).mul(num(ink)), mask) })
  /** Glaze `a` on top of `base` (transparent: the layers' absorbance adds). */
  const glazeOn = (base: Paint, a: V3, density: F): Paint => ({ a: base.a.add(a.mul(density)), ink: base.ink })

  /**
   * One light for every painted surface: a warm key upper left, light
   * bounced up off the paper into the undersides, a sheen reserved from the
   * paint, and (at night) a cool moonlit rim from behind. `fur` is a surface
   * coordinate in cat units: the fur's grain and the light's ragged edges
   * are read from it, so on the body and head (their rest space) they ride
   * the wobble instead of swimming over it.
   */
  const N = normalize(normalView)
  const V = positionViewDirection
  const facing = saturate(dot(N, V))
  const NH = dot(N, normalize(LIGHT.add(V)))
  /** For parts without a rest space (ears, paws, tail): the screen, in cat units. */
  const screenFur = screenUV.mul(vec2(uAspect, 1)).div(uUnitUV) as V2
  const lights = new WeakMap<V2, ReturnType<typeof lightOn>>()
  const lightOn = (fur: V2) => {
    const grain = noise(fur.mul(0.3)).b
    const rag = noise(fur.mul(0.7).add(0.5)).r.sub(0.5).mul(0.16)
    const lit = dot(N, LIGHT).mul(0.5).add(0.5).add(rag)
    const L = {
      shadow: float(1).sub(smoothstep(0.42, 0.53, lit)),
      core: float(1).sub(smoothstep(0.17, 0.27, lit)),
      // Blinn half-vector: the sheen sits where the key reflects toward you,
      // a broad soft lift (a damp brush), not a stencilled patch.
      spec: smoothstep(0.85, 0.98, NH.add(rag.mul(0.15))),
      bounce: saturate(N.y.negate()).mul(float(1).sub(facing).mul(0.6).add(0.4)),
      pool: pow(float(1).sub(facing), 3),
      rim: smoothstep(0.5, 0.9, float(1).sub(facing)).mul(saturate(dot(N, RIM_DIR).mul(0.8).add(0.2))),
      /**
       * Squarely in the key: the side that glows by moonlight, one flat paler
       * glaze with a hard, ragged edge (a painted value step, not a gradient).
       */
      key: smoothstep(0.64, 0.72, lit.add(noise(fur.mul(2.3)).g.sub(0.5).mul(0.1))),
    }
    return { grain, lit, L }
  }
  const light = (fur: V2) => {
    let l = lights.get(fur)
    if (!l) lights.set(fur, (l = lightOn(fur)))
    return l
  }
  /** Blinn lobe toward the key light; `lo` sets how broad it is. */
  const sheen = (lo: number) => smoothstep(lo, 0.99, NH)

  // Contact shade, analytic: each body darkens what turns toward it (the
  // head's underside over the chest, the chest under the chin, paws and tail
  // against the body), and everything darkens as it nears the paper.
  const PW = positionWorld
  const NW = normalWorld
  const near = (s: typeof uBodyS, k: [number, number, number]) => {
    const v = s.xyz.sub(PW)
    const d = length(v.div(vec3(...k)))
    return saturate(dot(NW, normalize(v))).mul(pow(s.w.div(max(d, s.w.mul(0.7))), 3)).min(1)
  }
  const floorShade = saturate(NW.y.negate().mul(0.5).add(0.5)).mul(float(1).sub(smoothstep(0, uUnit.mul(0.3), PW.y.sub(uFloorY))))
  const OCC = {
    head: near(uBodyS, [1, 1.05, 1]),
    body: near(uHeadS, [1.15, 0.95, 0.95]).add(floorShade.mul(0.7)).min(1),
    low: near(uBodyS, [1, 1.05, 1]).mul(0.8).add(floorShade).min(1),
    floor: floorShade,
  }

  type PaintOpts = { pale?: F | number; occ?: F; fur?: V2; soft?: F; face?: F }
  /**
   * A painted surface. `load` is how much pigment the brush carries; `pale`
   * lifts fur (chest, muzzle) back toward paper.
   *
   * Day is transparent watercolour: the wash thickens through the shadow,
   * pools at the turn and in contact shade, and is lifted out in the sheen;
   * a warm ochre glaze carries the floor's bounce into the undersides and a
   * touch of cool blue deepens the core shadow.
   * Night is moonlit: the same pigment, laid thickest where the light falls,
   * along the rim and in the pale passages, so the composite's glow reads as
   * lit fur. The key carries the form: the side it faces glows toward a
   * pale tint (flagged, like pale fur, by a negative ink), the shadow side
   * falls most of the way to the paper, and the head's shade lies dark on
   * the chest. Where `soft` is set the key's step is a gradual turn. On
   * the `face` (the face and the jaw, down to the chin) the key turns where
   * the day's shadow does, and the shadow's step turns with it: crossing the
   * muzzle or the jaw either step reads as a stain or stubble.
   */
  const paint = (aPig: V3, load: F | number, { pale = 0, occ = float(0), fur = screenFur, soft, face }: PaintOpts = {}): Paint => {
    const b = num(load)
    const pl = num(pale)
    const { grain, lit, L } = light(fur)
    let key = soft ? mix(L.key, smoothstep(0.32, 0.82, lit), soft) : L.key
    let shadow = L.shadow
    if (face) {
      key = mix(key, smoothstep(0.25, 0.7, lit), face)
      shadow = mix(shadow, float(1).sub(smoothstep(0.3, 0.6, lit)), face)
    }
    // Cotton fibres scatter at grazing angles. Lift the same grain the
    // pigment settled into and keep contact shadows free of highlights.
    const open = float(1).sub(saturate(occ))
    const fibre = float(1).sub(facing).mul(float(1).sub(facing))
      .mul(smoothstep(0.36, 0.86, lit)).mul(grain.mul(0.7).add(0.65))
    const sheen = L.spec.add(fibre.mul(0.68)).mul(open)
    const bounce = L.bounce.mul(shadow).mul(open)
    const day = float(0.42)
      .add(shadow.mul(0.48))
      .add(L.core.mul(0.2))
      .add(L.pool.mul(0.42))
      .sub(bounce.mul(0.3))
      .add(occ.mul(0.65))
    // By moonlight contact shade keeps to the contact line (spread up the
    // face it reads as a dirty beard), and pale fur in it still catches the key.
    const occN = occ.mul(occ)
    const value = float(1).sub(shadow.mul(0.5)).sub(L.core.mul(0.22)).sub(occN.mul(0.55)).add(bounce.mul(0.12))
    // (The glow saturates with density, so the lit side's lift must come
    // from the key, not from a higher floor.)
    const night = value
      .mul(0.36)
      .add(key.mul(float(1).sub(occN.mul(float(1).sub(pl)))).mul(0.7))
      .add(L.rim.mul(open).mul(0.35))
      .add(sheen.mul(0.2))
    // Pale fur is lifted toward the paper by day, and the sheen with it (by
    // at most half): one lifted passage, so where they meet neither lifts
    // twice. By moonlight pale fur is the brighter fur: a little more
    // pigment, glowing a paler tint, which the composite reads from a
    // negative ink.
    const lift = max(pl.mul(0.72), sheen.mul(0.5))
    const paleBy = mix(float(1).sub(lift), pl.mul(0.45).add(1), uNight)
    const d = b.mul(mix(day, night, uNight)).mul(paleBy).add(grain.sub(0.5).mul(0.14)).max(0.01)
    const byDay = b.mul(float(1).sub(uNight))
    const a = aPig
      .mul(d)
      .add(A.ochre.mul(bounce.mul(0.22).mul(byDay)))
      .add(A.ultra.mul(L.core.add(occ.mul(0.5)).mul(0.07).mul(byDay)))
    return { a, ink: pl.add(key.mul(0.5)).min(1).mul(uNight).mul(-0.5) }
  }
  const washMat = (aPig: V3, load: F | number, opts?: PaintOpts) => {
    const m = new THREE.MeshBasicNodeMaterial()
    m.fragmentNode = out(paint(aPig, load, opts))
    return m
  }

  /** The paper's fine height under this fragment: −1 in a valley … 1 on a peak. */
  const toothHere = paperAt(screenUV).g.sub(0.5).mul(2)
  /**
   * A dry-brush line. Light pressure leaves pigment only on the paper's
   * peaks, and on the lit side the brush lifts off altogether in places;
   * pressed into the shadow side it fills the tooth.
   */
  const dryLine = (pressure: F, shade: F): Paint => {
    const dep = smoothstep(mix(0.26, 0.1, uNight), 0.56, pressure.mul(0.4).add(shade.mul(0.45)).add(toothHere.mul(0.2)).add(0.06))
    return { a: aInk.mul(dep), ink: mean(aInk).mul(dep) }
  }
  const LIGHT2D = normalize(vec2(-0.45, 0.72))
  /** 1 on the side of a silhouette away from the key light, 0 facing it. */
  const awaySide = (nView: V3) => saturate(dot(normalize(nView.xy.add(vec2(1e-5, 0))), LIGHT2D).negate().mul(0.5).add(0.5))
  /**
   * Outline for a soft body or the tail: its back faces pushed out along the
   * normal, the push (the brush's width) swelling into the shadow side and
   * with the hand's pressure along the stroke. `coord` is a stable surface
   * coordinate, so the pressure doesn't swim as the body moves.
   */
  const hullMat = (coord: V3, width: F) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide })
    const shade = awaySide(modelViewMatrix.mul(vec4(normalLocal, 0)).xyz)
    const press = texture(noiseTex, coord.xy.mul(0.5).add(coord.z.mul(0.21))).level(float(0)).g
    // By moonlight the glow shows any gap between fill and line, so the line hugs the silhouette.
    const f = mix(float(0.3), float(1.5), pow(shade, 1.3)).mul(press.mul(0.9).add(0.55)).mul(mix(1, 0.65, uNight))
    m.positionNode = positionLocal.add(normalLocal.mul(width.mul(f)))
    m.fragmentNode = out(dryLine(varying(press), varying(shade)))
    return m
  }
  /** Outline for small rigid parts (ears, paws, feet): a scaled-up back face, dry-brushed. */
  const shellMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide })
  shellMat.positionNode = positionLocal.mul(mix(1, 0.94, uNight))
  shellMat.fragmentNode = out(dryLine(noise(screenUV.mul(vec2(uAspect, 1)).mul(7)).g, awaySide(normalViewGeometry)))

  /** Rest-space face coordinate (cat units) and how much it faces the camera. */
  const restUnit = (centre: [number, number]) => {
    const rest = attribute<'vec3'>('rest', 'vec3').div(uUnit)
    const p = vec2(rest.x.sub(centre[0]), rest.y.sub(centre[1]))
    const front = smoothstep(0.1, 0.4, normalize(rest).z)
    // The fur's own coordinate, sheared by depth so its grain doesn't streak where the surface turns away.
    const fur = rest.xy.add(vec2(rest.z.mul(0.6), rest.z.mul(0.37))) as V2
    return { rest, p, front, fur }
  }
  /** The cat's fur, both pigments wet-in-wet (mostly the masstone by moonlight, where the glow would turn the mottle to camouflage). */
  const pigmentMix = (rest: V3) =>
    mix(uAGlaze, uAMass, smoothstep(0.35, 0.7, noise(rest.xy.mul(0.4).add(vec2(T.mul(0.006), T.mul(0.004)))).r).max(uNight.mul(0.6))) as V3
  /**
   * A lifted passage's edge (chest, muzzle) breaks where the damp brush
   * caught the fur. By moonlight it is light falling on the fur, not a
   * lifted patch: it fades in over a wider band and hardly breaks.
   */
  const raggedPale = (rest: V3) => noise(rest.xy.mul(1.9).add(0.21)).g.sub(0.5).mul(mix(0.11, 0.03, uNight))
  const paleEdge = (lo: number, hi: number, d: F) => float(1).sub(smoothstep(mix(lo, lo * 0.4, uNight), mix(hi, hi * 1.15, uNight), d))
  /** An unpainted touch (eye glints): bare paper by day, moonlight at night. */
  const glint = vec3(-0.45) as V3

  // Cat body: a wet-in-wet wash of both pigments, with a pale chest.
  const catBodyMat = new THREE.MeshBasicNodeMaterial()
  {
    const { rest, p, front, fur } = restUnit([0, 0])
    // A dry fan brush splits at the ends of the bib. Bend the fibres
    // out from the neck and soften the fine tips on small canvases.
    const fan = p.x.mul(p.y.mul(0.9).add(1)).mul(32).add(raggedPale(rest).mul(3))
    const tips = abs(fract(fan).sub(0.5)).mul(float(1).sub(smoothstep(0.22, 0.7, fwidth(fan))))
    const bib = length(vec2(p.x.mul(1.28), p.y.sub(0.11).mul(0.77))).add(raggedPale(rest))
    const chest = paleEdge(0.19, 0.32, bib.add(tips.mul(0.14))).mul(front)
    // Three tapered strokes curl around each flank. Use the same broken
    // pigment edge as the bib, anchored to the jelly before deformation.
    const side = abs(p.x)
    const band = p.y.add(side.mul(side).mul(0.48)).add(raggedPale(rest).mul(0.3))
    const taper = smoothstep(0.3, 0.56, side).mul(smoothstep(-0.24, -0.14, band)).mul(float(1).sub(smoothstep(0.23, 0.29, band)))
    const stripes = smoothstep(0.22, 0.48, abs(fract(band.mul(6)).sub(0.5))).mul(taper)
    const coat = paint(pigmentMix(rest), 0.62, { pale: chest, occ: OCC.body, fur, soft: float(0.6) })
    catBodyMat.fragmentNode = out(glazeOn(coat, uAMass, stripes.mul(0.28)))
  }

  // Cat head: wash + forehead stripes, pale muzzle, painted face.
  const catHeadMat = new THREE.MeshBasicNodeMaterial()
  {
    const { rest, p, front, fur } = restUnit([0, 0])
    const muzzle = paleEdge(0.1, 0.2, length(vec2(abs(p.x).sub(0.07).mul(0.9), p.y.add(0.13))).add(raggedPale(rest))).mul(front)
    // Comb the stripes out from the brow. Brush edges stay in rest space.
    const brow = p.x.mul(p.y.mul(8).add(10)).add(raggedPale(rest).mul(2))
    const forehead = smoothstep(0.45, 0.85, abs(brow.fract().sub(0.5)).mul(2).oneMinus())
      .mul(smoothstep(0.24, 0.36, p.y))
      .mul(float(1).sub(smoothstep(0.1, 0.17, abs(p.x))))
    const cheeks = abs(p.x).sub(0.32)
    const slash = p.y.sub(cheeks.mul(0.48)).add(raggedPale(rest).mul(0.5))
    const flecks = smoothstep(0.01, 0.16, cheeks).mul(float(1).sub(smoothstep(0.005, 0.046, abs(abs(slash.sub(0.05)).sub(0.061)))))
    const markings = forehead.max(flecks.mul(0.85)).mul(front)
    const jaw = float(1).sub(smoothstep(-0.25, -0.05, p.y))
    const face = float(1).sub(smoothstep(0.8, 1.15, length(vec2(p.x.div(0.34), p.y.add(0.12).div(0.33))))).mul(front).max(jaw)
    let c = paint(pigmentMix(rest), 0.62, { pale: muzzle, occ: OCC.head, fur, face })
    c = glazeOn(c, uAMass, markings.mul(0.55))
    // (By moonlight a glaze only glows brighter: the stripes are a little ink.)
    c = { a: c.a, ink: c.ink.add(mean(aInk).mul(markings.mul(uNight).mul(0.4))) }

    // Blush.
    const cheek = (x: number) => float(1).sub(smoothstep(0.04, 0.11, length(vec2(p.x.sub(x), p.y.add(0.1).mul(1.5)))))
    c = glazeOn(c, A.blush, cheek(-0.33).add(cheek(0.33)).mul(uBlush).mul(front).mul(0.8))

    // Eyes: an amber iris on a paper reserve, a slit pupil that dilates, a
    // bare-paper glint, an inked rim. The upper lid (the fur's own wash, its
    // edge inked) comes down over the eye as it closes, so a sleepy eye shows
    // less iris instead of a thinner one. The iris, pupil and lines are mixed
    // as light (their colours, not their absorbance) so their edges don't
    // turn green. Shut, the eye is an arc (‿ relaxed or ∩ happy).
    const aPupil = aInk.mul(1.5).add(0.8) as V3
    // Fold at the nose. Each fragment shades just its own eye, keeping
    // the signed offset so both eyes reflect the same upper-left window.
    {
      const q = p.sub(vec2(mix(-0.235, 0.235, step(0, p.x)), 0.06))
      const ry = uOpen.max(1).mul(0.115)
      const e = length(vec2(q.x.div(0.098), q.y.div(ry))).sub(1)
      const lidY = mix(ry.mul(-1.1), ry.mul(1.15), saturate(uOpen)).sub(ry.mul(0.45).mul(q.x.div(0.098).pow(2)))
      const shut = float(1).sub(smoothstep(0.1, 0.24, uOpen))
      const under = crisp(q.y.sub(lidY)).mul(float(1).sub(shut))
      const pupilW = uPupil.mul(0.07).add(0.012)
      const pupil = crisp(length(vec2(q.x.div(pupilW), q.y.div(ry.mul(0.86)))).sub(1))
      const rim = crisp(abs(e).sub(0.1))
      const lidLine = crisp(abs(q.y.sub(lidY)).sub(0.011)).mul(crisp(e.sub(0.1)))
      const lines = max(rim, lidLine)
      // The lid's shadow on the top of the iris.
      const shadow = smoothstep(-0.05, 0.08, q.y).mul(0.4).add(smoothstep(-0.05, 0, q.y.sub(lidY)).mul(0.5))
      // The lower iris catches a sliver of paper light under the pupil.
      const crescent = smoothstep(0.12, 0.78, q.y.negate().div(ry)).mul(float(1).sub(smoothstep(-0.34, -0.08, e)))
      const T = mix(mix(exp(A.iris.mul(shadow.add(0.85).sub(crescent.mul(0.43))).negate()), exp(aPupil.negate()), pupil), exp(aInk.negate()), lines)
      const aEye = log(T.max(1e-4)).negate() as V3
      const area = max(crisp(e.sub(0.1)).mul(under), lidLine.mul(float(1).sub(shut)))
      c = over(c, aEye, area.mul(front), max(pupil, lines))
      const window = crisp(length(q.sub(vec2(-0.028, ry.mul(0.42)))).sub(0.024))
      const bounce = crisp(length(q.sub(vec2(0.035, ry.mul(-0.36)))).sub(0.011))
      const spark = max(window, bounce).mul(crisp(e)).mul(under)
      c = over(c, glint, spark.mul(front))
      // The arc is gone before the opening eye shows, or for a frame it hangs
      // over the eye like a worried brow.
      const arcY = uLid.mul(q.x.mul(q.x).mul(5.5).sub(0.02))
      const arc = crisp(abs(q.y.sub(arcY)).sub(0.013)).mul(float(1).sub(smoothstep(0.075, 0.095, abs(q.x)))).mul(float(1).sub(smoothstep(0.03, 0.1, uOpen)))
      c = over(c, aInk, arc.mul(front), 1)
    }

    // Nose: a rounded, downward triangle.
    const nq = p.sub(vec2(0, -0.075))
    const nose = aaStep(max(nq.y.sub(0.022), abs(nq.x).mul(1.35).sub(nq.y).sub(0.034)), 0.008).mul(front)
    c = over(c, A.nose.mul(1.1), nose)

    // Mouth: the "ω" when closed, an open "haa" when sighing.
    const mq = p.sub(vec2(0, -0.13))
    const u = abs(mq.x).sub(0.042)
    const wY = u.mul(u).mul(14).sub(0.0247)
    const shut = float(1).sub(smoothstep(0.1, 0.3, uMouth))
    const w = aaStep(abs(mq.y.sub(wY)).sub(0.01)).mul(float(1).sub(smoothstep(0.08, 0.095, abs(mq.x)))).mul(shut)
    const philtrum = aaStep(abs(mq.x).sub(0.008)).mul(smoothstep(-0.03, -0.02, mq.y)).mul(float(1).sub(smoothstep(0.0, 0.01, mq.y.sub(0.04))))
    const oq = p.sub(vec2(0, float(-0.17).sub(uMouth.mul(0.02))))
    const oy = max(uMouth.mul(0.075), 0.002)
    const oe = length(vec2(oq.x.div(uMouth.mul(0.02).add(0.045)), oq.y.div(oy))).sub(1)
    const mouthOpen = aaStep(oe, 0.07).mul(smoothstep(0.08, 0.2, uMouth))
    const tongue = aaStep(length(vec2(oq.x.div(0.04), oq.y.add(oy.mul(0.62)).div(oy.mul(0.5)))).sub(1), 0.1).mul(mouthOpen)
    c = over(c, aInk, w.add(philtrum.mul(0.9)).min(1).mul(front), 1)
    c = over(c, mix(A.mouth, A.earInner, tongue.mul(0.8)) as V3, mouthOpen.mul(front), float(1).sub(tongue))

    // Whiskers: three a side, lifting on the inhale.
    let whisk: F = float(0)
    const wx = abs(p.x).sub(0.26)
    const width = float(0.0075).sub(wx.mul(0.014))
    const root = p.y.add(0.11).sub(wx.mul(uWhisker))
    const tip = wx.mul(wx).mul(uBend)
    for (const k of [-1, 0, 1]) {
      const wy = root.sub(wx.mul(k * 0.17)).sub(k * 0.012).sub(tip.mul(1 - k * 0.25))
      whisk = whisk.add(aaStep(abs(wy).sub(width), 0.004))
    }
    whisk = whisk.mul(smoothstep(0, 0.03, wx)).mul(float(1).sub(smoothstep(0.26, 0.34, wx)))
    c = over(c, aInk.mul(0.85), whisk.min(1).mul(0.85).mul(smoothstep(0, 0.25, normalize(rest).z)), 1)
    catHeadMat.fragmentNode = out(c)
  }

  // Ears, paws and tail share the cat's washes.
  // The ear's base sits in the head's shade, so its lit face doesn't stand
  // out as a pale wedge over the head.
  const earMat = washMat(uAMass, 0.78, { occ: float(1).sub(smoothstep(0.05, 0.55, positionLocal.y)).mul(0.75) })
  // By moonlight the pink would glow a flat, saturated red: there it leans
  // to the fur's masstone and is laid thinner, a dusky rose.
  const earInnerMat = washMat(mix(A.earInner, uAMass, uNight.mul(0.18)) as V3, float(0.75).sub(uNight.mul(0.25)))
  // The lower third: paws keep a light edge reserved where the key catches
  // them, and the tail is loaded darker, so they part from the body. By
  // moonlight the paws lean to the masstone like the fur, or the paler glaze
  // glows grey-olive beside it.
  const pawMat = new THREE.MeshBasicNodeMaterial()
  {
    const paw = paint(mix(uAGlaze, uAMass, uNight.mul(0.6)) as V3, 0.5, { occ: OCC.low, pale: smoothstep(0.6, 0.78, light(screenFur).lit) })
    const cleft = abs(abs(positionLocal.x).add(positionLocal.y.mul(0.08)).sub(0.23))
    const toes = float(1).sub(smoothstep(0.01, 0.13, cleft)).mul(smoothstep(-0.08, 0.63, positionLocal.y.negate())).mul(smoothstep(0, 0.3, positionLocal.z))
    pawMat.fragmentNode = out(over(paw, aInk, toes.mul(0.65), 1))
  }
  // The tail's fur rides the tail (its length, and round it as a circle, so
  // the wrap has no seam), or its ragged moonlit edge slides as it swishes.
  const tailAlong = attribute<'vec3'>('along', 'vec3')
  const tailTurn = tailAlong.y.mul(Math.PI * 2)
  const tailFur = varying(vec2(tailAlong.x.mul(0.25).add(cos(tailTurn).mul(0.08)), sin(tailTurn).mul(0.08))) as V2
  const rings = smoothstep(0.16, 0.32, abs(fract(tailAlong.x.add(0.18)).sub(0.5)))
  const tailMat = washMat(mix(uAGlaze, uAMass, 0.45) as V3, rings.mul(0.36).add(0.66), { occ: OCC.low, fur: tailFur })

  // Puffball: a glossy bubblegum-pink ball with Kirby's face: tall navy eyes
  // that turn blue toward the bottom under a big glint, rosy oval cheeks just
  // outside them, and a tiny mouth tucked close underneath.
  const puffMat = new THREE.MeshBasicNodeMaterial()
  {
    const { rest, p, front, fur } = restUnit([0, 0])
    const mottle = smoothstep(0.15, 0.85, noise(rest.xy.mul(0.35)).r).mul(0.45).add(0.3)
    // A broad soft sheen as well as the crisp glint: it reads as a squishy ball.
    let c = paint(mix(A.puffGlaze, A.puffMass, mottle) as V3, 0.8, { pale: sheen(0.82).mul(0.55), occ: OCC.floor, fur })
    // Cheeks: solid little ovals with a soft edge, rosier when happy.
    const cheek = (x: number) => float(1).sub(smoothstep(0.75, 1, length(vec2(p.x.sub(x).div(0.085), p.y.add(0.035).div(0.042)))))
    c = glazeOn(c, A.puffBlush, cheek(-0.3).add(cheek(0.3)).mul(uBlush.mul(0.5).add(0.6)).mul(front))
    for (const cx of [-0.13, 0.13]) {
      const q = p.sub(vec2(cx, 0.15))
      const ry = max(uOpen.mul(0.17), 0.004)
      const e = length(vec2(q.x.div(0.064), q.y.div(ry))).sub(1)
      const openness = smoothstep(0.16, 0.34, uOpen)
      const fill = aaStep(e, 0.06).mul(openness)
      const lower = smoothstep(-0.05, -0.75, q.y.div(ry))
      const iris = mix(A.puffEye, A.puffEyeLow, lower) as V3
      const gl = aaStep(length(vec2(q.x.div(0.037), q.y.sub(ry.mul(0.42)).div(ry.mul(0.4)))).sub(1), 0.1).mul(fill)
      const spark = aaStep(length(vec2(q.x.add(0.012).div(0.016), q.y.add(ry.mul(0.62)).div(ry.mul(0.12)))).sub(1), 0.15).mul(fill).mul(0.7)
      // Shut: a soft arc (‿ / ∩), or squeezed tight into > < (pointing in).
      const shut = float(1).sub(openness)
      const arcY = uLid.mul(q.x.mul(q.x).mul(9).sub(0.02))
      const arc = aaStep(abs(q.y.sub(arcY)).sub(0.014)).mul(float(1).sub(smoothstep(0.055, 0.07, abs(q.x))))
      const along = q.x.mul(-Math.sign(cx)) // toward the nose
      const chev = aaStep(abs(abs(q.y).sub(float(0.055).sub(along).mul(0.62))).sub(0.014))
        .mul(float(1).sub(smoothstep(0.045, 0.058, abs(along))))
        .mul(float(1).sub(smoothstep(0.05, 0.065, abs(q.y))))
      const lash = mix(arc, chev, uSquint).mul(shut)
      c = over(c, iris, fill.mul(front), lower.oneMinus())
      c = over(c, glint, gl.add(spark).min(1).mul(front))
      c = over(c, A.puffEye, lash.mul(front), 1)
    }
    // Mouth: a tiny smile, or a big round "O" to suck in a breath.
    const mq = p.sub(vec2(0, -0.035))
    const smile = aaStep(abs(mq.y.sub(mq.x.mul(mq.x).mul(11))).sub(0.01))
      .mul(float(1).sub(smoothstep(0.035, 0.048, abs(mq.x))))
      .mul(float(1).sub(smoothstep(0.1, 0.3, uMouth)))
    const oy = max(uMouth.mul(0.12), 0.002)
    const oq = mq.add(vec2(0, oy.mul(0.7)))
    const o = aaStep(length(vec2(oq.x.div(uMouth.mul(0.045).add(0.04)), oq.y.div(oy))).sub(1), 0.07).mul(smoothstep(0.08, 0.2, uMouth))
    const tongue = aaStep(length(vec2(oq.x.div(0.045), oq.y.add(oy.mul(0.6)).div(oy.mul(0.45)))).sub(1), 0.1).mul(o)
    c = over(c, A.puffEye, smile.mul(front), 1)
    c = over(c, mix(A.mouth, A.puffBlush, tongue.mul(0.85)) as V3, o.mul(front), float(1).sub(tongue))
    puffMat.fragmentNode = out(c)
  }
  const footMat = washMat(A.puffFeet, 0.9, { pale: sheen(0.86).mul(0.4), occ: OCC.floor })
  const armMat = washMat(mix(A.puffGlaze, A.puffMass, 0.55) as V3, 0.8, { pale: sheen(0.82).mul(0.55) })
  // Air clouds: a pale blue wash by day, moonlit at night.
  const airMat = washMat(A.air, 0.38)

  // Yarn: a rosy wash wound with ink strands, two windings crossing.
  const yarnMat = new THREE.MeshBasicNodeMaterial()
  {
    const n = normalize(attribute<'vec3'>('rest', 'vec3'))
    const strands = (axis: V3) => {
      const phase = dot(n, normalize(axis)).mul(15)
      // Filter the continuous phase before the sine folds it. Below two
      // pixels per strand, retain the mean ink coverage of one winding.
      const width = fwidth(phase)
      const line = float(1).sub(smoothstep(0.08, 0.42, abs(phase.sin())))
      return mix(line, 0.162, smoothstep(0.36, Math.PI / 2, width))
    }
    const top = smoothstep(0.25, 0.4, dot(n, normalize(vec3(0.45, 0.5, 0.74))))
    const wound = mix(strands(vec3(0.3, 1, 0.2) as V3), strands(vec3(1, -0.35, 0.3) as V3), top)
    yarnMat.fragmentNode = out(over(paint(mix(A.blush, uAMass, 0.3) as V3, 0.72, { occ: OCC.floor }), aInk.mul(0.8), wound.mul(0.42), 1))
  }

  const sphereGeo = new THREE.SphereGeometry(1, 28, 18)
  // Fine enough round that an ear's edge-on silhouette (and its outline) does not step facet by facet.
  const coneGeo = new THREE.ConeGeometry(1, 1, 64, 1)
  coneGeo.translate(0, 0.5, 0) // base at the origin

  // ── Bodies (rebuilt when the anchor resizes) ─────────────────────
  const catGroup = new THREE.Group()
  const puffGroup = new THREE.Group()
  const toyGroup = new THREE.Group()
  scene.add(catGroup, puffGroup, toyGroup)

  // A tapered brushstroke behind the ball. One dynamic strip feeds
  // the same paper composite as the wound yarn.
  const thread = new YarnThread()
  const strip = new THREE.BufferGeometry()
  const ribbon = new THREE.BufferAttribute(new Float32Array(KNOTS * 6), 3).setUsage(THREE.DynamicDrawUsage)
  strip.setAttribute('position', ribbon)
  const triangles: number[] = []
  for (let i = 0; i < 2 * (KNOTS - 1); i += 2) triangles.push(i, i+1, i+2, i+2, i+1, i+3)
  strip.setIndex(triangles)
  const strandMat = new THREE.MeshBasicNodeMaterial()
  strandMat.side = THREE.DoubleSide
  strandMat.fragmentNode = out({ a: mix(A.blush, aInk, 0.42) as V3, ink: float(0.28) })
  const strand = new THREE.Mesh(strip, strandMat)
  strand.frustumCulled = false
  toyGroup.add(strand)

  type Soft = {
    jelly: Jelly
    geo: THREE.BufferGeometry
    mesh: THREE.Mesh
    hull: THREE.Mesh
    rest: Float32Array
    rest0: Vec3
    /** Lowest rest point below the centre. */
    bottom: number
    /** Firm settings, and how loose a grab makes the anchor (0..1 of firm). */
    firm: { k: number; c: number; stiffness: number; beta: number; minK: number; upright: number }
    /** 1 while held; `grab` firms up quickly after release, `wobble` slowly. */
    grab: number
    wobble: number
  }
  const makeSoft = (
    group: THREE.Group,
    positions: Float32Array,
    index: Uint32Array,
    mat: THREE.Material,
    jopts: NonNullable<ConstructorParameters<typeof Jelly>[1]>,
    anchor: { k: number; c: number; minK: number },
    upright: number,
  ): Soft => {
    const jelly = new Jelly(positions, jopts)
    jelly.upright = upright
    const geo = jellyGeometry(jelly, index)
    const mesh = new THREE.Mesh(geo, mat)
    const hull = new THREE.Mesh(geo, hullMat(attribute<'vec3'>('rest', 'vec3').div(uUnit), uHull))
    mesh.frustumCulled = hull.frustumCulled = false
    group.add(mesh, hull)
    const rest0: Vec3 = [...jelly.center]
    let bottom = 0
    for (let i = 1; i < jelly.x.length; i += 3) bottom = Math.min(bottom, jelly.x[i] - rest0[1])
    const firm = { ...anchor, stiffness: jopts.stiffness ?? 0.07, beta: jopts.beta ?? 0.5, upright }
    return { jelly, geo, mesh, hull, rest: Float32Array.from(jelly.x), rest0, bottom, firm, grab: 0, wobble: 0 }
  }
  const dropSoft = (s: Soft | null) => {
    if (!s) return
    s.mesh.removeFromParent()
    s.hull.removeFromParent()
    ;(s.hull.material as THREE.Material).dispose()
    s.geo.dispose()
  }

  const part = (group: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, shell = 1.16) => {
    const g = new THREE.Group()
    const mesh = new THREE.Mesh(geo, mat)
    const line = new THREE.Mesh(geo, shellMat)
    line.scale.setScalar(shell)
    g.add(mesh, line)
    group.add(g)
    return g
  }
  const ears = [-1, 1].map((s) => {
    const g = part(catGroup, coneGeo, earMat, 1)
    const outerLine = g.children[1]
    outerLine.scale.set(1.18, 1.1, 1.4)
    const inner = new THREE.Mesh(coneGeo, earInnerMat)
    inner.scale.set(0.58, 0.72, 0.6)
    inner.position.set(0, 0.04, 0.45)
    g.add(inner)
    return { g, s }
  })
  const paws = [-1, 1].map((s) => ({ g: part(catGroup, sphereGeo, pawMat), s }))
  const feet = [-1, 1].map((s) => ({ g: part(puffGroup, sphereGeo, footMat, 1.12), s }))
  const arms = [-1, 1].map((s) => ({ g: part(puffGroup, sphereGeo, armMat, 1.14), s }))

  // Tail: a tapered tube swept along a curve every frame. Rings run from a
  // base buried in the body to a rounded tip; `along` (s, around) is a stable
  // surface coordinate for the outline's brush pressure.
  const TAIL_N = 34
  const TAIL_SIDES = 14
  const tailPos = new Float32Array(TAIL_N * TAIL_SIDES * 3)
  const tailGeo = new THREE.BufferGeometry()
  {
    const idx: number[] = []
    const along = new Float32Array(TAIL_N * TAIL_SIDES * 3)
    for (let i = 0; i < TAIL_N; i++) {
      for (let j = 0; j < TAIL_SIDES; j++) {
        const o = (i * TAIL_SIDES + j) * 3
        along[o] = (i / (TAIL_N - 1)) * 6
        along[o + 1] = j / TAIL_SIDES
        along[o + 2] = 0.5
        if (i === TAIL_N - 1) continue
        const a0 = i * TAIL_SIDES + j
        const a1 = i * TAIL_SIDES + ((j + 1) % TAIL_SIDES)
        // Wound so the normals face out (t × b = −n flips the naive order).
        idx.push(a0, a1, a0 + TAIL_SIDES, a1, a1 + TAIL_SIDES, a0 + TAIL_SIDES)
      }
    }
    const attr = new THREE.BufferAttribute(tailPos, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    tailGeo.setAttribute('position', attr)
    tailGeo.setAttribute('along', new THREE.BufferAttribute(along, 3))
    tailGeo.setIndex(idx)
    tailGeo.computeVertexNormals()
  }
  const tail = new THREE.Mesh(tailGeo, tailMat)
  const tailLine = new THREE.Mesh(tailGeo, hullMat(attribute<'vec3'>('along', 'vec3'), uHull.mul(0.8)))
  tail.frustumCulled = tailLine.frustumCulled = false
  catGroup.add(tailLine, tail)
  const spine = Array.from({ length: TAIL_N }, () => new THREE.Vector3())
  const tan = new THREE.Vector3()
  const nrm = new THREE.Vector3()
  const bin = new THREE.Vector3()
  /**
   * The tail's path on the body (cat units from the body's centre): from the
   * back, out round the right side low on the paper, forward around the
   * right paw, the tip curling up in front. y of the last two lifts with the
   * breath; x of the last three swishes.
   */
  const TAIL_PATH: Vec3[] = [
    [0.2, -0.34, -0.42],
    [0.56, -0.42, -0.3],
    [0.76, -0.45, 0.04],
    [0.64, -0.46, 0.4],
    [0.36, -0.44, 0.6],
    [0.12, -0.38, 0.66],
    [0.0, -0.3, 0.64],
  ]
  const tailCtl: Vec3[] = TAIL_PATH.map((p) => [...p])
  /** Uniform Catmull–Rom through `tailCtl` at s ∈ [0, 1]. */
  const tailAt = (s: number, outv: Vec3) => {
    const n = tailCtl.length - 1
    const f = Math.min(n - 1e-6, s * n)
    const i = Math.floor(f)
    const t = f - i
    const p0 = tailCtl[Math.max(0, i - 1)]
    const p1 = tailCtl[i]
    const p2 = tailCtl[i + 1]
    const p3 = tailCtl[Math.min(n, i + 2)]
    for (let k = 0; k < 3; k++) {
      const a = p0[k]
      const b = p1[k]
      const c = p2[k]
      const d = p3[k]
      outv[k] = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
    }
  }
  /** Radius along the tail (cat units): full at the base, thinning, then a rounded tip. */
  const tailRadius = (s: number) => {
    const r = 0.078 - 0.046 * Math.pow(s, 1.15)
    const cap = s > 0.9 ? Math.sqrt(Math.max(0, 1 - ((s - 0.9) / 0.1) ** 2)) : 1
    return r * cap
  }

  const AIR_N = 18
  const air = new THREE.InstancedMesh(sphereGeo, airMat, AIR_N)
  const airLine = new THREE.InstancedMesh(sphereGeo, shellMat, AIR_N)
  air.frustumCulled = airLine.frustumCulled = false
  puffGroup.add(airLine, air)
  const puffs = Array.from({ length: AIR_N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, size: 0 }))
  let nextPuff = 0

  let U = 1
  let body: Soft | null = null
  let head: Soft | null = null
  let puff: Soft | null = null
  let yarn: Soft | null = null
  const home: Vec3 = [0, 0, 0]
  const bodies: Jelly[] = []
  const headMount: Vec3 = [0, 0, 0]

  const build = (u: number) => {
    U = u
    uUnit.value = u
    uHull.value = 0.022 * u
    dropSoft(body)
    dropSoft(head)
    dropSoft(puff)
    dropSoft(yarn)
    const scaled = (s: { positions: Float32Array; index: Uint32Array }) => {
      for (let i = 0; i < s.positions.length; i++) s.positions[i] *= u
      return s
    }
    const b = scaled(shape(4, catBody))
    body = makeSoft(catGroup, b.positions, b.index, catBodyMat, { stiffness: mode === 'calm' ? 0.09 : 0.07, beta: 0.35, damping: 1.6, substeps: 2 }, { k: 16, c: 5.5, minK: 0.1 }, 0.04)
    const h = scaled(shape(4, catHead))
    // A grabbed head stretches off the neck a little, then springs back on.
    head = makeSoft(catGroup, h.positions, h.index, catHeadMat, { stiffness: 0.12, beta: 0.3, damping: 1.8, substeps: 2 }, { k: 90, c: 13, minK: 0.3 }, 0.08)
    const k = scaled(shape(4, puffBody))
    puff = makeSoft(puffGroup, k.positions, k.index, puffMat, { stiffness: 0.08, beta: 0.4, damping: 1.4, substeps: 2 }, { k: 16, c: 5.5, minK: 0.1 }, 0.05)
    // The yarn ball has no anchor: it is thrown, rolls and bounces under gravity.
    const y = icosphere(YARN_R * u, 2)
    yarn = makeSoft(
      toyGroup, y.positions, y.index, yarnMat,
      { stiffness: 0.7, beta: 0.12, damping: 0.35, gravity: [0, -15 * u, 0], friction: 0.985, restitution: 0.55, maxStray: 0.1 * u, substeps: 3 },
      { k: 0, c: 0, minK: 0 }, 0,
    )
    yarn.jelly.maxTravel = YARN_R * u * 0.5
    toyGroup.visible = mode === 'play'
    uYarn.value.z = mode === 'play' ? 1 : 0
    // The neck: the head rides this point on the body's goal shape.
    headMount[0] = 0
    headMount[1] = (HEAD_Y - BODY_Y) * u
    headMount[2] = 0.04 * u
    place(true)
    setBodies()
  }

  /** Move the bodies onto their anchors (snap on rebuild, follow otherwise). */
  const place = (snap: boolean) => {
    if (!body || !head || !puff) return
    const targets: [Soft, number][] = [[body, BODY_Y], [head, HEAD_Y], [puff, PUFF_Y]]
    for (const [s, y] of targets) {
      const t: Vec3 = [home[0], home[1] + y * U, home[2]]
      if (snap) {
        s.jelly.translate(t[0] - s.jelly.center[0], t[1] - s.jelly.center[1], t[2] - s.jelly.center[2])
        s.jelly.center[0] = t[0]
        s.jelly.center[1] = t[1]
        s.jelly.center[2] = t[2]
      }
      s.jelly.anchor = { target: t, k: s.firm.k, c: s.firm.c }
    }
    if (snap && yarn) restYarn()
  }

  /** The paper under the cat (world y). */
  const paperY = () => home[1] + BODY_Y * U + (body?.bottom ?? -0.5 * U) - 0.03 * U
  /** Put the yarn ball back where it rests, still. */
  const restYarn = () => {
    if (!yarn) return
    const j = yarn.jelly
    j.translate(home[0] + YARN_X * U - j.center[0], paperY() + YARN_R * U - j.center[1], home[2] + YARN_Z * U - j.center[2])
    j.v.fill(0)
    thread.reset(YARN_X, YARN_R)
    j.center[0] = home[0] + YARN_X * U
    j.center[1] = paperY() + YARN_R * U
    j.center[2] = home[2] + YARN_Z * U
  }

  const setBodies = () => {
    bodies.length = 0
    if (form === 'cat' && head && body) bodies.push(head.jelly, body.jelly)
    else if (puff) bodies.push(puff.jelly)
    // Last, so a grab where they overlap takes the cat.
    if (yarn && mode === 'play') bodies.push(yarn.jelly)
  }

  // ── Layout: track the anchor element ─────────────────────────────
  const layout = () => {
    const w = Math.max(1, host.clientWidth)
    const h = Math.max(1, host.clientHeight)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    uAspect.value = camera.aspect
    const halfH = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * CAM_Z
    uPx.value.set(w, h)

    const hr = host.getBoundingClientRect()
    // The page's paper overlay fills BreathFlow's root; line the tooth up with it.
    const pr = (host.closest('.breathwork') ?? document.body).getBoundingClientRect()
    uPaperAt.value.set(hr.left - pr.left, hr.top - pr.top)
    const ar = anchor.getBoundingClientRect()
    const cx = ar.left + ar.width / 2 - hr.left
    const cy = ar.top + ar.height / 2 - hr.top
    const wpp = (2 * halfH) / h
    const dx = (cx - w / 2) * wpp - home[0]
    const dy = -(cy - h / 2) * wpp - home[1]
    home[0] += dx
    home[1] += dy
    // Room for a full inhale (and the puffball's float) inside the anchor.
    const u = (Math.min(ar.width, ar.height) / 2) * wpp / 1.34
    uCentre.value.set(cx / w, cy / h)
    uUnitUV.value = u / (2 * halfH)
    // The washes keep to the paper: at the widest breath they stay clear of
    // the picture's sides, smaller on a narrow screen, and they shrink a
    // little to stay below the page's header. Whatever still reaches up
    // thins out before the header's edge, where nothing is painted at all.
    const R = (u * 0.78) / wpp
    const top = ceiling ? ceiling.getBoundingClientRect().bottom - hr.top : 0
    const fitSides = Math.min((cx - WASH_MARGIN) / (WASH_REACH.left * R), (w - cx - WASH_MARGIN) / (WASH_REACH.right * R))
    const fitUp = Math.max(0.88, (cy - top - WASH_MARGIN) / (WASH_REACH.up * R))
    const fit = Math.max(0.5, Math.min(1, fitSides, fitUp))
    uRadius.value = (u * 0.78 * fit) / (2 * halfH)
    // Paper left over to the sides is where the breath bloom widens; above,
    // where it grows taller (each rise reaches about twice as far up).
    const room = Math.min(cx - WASH_MARGIN, w - cx - WASH_MARGIN) / (MAIN_REACH * R * fit)
    uWiden.value = Math.min(BREATH_WIDEN, Math.max(0, room - 1))
    const roomUp = (cy - top - WASH_MARGIN) / (WASH_REACH.up * R * fit)
    uRise.value = Math.min(BREATH_RISE, Math.max(0, (roomUp - 1) / 2))
    uCeiling.value = top > 0 ? (top + WASH_MARGIN / 2) / h : -1
    uStroke.value.z = Math.min(ar.width, ar.height) / 200 / h

    if (!body || Math.abs(u - U) / U > 0.04) build(u)
    else {
      for (const s of [body, head, puff, yarn]) s?.jelly.translate(dx, dy, 0)
      place(false)
    }
  }
  stage.onResize(layout)
  const anchorObserver = new ResizeObserver(() => {
    layout()
    stage.requestRender()
  })
  anchorObserver.observe(anchor)
  if (ceiling) anchorObserver.observe(ceiling)

  // ── State ────────────────────────────────────────────────────────
  const now = () => performance.now() / 1000
  let clock = 0
  let lastAmp = 0.5
  let dir = 1
  let holdStart = 0
  let wasHold = false
  let taps: number[] = []
  /** The body being dragged. */
  let held: Jelly | null = null
  let pokedUntil = 0
  /** How closely the cat is watching the yarn ball (0..1), and which side it is on. */
  let watch = 0
  let watchSide = -1
  let bonkedUntil = 0
  let nextBlink = now() + 2
  let blinkUntil = 0
  let nextTwitch = now() + 3
  let twitch = { side: 1, until: 0 }
  // Transformation: the old form shrinks away in a splash, the new one pops in.
  let morph = { to: form, at: -10 }
  const pop = { cat: form === 'cat' ? 1 : 0, puff: form === 'puff' ? 1 : 0, vCat: 0, vPuff: 0 }
  const f = face({})
  const tailSwish = { x: 0, v: 0 }
  const tmp: Vec3 = [0, 0, 0]
  const quat = new THREE.Quaternion()
  const quat2 = new THREE.Quaternion()
  const euler = new THREE.Euler()
  const dummy = new THREE.Object3D()

  const ease = (cur: number, target: number, rate: number, dt: number) =>
    reducedMotion || dt === 0 ? target : cur + (target - cur) * (1 - Math.exp(-rate * dt))

  // Reduced motion freezes the scene clock, so paint drops and the giggle
  // end on wall-clock timers instead.
  let dropTimer: ReturnType<typeof setTimeout> | undefined
  let faceTimer: ReturnType<typeof setTimeout> | undefined
  const dropAt = (x: number, y: number, size = 1) => {
    const v = new THREE.Vector3(x, y, 0).project(camera)
    uDrop.value.set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5)
    uDropAge.value = 0
    uDropSize.value = size
    if (reducedMotion) {
      clearTimeout(dropTimer)
      dropTimer = setTimeout(() => {
        uDropAge.value = 1
        stage.requestRender()
      }, 1200)
    }
  }

  const transform = () => {
    form = form === 'cat' ? 'puff' : 'cat'
    morph = { to: form, at: now() }
    setBodies()
    dropAt(home[0], home[1], 2.4)
    if (reducedMotion) {
      pop.cat = form === 'cat' ? 1 : 0
      pop.puff = form === 'puff' ? 1 : 0
    }
    stage.requestRender()
  }

  /** Every tap: a giggle, and five quick ones swap the form. */
  const tapped = () => {
    const t = now()
    pokedUntil = t + 0.6
    taps = taps.filter((x) => t - x < EGG_WINDOW)
    taps.push(t)
    if (taps.length >= EGG_TAPS) {
      taps = []
      transform()
    } else if (!reducedMotion) {
      const main = form === 'cat' ? head : puff
      main?.jelly.kick(0, 1.2 * U, 0)
    }
    if (reducedMotion) {
      clearTimeout(faceTimer)
      faceTimer = setTimeout(() => stage.requestRender(), 650)
    }
    stage.requestRender()
  }

  let pointer: JellyPointer | null = null
  const bindPointer = () => {
    pointer?.dispose()
    pointer = null
    held = null
    if (mode !== 'play') return
    pointer = bindJellyPointer({
      host: pointerHost,
      // The canvas bleeds past the element taking the events; aim against what's drawn.
      view: host,
      camera,
      bodies,
      reducedMotion,
      pokeStrength: 3,
      // Easy to catch: a press just off the cat or the yarn still takes it (a
      // fingertip's worth more on touch), a wobbling finger is still a tap, the
      // body dents under the press at once, and it all comes along when grabbed.
      touchDrag: true,
      pickScale: 1.3,
      slop: 12,
      touchSlop: 26,
      touchTapMove: 14,
      pressStrength: 0.35,
      grabRadius: 1.15,
      grip: 0.5,
      onPoke: (j, point) => {
        if (j === yarn?.jelly) {
          // A tap bats the ball up and away from the finger (the cat is not tickled).
          const away = j.center[0] - point[0]
          j.kick((away / (YARN_R * U)) * 2.2 * U, 4.2 * U, 0)
          return
        }
        dropAt(point[0], point[1])
        tapped()
      },
      onGrab: (j) => {
        held = j
        stage.requestRender()
      },
      onRelease: () => {
        held = null
      },
    })
  }
  bindPointer()

  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const sphere = new THREE.Sphere()
  const hit = new THREE.Vector3()
  const poke = (clientX: number, clientY: number) => {
    const r = host.getBoundingClientRect()
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    for (const j of bodies) {
      sphere.center.set(...j.center)
      sphere.radius = j.radius * 1.15
      if (!ray.ray.intersectSphere(sphere, hit)) continue
      if (!reducedMotion) {
        const d = ray.ray.direction
        const s = j.radius * 1.1 // a press, not a slap
        j.impulse([hit.x, hit.y, hit.z], [d.x * s, d.y * s, d.z * s], j.radius * 0.8)
      }
      dropAt(hit.x, hit.y)
      break
    }
    // The whole session button counts, so a tap near the cat still giggles.
    tapped()
  }

  /** Reduced motion: no physics; pose the goal shape straight from rest. */
  const pose = (s: Soft, centre: Vec3) => {
    const { jelly, rest, rest0 } = s
    const sc = jelly.scale
    const [qx, qy, qz] = jelly.squash
    for (let i = 0; i < rest.length; i += 3) {
      jelly.x[i] = centre[0] + (rest[i] - rest0[0]) * sc * qx
      jelly.x[i + 1] = centre[1] + (rest[i + 1] - rest0[1]) * sc * qy
      jelly.x[i + 2] = centre[2] + (rest[i + 2] - rest0[2]) * sc * qz
    }
    jelly.center[0] = centre[0]
    jelly.center[1] = centre[1]
    jelly.center[2] = centre[2]
  }

  // ── Composite: the cat's pigment and the washes, laid on the paper ──
  //    scene pass (absorbance) → washes → granulation → paper light → day /
  //    night → vignette.
  const pipeline = new THREE.RenderPipeline(renderer)
  const scenePass = pass(scene, camera)
  const catTex = scenePass.getTextureNode('output')
  /**
   * The masking fluid's reach round the cat: the cat's picture averaged over
   * about 20 CSS px, kept at a sixteenth of its size (mipmapping the
   * full-size pass every frame cost a tenth of the frame). It reads the
   * pass's last picture, a frame behind, which nobody sees on a breathing cat.
   * The fluid went on by hand: its reach wanders round the cat, and on the
   * shadow side it gave out in a place or two, where the wash ran back to
   * the fur (the noise is broad, so it costs nothing at this size). x is the
   * reach the washes meet; y is the same reach where it held, for the
   * breath stroke, which runs just under the paws on the exhale.
   */
  const lastPicture = texture(scenePass.renderTarget.texture)
  const catNear = rtt(
    Fn(() => {
      let sum: V4 = vec4(0)
      for (const i of [-1.5, -0.5, 0.5, 1.5]) {
        for (const j of [-1.5, -0.5, 0.5, 1.5]) sum = sum.add(lastPicture.sample(uv().add(vec2(i, j).mul(5).div(uPx))).level(float(0)))
      }
      const sp = vec2(uv().x.mul(uAspect), uv().y)
      const reach = mix(0.55, 2.2, noise(sp.mul(1.5).add(0.37)).level(float(0)).r)
      const fromCat = sp.sub(vec2(uCentre.x.mul(uAspect), uCentre.y))
      const shadowSide = saturate(dot(fromCat.div(length(fromCat).add(1e-4)), vec2(0.53, 0.85)))
      const gaveOut = smoothstep(0.66, 0.74, noise(sp.mul(0.8).add(0.71)).level(float(0)).r).mul(smoothstep(0.35, 0.75, shadowSide))
      const avg = sum.div(16)
      const held = max(mean(abs(avg.rgb)), abs(avg.a)).div(reach)
      return vec4(held.mul(float(1).sub(gaveOut)), held, 0, 1)
    })(),
    null,
    null,
    { resolutionScale: 1 / 16 },
  )
  /**
   * The breath stroke: the session's progress, brushed on the paper (the
   * shapes of BloomAnchor's SVG, which stands in when the scene can't draw).
   * Loaded where it starts, it runs drier round the circuit, never dry: the
   * bristles part into long streaks along the stroke, softly; a bead of wet
   * paint rides at the brush. A pencil line underneath shows the whole way round. Where
   * it passes behind the cat it narrows to a point at the masking fluid
   * (`heldAt`, 0 clear … 1 under the fluid, at an offset from `sp`), as at
   * the brush. Returns the stroke's density and the pencil's, at an
   * aspect-corrected screen point
   * (call it inside a `Fn`: it branches, so the stroke costs nothing away
   * from its path).
   */
  const breathStroke = (sp: V2, tooth: F, heldAt: (off: V2) => F): { paint: F; pencil: F } => {
    const paint = float(0).toVar()
    const pencil = float(0).toVar()
    {
      // In the SVG's units (200 across the anchor), y down, from its centre.
      const rel = sp.sub(vec2(uCentre.x.mul(uAspect), uCentre.y)).div(uStroke.z)
      const turn = fract(atan(rel.x, rel.y.negate()).div(Math.PI * 2).add(1))
      // The ring: radius 88, starting at the top.
      const ringD = length(rel).sub(88)
      // The box: half-size 78 with corners of 18, starting low on the left
      // edge going up. Each quadrant is turned onto the top right one, where
      // the way round is the corner's x, then down its side, then round it.
      const K = 60
      const RC = 18
      const P = 8 * K + 2 * Math.PI * RC
      const quarter = floor(turn.mul(4))
      const qc = cos(quarter.mul(Math.PI / 2))
      const qs = sin(quarter.mul(Math.PI / 2))
      const r2 = vec2(qc.mul(rel.x).add(qs.mul(rel.y)), qs.negate().mul(rel.x).add(qc.mul(rel.y)))
      const cc = clamp(r2, -K, K)
      const dd = r2.sub(cc)
      const boxD = length(dd).sub(RC)
      const way = cc.x.add(cc.y.add(K)).add(clamp(atan(dd.y, dd.x).add(Math.PI / 2), 0, Math.PI / 2).mul(RC))
      const boxTurn = fract(quarter.mul(P / 4).add(way).sub(5 * K + 1.5 * Math.PI * RC).div(P).add(1))
      const isBox = uStroke.x.greaterThan(1.5)
      const dist = select(isBox, boxD, ringD)
      const s = select(isBox, boxTurn, turn)
      const len = select(isBox, float(P), float(Math.PI * 2 * 88))
      If(uStroke.x.greaterThan(0.5).and(abs(dist).lessThan(8)), () => {
        // The fluid's hold, looked for along the stroke up to 28 px either
        // way: wherever the stroke meets the fluid it narrows to a point over
        // that stretch, however steeply the fluid's reach climbs (round a
        // thin ear tip, within a few px).
        const u = normalize(dd)
        const across = select(isBox, vec2(qc.mul(u.x).sub(qs.mul(u.y)), qs.mul(u.x).add(qc.mul(u.y))), normalize(rel))
        const step = vec2(across.y.negate(), across.x).mul(7).div(uPx.y)
        let masked = heldAt(vec2(0, 0))
        for (const k of [1, 2, 3, 4]) {
          for (const way of [-k, k]) masked = max(masked, heldAt(step.mul(way)).sub(k * (7 / 32)))
        }
        // How far past the brush, and how far short of where it touched down.
        const ahead = s.sub(uStroke.y).mul(len)
        const back = float(1).sub(s).mul(len)
        // The touch-down: the brush pressed in, so the stroke starts as a
        // teardrop, half as wide again, round behind and narrowing to the
        // stroke over 7 units (≈17 px) ahead.
        const behindStart = s.greaterThan(0.5).and(back.lessThan(8))
        const pressed = select(behindStart, float(1), float(1).sub(smoothstep(0, 7, s.mul(len))))
        /** Distance along the stroke from the touch-down, running on behind it (no seam where `s` wraps). */
        const along = select(behindStart, back.negate(), s.mul(len))
        const load = mix(float(1).sub(s.mul(0.55)), float(1), pressed)
        // The hand wanders a little off the line and presses unevenly.
        const hand = texture(noiseTex, vec2(s.mul(5), 0.37)).level(float(0))
        const press = texture(noiseTex, vec2(along.mul(0.03), 0.71)).level(float(0)).r
        const v = dist.sub(hand.r.sub(0.5).mul(2.4))
        const W0 = mix(float(1.9), float(3.1), load).mul(hand.g.mul(0.3).add(0.8)).mul(press.mul(0.3).add(0.85))
        // The head narrows to the brush's tip as it travels (not where it
        // nears the touch-down again).
        const tip = max(mix(0.4, 1, smoothstep(0, W0.mul(3), ahead.negate())), pressed)
        const W = W0.mul(pressed.mul(0.45).add(1)).mul(tip).mul(float(1).sub(masked)).max(1e-3)
        // Round where the brush touched down and at its tip; the edges catch
        // on the paper's peaks.
        const r = min(length(vec2(max(ahead, 0), v)), select(s.greaterThan(0.5), length(vec2(back, v)), float(1e3)))
        const edge = r.div(W)
        const shape = float(1).sub(smoothstep(0.7, 1, edge.mul(tooth.mul(-0.14).add(1))))
        // A few bristle bundles across the stroke, each a long streak along
        // it. As the brush runs drier the gaps between them open (by the end
        // about half the stroke), with soft edges.
        const bristles = texture(noiseTex, vec2(along.mul(0.004), v.div(W).mul(0.3))).level(float(0)).g
        const dry = float(1).sub(load).div(0.55)
        const gaps = mix(float(-0.25), float(0.55), pow(dry, 1.5))
        const deposit = smoothstep(gaps.sub(0.1), gaps.add(0.1), bristles)
        // A wet stroke dries darker at its edges and shows its bristles (by
        // moonlight more strongly: there the glow evens out a load); the
        // bead at the brush is wettest. The pressed touch-down was the
        // wettest of all: its pigment ran to its edge and dried there in a
        // soft pool round a paler middle.
        const rim = smoothstep(0.55, 0.95, edge).mul(load.mul(0.55).add(pressed.mul(0.3)))
        // (Behind the touch-down the brush is the whole stroke away.)
        const toBrush = select(behindStart.and(s.greaterThan(uStroke.y)), along.sub(uStroke.y.mul(len)), ahead)
        const bead = smoothstep(-14, 0, toBrush).mul(0.35)
        const body = load
          .mul(0.5)
          .add(0.45)
          .mul(bristles.sub(0.5).mul(mix(0.5, 1.1, uNight)).add(1))
          .mul(press.mul(0.3).add(0.85))
          .mul(float(1).sub(pressed.mul(0.35)))
        // The brush lands softly: a fresh stroke darkens over its first stretch
        // instead of starting as a dark blot.
        const landing = smoothstep(0, 0.1, uStroke.y).mul(0.65).add(0.35)
        // (A line narrowed to nothing still lands on a pixel centred on it.)
        const gone = float(1).sub(smoothstep(0.85, 1, masked))
        paint.assign(shape.mul(deposit).mul(body.add(rim).add(bead)).mul(landing).mul(gone))
        pencil.assign(float(1).sub(smoothstep(0.2, 0.6, abs(dist))).mul(smoothstep(-0.4, 0.6, tooth)).mul(float(1).sub(masked)))
      })
    }
    return { paint, pencil }
  }

  const composite = (wet: BloomSim | null) => {
    const st = screenUV
    const sp = vec2(st.x.mul(uAspect), st.y)
    const paperHere = paperAt(st)
    const tooth = paperHere.g.sub(0.5).mul(2) // −1 valley … 1 peak
    const broad = paperHere.b.sub(0.5).mul(2)
    // The cat's paint wanders with the paper and bleeds a pixel into it.
    // The heavier of two neighbouring paints bleeds over the lighter whole,
    // not channel by channel, or an amber iris against a blue rim bleeds to
    // green.
    const flow = noise(sp.mul(4.3).add(vec2(T.mul(0.01), 0)))
    const wobble = vec2(flow.r, flow.g).sub(0.5).mul(0.0032)
    const sa = catTex.sample(st.add(wobble))
    // By moonlight the lines are thinner than the day's bleed reaches, so a
    // bleed that far drew each one twice: there it stays within a pixel.
    const sb = catTex.sample(st.add(wobble.mul(mix(-1.3, 0.5, uNight))).add(vec2(0.0006, -0.0005)))
    const here = max(sa.rgb, vec3(0))
    const bleed = max(sb.rgb.mul(0.85), vec3(0))
    const heavier = smoothstep(-0.03, 0.03, mean(bleed).sub(mean(here)))
    const cat = vec4(mix(here, bleed, heavier).add(min(sa.rgb, vec3(0))), max(sa.a, sb.a))
    const ink = max(cat.a, 0)
    /** Moonlit fur: pale passages at night, flagged as negative ink. */
    const moonlit = saturate(cat.a.negate())

    // Granulation: pigment settles out of the water into the paper's
    // valleys and leaves its peaks pale; it clumps a little (flocculation).
    // By moonlight too: softer, the glowing fur reads airbrushed.
    const floc = noise(sp.mul(9.5)).b.sub(0.5).mul(0.5)
    const settle = float(1).sub(tooth.mul(0.62)).add(floc).sub(broad.mul(0.12)).max(0.15)
    // Where the cat is painted at all (glints included). The pool lies on the
    // paper beside and under it, never over it: the paws' and tail's own
    // contact shade darkens where they touch.
    const covered = smoothstep(0.004, 0.03, max(mean(abs(cat.rgb)), abs(cat.a)))
    // Masking fluid over the cat and about 10 px round it: the washes leave
    // bare paper there, so by day the cat never dissolves into its bloom. The
    // cat spread over its neighbourhood (catNear) slopes away from it; the
    // fluid's edge sits partway down that slope (near its foot it would trace
    // the small picture's square texels) and catches the tooth. By moonlight
    // bare paper is dark, and a full margin would cut the cat out like a
    // sticker: there it is narrow.
    const near = catNear.sample(st)
    const catches = tooth.mul(0.25).add(1)
    const margin = smoothstep(0.08, 0.16, near.x.mul(catches))
    const reserve = max(margin.mul(mix(1, 0.35, uNight)), covered)
    const { paint: w, lead } = washes(st, tooth, wet, reserve)
    // Pigment still in the water hasn't settled into the tooth yet.
    const wetness = saturate(w.w.mul(2))
    const settleWash = mix(settle, mix(float(1), settle, 0.35), wetness)
    const aCat = max(cat.rgb, vec3(0)).mul(mix(1, settle, 0.55))
    const shade = w.z.mul(settle).mul(float(1).sub(covered))
    // Granulation by pigment and load: the masstone settles hard into the
    // valleys, the glaze is a stain and barely does, and a heavy wash fills
    // the tooth, so it granulates less.
    const fill = smoothstep(0.3, 1.0, w.x.add(w.y)).mul(0.6)
    const granulate = (k: number) => settleWash.sub(1).mul(float(1).sub(fill).mul(k)).add(1)
    const aWash = uAMass.mul(w.x).mul(granulate(0.9)).add(uAGlaze.mul(w.y).mul(granulate(0.45)))
    const sparkle = saturate(min(min(cat.r, cat.g), cat.b).negate())
    const inkShare = saturate(ink.div(max(mean(max(cat.rgb, vec3(0))), 1e-3)))
    // The breath stroke and its pencil line lie on the paper behind the cat.
    // They taper out at the white margin the washes leave, where the fluid
    // held (y). On the exhale the ring runs just under the paws, along that
    // margin's soft edge: straight below the cat the fluid was laid over
    // the ground line too, so no sliver of the ring shows between the paws.
    const fromCentre = sp.sub(vec2(uCentre.x.mul(uAspect), uCentre.y))
    const below = smoothstep(0.8, 0.92, fromCentre.y.div(length(fromCentre).add(1e-4)))
    const lift = catches.mul(below.mul(1.5).add(1))
    const stroke = breathStroke(sp, tooth, (off) =>
      smoothstep(0.02, 0.1, catNear.sample(st.add(vec2(off.x.div(uAspect), off.y))).level(float(0)).y.mul(lift)),
    )
    const behind = float(1).sub(covered)
    const aStroke = uAMass.mul(stroke.paint.mul(0.75).mul(behind))
    const pencil = stroke.pencil.mul(behind)
    const aPaint = aWash.add(aStroke).add(aCat.mul(float(1).sub(inkShare)))
    const aAll = aWash.add(aStroke).add(vec3(pencil.mul(0.2))).add(aCat).add(uAMass.mul(0.75).add(uAGlaze.mul(0.25)).mul(shade.mul(0.42))).sub(vec3(sparkle.mul(0.4)))

    // Day. The page's `.bf-paper` multiplies its lit tooth over the canvas at
    // half strength (in sRGB, so squared-ish in linear light). Thin paint lets
    // the tooth show; thick paint fills it. Where the page's own layer is on
    // top, the scene undoes it under thick paint; where it isn't (full
    // screen), the scene lights the bare tooth itself.
    const density = aAll.x.add(aAll.y).add(aAll.z).div(3).max(0)
    // Water fills the tooth too, so a wet wash reads smoother than a dry one.
    const thick = max(smoothstep(0.15, 1.4, density), wetness.mul(0.6))
    const toothLight = pow(vec3(...PAPER_LIGHT_TINT).mul(paperHere.r).mul(0.5).add(0.5), vec3(2.2))
    const day = paperDay.mul(pow(toothLight, vec3(uOwnPaper.sub(thick)))).mul(exp(aAll.negate()))

    // Night: ink-blue paper and luminous pigment. Paint glows in its own hue
    // (the light it doesn't absorb), brighter where it's thicker, so wet
    // edges, granulation and glazes all read as light; moonlit fur glows a
    // paler tint of its own hue (the moon's lilac would read as a stain on
    // it). Ink and shade stay dark; glints catch the moon.
    const glowDensity = mean(aPaint).max(0)
    /** The colour a pigment glows (the light it lets through, normalised). */
    const glowOf = (a: V3) => mix(exp(a.div(max(max(a.x, a.y), a.z).add(0.05)).mul(-3.2)), vec3(1), 0.06)
    const hue = pow(glowOf(aPaint), vec3(float(1).sub(moonlit.mul(0.6))))
    // The washes glow dimmer than the cat: dried ones at 30%, the wet
    // front and fresh paint at up to 75%, so the cat leads.
    const washShare = saturate(mean(aWash).div(max(glowDensity, 1e-3)))
    // The breath stroke glows a step below the cat's lit fur, short of where
    // the glow saturates, so its dry streaks show by moonlight as by day.
    const strokeShare = saturate(mean(aStroke).div(max(glowDensity, 1e-3)))
    const dim = mix(float(1), mix(0.3, 0.75, lead), washShare).mul(mix(1, 0.85, strokeShare))
    const depth = mix(glowDensity.mul(glowDensity.add(0.3)).mul(1.5), glowDensity.mul(0.95), strokeShare)
    // Thin washes glow faintly, their drying edges and the cat's lit fur
    // brightly. The glow saturates where the paint is thick, flattening its
    // granulation, so the pigment's clumps modulate it directly.
    const glow = hue.mul(float(1).sub(exp(depth.negate()))).mul(dim).mul(floc.mul(0.6).add(0.95))
    // By moonlight the tooth is its fine relief, not lit from one side (that
    // reads as a diagonal twill on the dark sheet), as the page's own does.
    const nightTooth = mix(1, float(1).add(tooth.mul(0.1)), uOwnPaper)
    // Line work is the masstone's own deep tint, not black, and only a full
    // load covers: where the dry brush broke on the tooth the glow shows
    // between, as the paper does by day. Heavier ink (the pupils) goes darker.
    const lineInk = mean(aInk)
    const inkDark = glowOf(uAMass).mul(0.13).mul(exp(max(ink.sub(lineInk), 0).mul(-1.5)))
    const night = mix(
      paperNight
        .mul(nightTooth)
        .mul(float(1).sub(saturate(shade.mul(0.55))))
        .mul(exp(glowDensity.mul(-0.1)))
        .add(glow),
      inkDark,
      pow(saturate(ink.div(lineInk)), 1.8),
    )
      .add(color(PAINT.moonGlint).mul(sparkle.mul(0.9)))
      // The pencil catches the moon in the sheet's own blue: a neutral grey
      // on the navy reads warm, as a pink hairline.
      .add(paperNight.mul(pencil.mul(2.6)))

    const vd = length(st.sub(0.5).mul(vec2(1, 0.9)))
    const vig = mix(1, mix(0.9, 0.78, uNight), smoothstep(0.42, 0.98, vd).mul(uVignette))
    // Uniform branches. Only the theme crossfade needs both full-screen
    // optical models. Keep the texture reads and derivatives shared.
    const sheet = vec3(0).toVar()
    If(uNight.lessThan(1), () => {
      sheet.assign(day)
    })
    If(uNight.greaterThan(0), () => {
      sheet.assign(mix(sheet, night, uNight))
    })
    return vec4(sheet.mul(vig), 1)
  }
  // The main bloom runs as wet paint where the GPU can compute and nobody
  // asked for stillness; `?quality=base|high` forces a tier (for comparing).
  const forced = new URLSearchParams(location.search).get('quality')
  const webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true
  if (webgpu && !reducedMotion && forced !== 'base') {
    sim = createBloomSim(renderer, {
      toScreen: (q) => gridAt.add(q.mul(mainScale)),
      centre: toMain(mainAt(spread)),
      edge: (p) => bloomEdge(p, 0).d,
      tooth: (p) => paperAt(vec2(p.x.div(uAspect), p.y)).g,
      swirl: (p) => noise(p.mul(2.4).add(drift.mul(4))).r,
      // The paper starts with the stain the last exhale left: as far as the
      // breath settles, at half the load.
      seed: (p) => vec2(driedBloom(p, 0, float(BREATH_SPREAD.rest)).mul(0.5), 0),
      restEdge: (p) => bloomEdge(p, 0, float(BREATH_SPREAD.rest)).d,
      spread,
    })
  }
  pipeline.outputNode = Fn(() => composite(sim))()
  onShed(() => {
    if (!sim) return false
    pipeline.outputNode = Fn(() => composite(null))()
    pipeline.needsUpdate = true
    sim.dispose()
    sim = null
    return true
  })
  let wash = { spread: 0, breath: 0, wet: 0.5 }
  // ── Frame ────────────────────────────────────────────────────────
  const massTarget = rgb(opts.pigment.mass)
  const glazeTarget = rgb(opts.pigment.glaze)
  let nightTarget = opts.night ? 1 : 0
  let first = true

  const springPop = (x: number, v: number, target: number, dt: number): [number, number] => {
    if (reducedMotion || dt === 0) return [target, 0]
    // Shrinking is quick and crisp; growing overshoots like a balloon.
    const k = target > x ? 170 : 260
    const c = target > x ? 11 : 24
    v += (k * (target - x) - c * v) * dt
    return [Math.max(0, x + v * dt), v]
  }

  /**
   * Grabbed, a body goes loose: its anchor lets it be carried off and it turns
   * gooier, so it stretches toward the finger. Let go, the anchor firms up
   * fast (it boings home) but the goo settles slowly (it wobbles on arrival).
   * Bodies with a floor squash when they land on the paper.
   */
  const loosen = (s: Soft, dt: number, floorY: number | null) => {
    const on = held === s.jelly
    s.grab = on ? 1 : ease(s.grab, 0, 5, dt)
    s.wobble = on ? 1 : ease(s.wobble, 0, 1.1, dt)
    const j = s.jelly
    const { k, c, stiffness, beta, minK } = s.firm
    j.anchor!.k = k * (1 - (1 - minK) * s.grab)
    j.anchor!.c = c * (1 - 0.55 * s.wobble)
    j.stiffness = stiffness * (1 - 0.5 * s.wobble)
    // Gooey once let go (linear deformation would also let it spin while held).
    j.beta = Math.min(0.85, beta + 0.35 * (s.wobble - s.grab))
    // Held, it stays upright and stretches toward the finger instead of tumbling.
    j.upright = s.firm.upright + 0.3 * s.grab
    j.floor = floorY === null ? null : floorY + s.bottom * j.scale * j.squash[1] - 0.03 * U
  }
  const vel: Vec3 = [0, 0, 0]
  /**
   * The yarn ball against one of the cat's bodies, both taken as circles on
   * the paper plane. The ball takes the whole correction (the cat is anchored)
   * and nearly all of the bounce; a hard hit makes the cat flinch.
   */
  const bump = (cat: Jelly, r: number, t: number) => {
    const j = yarn!.jelly
    const dx = j.center[0] - cat.center[0]
    const dy = j.center[1] - cat.center[1]
    const d = Math.hypot(dx, dy)
    const reach = r + YARN_R * U
    if (d >= reach || d < 1e-5) return
    const nx = dx / d
    const ny = dy / d
    j.translate(nx * (reach - d), ny * (reach - d), 0)
    const hit = bodyImpulse(cat, j, nx, ny, 0, { wa: 0.12, wb: 0.88, ra: r, rb: YARN_R * U, restitution: 0.45, friction: 0.4, spinA: false })
    if (hit > 2.4 * U && held !== j) bonkedUntil = t + 0.32
  }
  /** Throw, roll and bounce the yarn ball; the cat's exhale nudges it and the paper's hollow rolls it back. */
  const playYarn = (dt: number, t: number, exhale: number) => {
    const s = yarn!
    const j = s.jelly
    const r = YARN_R * U
    j.floor = paperY()
    const restX = home[0] + YARN_X * U
    if (held !== j) {
      const dx = j.center[0] - home[0]
      const onPaper = j.contacts > 0
      // A shallow hollow in the paper brings it back beside the cat.
      j.velocity(vel)
      j.kick((-(j.center[0] - restX) * (onPaper ? 5 : 1.5) - (onPaper ? 2.4 * vel[0] : 0)) * dt, 0, 0)
      if (onPaper && Math.abs(dx) < 1.5 * U) j.kick(Math.sign(dx || -1) * 1.1 * U * exhale * dt, 0, 0)
    }
    j.step(dt)
    if (form === 'cat' ? pop.cat > 0.5 : pop.puff > 0.5) {
      if (form === 'cat') {
        bump(body!.jelly, 0.6 * U * body!.jelly.scale, t)
        bump(head!.jelly, 0.5 * U, t)
      } else bump(puff!.jelly, 0.84 * U * puff!.jelly.scale, t)
    }
    // Stay on the cat's plane and inside the picture.
    j.velocity(vel)
    const halfW = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * (CAM_Z - j.center[2]) * camera.aspect
    const over = Math.abs(j.center[0]) - (halfW - r)
    const side = Math.sign(j.center[0])
    j.translate(over > 0 ? -side * over : 0, 0, home[2] + YARN_Z * U - j.center[2])
    j.kick(over > 0 && vel[0] * side > 0 ? -1.5 * vel[0] : 0, 0, -vel[2])
    // Lost (thrown far out of the picture, or the tab slept mid-flight): put it back.
    if (!(j.center[1] > j.floor - 2 * U && j.center[1] < j.floor + 40 * U)) restYarn()

    const busy = held === j || Math.hypot(vel[0], vel[1]) > 1.1 * U
    watch = ease(watch, busy ? 1 : 0, busy ? 9 : 1.6, dt)
    if (busy) watchSide = Math.max(-1, Math.min(1, (j.center[0] - home[0]) / U))
  }
  const shadowAt = new THREE.Vector3()
  /** Lift the contact shadow and follow the body on screen. */
  const castShadow = (j: Jelly, restY: number) => {
    shadowAt.set(j.center[0], home[1] + BODY_Y * U, 0).project(camera)
    uShadowX.value = shadowAt.x * 0.5 + 0.5
    uLift.value = Math.max(0, (j.center[1] - restY) / U)
  }

  const frame = (dt: number) => {
    clock += dt
    const t = now()
    const sample = read()
    const a = sample.amplitude
    uStroke.value.x = strokeKind
    uStroke.value.y = strokeKind === 2 ? sample.cycle : sample.progress
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 2.5)
    massColor.lerp(massTarget, k)
    glazeColor.lerp(glazeTarget, k)
    absorbance(massColor, uAMass.value)
    absorbance(glazeColor, uAGlaze.value)
    uNight.value += (nightTarget - uNight.value) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 4))
    if (Math.abs(nightTarget - uNight.value) < 1e-4) uNight.value = nightTarget
    catNear.setResolutionScale(1 / (16 * renderer.getPixelRatio()))
    uBreath.value += (a - uBreath.value) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 6))
    if (sim && dt > 0) {
      // The wash is brushed wetter while the breath comes in, holds when it's
      // held full, and dries as it goes out.
      const spreadNow = spreadAt(uBreath.value)
      const rising = uBreath.value - wash.breath
      const grow = Math.max(0, spreadNow - wash.spread) / dt / spreadNow
      const wetTarget = rising > 1e-4 ? 1 : sample.hold && a > 0.5 ? wash.wet : 0.1
      wash = { spread: spreadNow, breath: uBreath.value, wet: ease(wash.wet, wetTarget, rising > 1e-4 ? 2.5 : 0.45, dt) }
      sim.step({ dt, grow, wet: wash.wet, inject: Math.max(0, rising) })
    }
    if (!reducedMotion) uDropAge.value = Math.min(1, uDropAge.value + dt / 2.6)
    if (!body || !head || !puff) return

    // Which way is the breath going? (Works per tick under reduced motion.)
    if (Math.abs(a - lastAmp) > 1e-4) dir = a > lastAmp ? 1 : -1
    lastAmp = a
    if (sample.hold && !wasHold) holdStart = t
    wasHold = sample.hold
    const full = a > 0.5
    const phase = sample.hold ? (full ? 'full' : 'empty') : dir > 0 ? 'in' : 'out'
    const poked = t < pokedUntil
    const sighBell = Math.sin(Math.PI * smooth01(sample.progress))

    // Morph: shrink the old form, then pop the new one in after the splash.
    const since = t - morph.at
    const showCat = morph.to === 'cat' ? since > 0.28 : false
    const showPuff = morph.to === 'puff' ? since > 0.28 : false
    ;[pop.cat, pop.vCat] = springPop(pop.cat, pop.vCat, showCat ? 1 : 0, dt)
    ;[pop.puff, pop.vPuff] = springPop(pop.puff, pop.vPuff, showPuff ? 1 : 0, dt)
    if (reducedMotion) {
      pop.cat = form === 'cat' ? 1 : 0
      pop.puff = form === 'puff' ? 1 : 0
    }
    catGroup.visible = pop.cat > 0.01
    puffGroup.visible = pop.puff > 0.01
    uFloorY.value = home[1] + BODY_Y * U + body.bottom
    if (!catGroup.visible) uHeadS.value.w = uBodyS.value.w = 0.001

    // Blinks and twitches (idle life; none mid-hold so the stillness reads).
    if (!reducedMotion && t > nextBlink) {
      blinkUntil = t + 0.14
      nextBlink = t + (Math.random() < 0.2 ? 0.3 : 2.6 + Math.random() * 3.4)
    }
    if (!reducedMotion && t > nextTwitch) {
      twitch = { side: Math.random() < 0.5 ? -1 : 1, until: t + 0.18 }
      nextTwitch = t + 3.5 + Math.random() * 5
    }
    const blinking = t < blinkUntil && phase !== 'empty' && !poked

    // ── Face targets ──
    let target: Face
    const holding = held !== null && held !== yarn?.jelly
    const bonked = t < bonkedUntil
    const watching = watch > 0.4
    if (form === 'cat') {
      target = holding
        ? face({ open: 1.25, pupil: 0.1, mouth: 0.4, blush: 0.7, ear: 0.45, whisker: 0.16 })
        : poked
        ? face({ open: 0, lid: -1, mouth: 0.45, blush: 0.9, ear: 0.3, whisker: 0.12 })
        : bonked
        ? face({ open: 0, lid: 1, mouth: 0.2, blush: 0.6, ear: -0.5, whisker: -0.1 })
        : watching
        ? face({ open: 1.22, pupil: 0.14, blush: 0.35, ear: 0.5, whisker: 0.15 })
        : phase === 'in'
          ? face({ open: 0.95 + 0.25 * a, pupil: 0.2, blush: 0.2, ear: 0.35 * a, whisker: 0.1 * a })
          : phase === 'full'
            ? face({ open: 1.05, pupil: 0.25, blush: 0.55, ear: 0.3, whisker: 0.1, puff: 1 })
            : phase === 'out'
              ? // Eyes closed in a relaxed ‿ and a soft, small sigh: half-open
                // eyes over a wide mouth read as grumpy or startled.
                face({ open: 0, lid: 1, pupil: 0.6, mouth: 0.4 * sighBell, blush: 0.3, ear: -0.4 * (1 - a), whisker: -0.12 * (1 - a) })
              : face({ open: 0, lid: -1, pupil: 0.6, blush: 0.35, ear: -0.25, whisker: -0.1 })
    } else {
      target = holding
        ? face({ open: 0, squint: 1, mouth: 0.7, blush: 1 })
        : poked
        ? face({ open: 0, lid: -1, mouth: 0.4, blush: 1 })
        : bonked
        ? face({ open: 0, squint: 1, mouth: 0.3, blush: 0.8 })
        : watching
        ? face({ open: 1.1, mouth: 0.3, blush: 0.7 })
        : phase === 'in'
          ? face({ open: 0, squint: 1, mouth: 0.35 + 0.65 * Math.min(1, sighBell + 0.4), blush: 0.4 })
          : phase === 'full'
            ? face({ open: 1, mouth: 0, blush: 0.9, puff: 1 })
            : phase === 'out'
              ? face({ open: 0.85, mouth: 0.45 * sighBell, blush: 0.5 })
              : face({ open: 0, lid: -1, blush: 0.5 })
    }
    // Startles (a poke, a bonk, a grab) read at once; breath faces drift.
    const r = poked || bonked || holding ? 20 : 7
    f.open = ease(f.open, blinking ? 0 : target.open, blinking ? 60 : r, dt)
    f.lid = ease(f.lid, blinking ? 1 : target.lid, 14, dt)
    f.squint = ease(f.squint, blinking ? 0 : target.squint, 14, dt)
    f.pupil = ease(f.pupil, target.pupil, 3, dt)
    f.mouth = ease(f.mouth, target.mouth, 9, dt)
    f.blush = ease(f.blush, target.blush, 4, dt)
    f.whisker = ease(f.whisker, target.whisker, 5, dt)
    f.ear = ease(f.ear, target.ear, 8, dt)
    f.puff = ease(f.puff, target.puff, 5, dt)
    uOpen.value = f.open
    uLid.value = f.lid
    uSquint.value = f.squint
    uPupil.value = f.pupil
    uMouth.value = f.mouth
    uBlush.value = f.blush
    uWhisker.value = f.whisker
    // The roots follow the expression. Flexible tips catch up a beat later.
    whiskerTip = ease(whiskerTip, f.whisker, 6, dt)
    uBend.value = (whiskerTip - f.whisker) * 3.2 - 0.24 + f.puff * 0.14

    const shiver = sample.hold && !reducedMotion ? 0.012 * Math.sin(clock * 9.5) + 0.005 * Math.sin(clock * 15.1) : 0
    const sway = reducedMotion ? 0 : 0.01 * Math.sin(clock * 1.3) + 0.006 * Math.sin(clock * 2.3 + 1.1)

    // ── Cat ── (only the form on screen is simulated)
    if (catGroup.visible) {
      const bj = body.jelly
      const hj = head.jelly
      const p = pop.cat
      // Chest swells on the inhale; shoulders settle on the exhale.
      bj.scale = p * (1 + 0.1 * a)
      bj.squash[0] = 1 + 0.06 * a + sway + shiver
      bj.squash[1] = 1 + 0.05 * a - 0.04 * (1 - a) * (phase === 'out' ? 1 : 0.5) - sway - shiver * 0.8
      bj.squash[2] = 1 + 0.08 * a
      hj.scale = p * (1 + 0.02 * a)
      hj.squash[0] = 1 + 0.07 * f.puff + shiver * 0.6
      hj.squash[1] = 1 - 0.03 * f.puff
      hj.squash[2] = 1 + 0.04 * f.puff
      // The head nods up on the inhale, bows on the exhale, tilts when poked.
      // It turns and cocks its head toward a moving yarn ball.
      euler.set(-0.12 * (a - 0.5) + (phase === 'empty' ? 0.06 : 0), 0.3 * watch * watchSide, (poked ? 0.12 * Math.sin(t * 18) : 0.04 * Math.sin(clock * 0.7)) - 0.1 * watch * watchSide)
      quat.setFromEuler(euler)
      if (reducedMotion) {
        pose(body, bj.anchor!.target)
      }
      loosen(body, dt, home[1] + BODY_Y * U)
      loosen(head, dt, null)
      castShadow(bj, bj.anchor!.target[1])
      bj.attach(headMount, tmp)
      head.jelly.anchor!.target = [tmp[0], tmp[1], tmp[2]]
      if (reducedMotion) pose(head, tmp)
      else {
        hj.uprightTarget[0] = quat.x
        hj.uprightTarget[1] = quat.y
        hj.uprightTarget[2] = quat.z
        hj.uprightTarget[3] = quat.w
        bj.step(dt)
        hj.step(dt)
      }
      syncJellyGeometry(body.geo)
      syncJellyGeometry(head.geo)
      // Where each body sits, for the contact shade the other paints.
      uBodyS.value.set(bj.center[0], bj.center[1], bj.center[2], 0.6 * U * bj.scale)
      uHeadS.value.set(hj.center[0], hj.center[1], hj.center[2], 0.52 * U * hj.scale)

      // Ears: on the head, perk with the breath, flick on a twitch.
      quat2.set(...hj.rotation)
      for (const ear of ears) {
        hj.attach([ear.s * 0.31 * U, 0.33 * U, -0.03 * U], tmp)
        ear.g.position.set(tmp[0], tmp[1], tmp[2])
        const flick = t < twitch.until && twitch.side === ear.s ? 0.35 : 0
        euler.set(-0.12 - 0.25 * Math.max(0, -f.ear) + flick * 0.5, 0, -ear.s * (0.34 - 0.18 * f.ear + 0.3 * Math.max(0, -f.ear)))
        ear.g.quaternion.copy(quat2).multiply(quat.setFromEuler(euler))
        ear.g.scale.set(0.19 * U * p, 0.34 * U * p * (1 + 0.12 * f.ear), 0.09 * U * p)
      }
      quat2.set(...bj.rotation)
      for (const paw of paws) {
        bj.attach([paw.s * 0.19 * U, -0.47 * U, 0.4 * U], tmp)
        paw.g.position.set(tmp[0], tmp[1], tmp[2])
        paw.g.quaternion.copy(quat2)
        paw.g.scale.set(0.15 * U * p, 0.1 * U * p, 0.17 * U * p)
      }

      // Tail: wraps round the right side and curls up at the tip. It lifts on
      // the inhale, holds still on holds, and sways on the exhale and at rest.
      const swishTarget = held ? 0.3 * Math.sin(clock * 8) : sample.hold ? 0 : phase === 'out' ? 0.35 * Math.sin(clock * 1.6) : 0.22 * Math.sin(clock * 2.1)
      if (reducedMotion || dt === 0) tailSwish.x = sample.hold ? 0 : 0.1
      else {
        tailSwish.v += (40 * (swishTarget - tailSwish.x) - 7 * tailSwish.v) * dt
        tailSwish.x += tailSwish.v * dt
      }
      const lift = 0.03 + 0.12 * a
      const last = TAIL_PATH.length - 1
      for (let k = 0; k <= last; k++) {
        const w = Math.max(0, (k - (last - 3)) / 3) // 0 … 1 over the last three points
        tailCtl[k][0] = TAIL_PATH[k][0] + tailSwish.x * 0.35 * w * w
        tailCtl[k][1] = TAIL_PATH[k][1] + lift * w * w * w + Math.max(0, tailSwish.x) * 0.08 * w
        tailCtl[k][2] = TAIL_PATH[k][2] - Math.abs(tailSwish.x) * 0.06 * w
      }
      for (let i = 0; i < TAIL_N; i++) {
        tailAt(i / (TAIL_N - 1), tmp)
        bj.attach([tmp[0] * U, tmp[1] * U, tmp[2] * U], tmp)
        spine[i].set(tmp[0], tmp[1], tmp[2])
      }
      // Rings around the spine, carried along by parallel transport.
      nrm.set(0, 1, 0)
      for (let i = 0; i < TAIL_N; i++) {
        tan.subVectors(spine[Math.min(TAIL_N - 1, i + 1)], spine[Math.max(0, i - 1)]).normalize()
        nrm.addScaledVector(tan, -nrm.dot(tan)).normalize()
        bin.crossVectors(tan, nrm)
        const r = tailRadius(i / (TAIL_N - 1)) * U * p
        for (let j = 0; j < TAIL_SIDES; j++) {
          const ang = (j / TAIL_SIDES) * Math.PI * 2
          const c = Math.cos(ang) * r
          const sn = Math.sin(ang) * r
          const o = (i * TAIL_SIDES + j) * 3
          tailPos[o] = spine[i].x + nrm.x * c + bin.x * sn
          tailPos[o + 1] = spine[i].y + nrm.y * c + bin.y * sn
          tailPos[o + 2] = spine[i].z + nrm.z * c + bin.z * sn
        }
      }
      syncJellyGeometry(tailGeo) // any indexed mesh with normals works here
    }

    // ── Puffball ──
    if (puffGroup.visible) {
      const pj = puff.jelly
      const p = pop.puff
      // Huge puff on the inhale; floats while it holds the breath in.
      pj.scale = p * (1 + 0.34 * Math.max(0, a))
      pj.squash[0] = 1 + sway + shiver + 0.04 * f.puff
      pj.squash[1] = 1 - sway - shiver * 0.8
      pj.squash[2] = 1 + 0.03 * f.puff
      const floatT = phase === 'full' ? smooth01((t - holdStart) / 0.8) : 0
      const bob = reducedMotion ? 0 : Math.sin(clock * 2.4) * 0.05
      const target: Vec3 = [home[0], home[1] + (PUFF_Y + 0.08 * a + floatT * (0.14 + bob)) * U, home[2]]
      pj.anchor!.target = target
      loosen(puff, dt, home[1] + PUFF_Y * U)
      castShadow(pj, home[1] + (PUFF_Y + 0.08 * a) * U)
      if (reducedMotion) pose(puff, target)
      else pj.step(dt)
      syncJellyGeometry(puff.geo)

      // Off the paper (floating, held, or flung), the arms flap and feet dangle.
      const groundY = home[1] + (PUFF_Y + 0.08 * a) * U
      const dangle = Math.max(floatT, held === pj ? 1 : 0, smooth01((pj.center[1] - groundY) / (0.2 * U)))
      quat2.set(...pj.rotation)
      const flap = reducedMotion ? 0 : dangle * Math.sin(clock * 15) * 0.55 + (poked ? Math.sin(t * 22) * 0.4 : 0)
      for (const arm of arms) {
        pj.attach([arm.s * 0.86 * U, -0.08 * U, 0.08 * U], tmp)
        arm.g.position.set(tmp[0], tmp[1], tmp[2])
        euler.set(0, 0, arm.s * (0.6 + 0.4 * dangle + flap))
        arm.g.quaternion.copy(quat2).multiply(quat.setFromEuler(euler))
        arm.g.scale.set(0.21 * U * p, 0.15 * U * p, 0.17 * U * p)
      }
      for (const foot of feet) {
        // Feet stay on the paper until it floats, then dangle.
        pj.attach([foot.s * 0.37 * U, -0.8 * U, 0.16 * U], tmp)
        const floorY = home[1] + (PUFF_Y - 0.84) * U
        const fy = dangle > 0.02 ? tmp[1] : Math.max(floorY, Math.min(tmp[1], floorY + 0.05 * U))
        foot.g.position.set(tmp[0], fy, tmp[2])
        euler.set(0.15 + dangle * 0.35, foot.s * 0.32, foot.s * dangle * 0.2)
        foot.g.quaternion.setFromEuler(euler)
        foot.g.scale.set(0.32 * U * p, 0.17 * U * p, 0.42 * U * p)
      }

      // Little clouds of air on the exhale.
      // Not while it's being thrown around: the clouds would trail across its face.
      if (!reducedMotion && form === 'puff' && phase === 'out' && p > 0.5 && dangle < 0.1 && sighBell > 0.15 && t > nextPuff) {
        nextPuff = t + 0.16
        const c = puffs.find((q) => q.life <= 0)
        if (c) {
          pj.attach([0, -0.18 * U, 0.86 * U], tmp)
          c.p.set(tmp[0], tmp[1], tmp[2] + 0.1 * U)
          // Blown off to one side and up, so the clouds don't cover the face.
          const side = (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.5)
          c.v.set(side * U, (0.05 + Math.random() * 0.3) * U, 0.5 * U)
          c.life = 1
          c.size = (0.035 + Math.random() * 0.04) * U
        }
      }
      for (let i = 0; i < AIR_N; i++) {
        const c = puffs[i]
        if (c.life > 0) {
          c.life -= dt / 1.1
          c.p.addScaledVector(c.v, dt)
          c.v.multiplyScalar(Math.exp(-2.2 * dt))
        }
        const s = c.life > 0 ? c.size * (1 + (1 - c.life) * 1.6) * Math.min(1, c.life * 3) : 0
        dummy.position.copy(c.p)
        dummy.scale.setScalar(s)
        dummy.updateMatrix()
        air.setMatrixAt(i, dummy.matrix)
        dummy.scale.setScalar(s * 1.14)
        dummy.updateMatrix()
        airLine.setMatrixAt(i, dummy.matrix)
      }
      air.instanceMatrix.needsUpdate = true
      airLine.instanceMatrix.needsUpdate = true
    }

    // ── Yarn ball ──
    if (yarn && toyGroup.visible) {
      const yj = yarn.jelly
      if (reducedMotion) pose(yarn, [home[0] + YARN_X * U, paperY() + YARN_R * U, home[2] + YARN_Z * U])
      else playYarn(dt, t, phase === 'out' ? sighBell : 0)
      syncJellyGeometry(yarn.geo)
      thread.advance((yj.center[0] - home[0]) / U, (yj.center[1] - paperY()) / U, reducedMotion ? 0 : dt)
      strand.position.set(home[0], paperY(), yj.center[2] - 0.04 * U)
      strand.scale.setScalar(U)
      for (let i = 0; i < KNOTS; i++) {
        const a = Math.max(0, i - 1)
        const b = Math.min(KNOTS - 1, i + 1)
        const dx = thread.x[b] - thread.x[a]
        const dy = thread.y[b] - thread.y[a]
        const w = (0.014 - 0.006 * i / KNOTS) / Math.max(0.001, Math.sqrt(dx * dx + dy * dy))
        ribbon.setXYZ(i * 2, thread.x[i] + dy * w, thread.y[i] - dx * w, 0)
        ribbon.setXYZ(i * 2 + 1, thread.x[i] - dy * w, thread.y[i] + dx * w, 0)
      }
      ribbon.needsUpdate = true
      shadowAt.set(yj.center[0], yj.center[1], yj.center[2]).project(camera)
      uYarn.value.x = shadowAt.x * 0.5 + 0.5
      uYarn.value.y = Math.max(0, (yj.center[1] - YARN_R * U - paperY()) / U)
    }

    pipeline.render()
    if (first) {
      first = false
      onFirstFrame()
    }
  }

  layout()
  if (sim) {
    wash = { spread: spreadAt(uBreath.value), breath: uBreath.value, wet: 0.5 }
    sim.reset()
  }
  await renderer.compileAsync(scene, camera)
  stage.start(frame)

  return {
    setPigment(pigment) {
      massTarget.copy(rgb(pigment.mass))
      glazeTarget.copy(rgb(pigment.glaze))
      stage.requestRender()
    },
    setNight(night) {
      nightTarget = night ? 1 : 0
      stage.requestRender()
    },
    attach(target) {
      const remode = target.mode !== mode
      ;({ host, anchor, ceiling, pointerHost, mode, read, onFirstFrame } = target)
      uVignette.value = target.vignette ? 1 : 0
      uOwnPaper.value = target.ownPaper ? 1 : 0
      strokeKind = target.stroke === 'ring' ? 1 : target.stroke === 'box' ? 2 : 0
      anchorObserver.disconnect()
      anchorObserver.observe(anchor)
      if (ceiling) anchorObserver.observe(ceiling)
      bindPointer()
      stage.setHost(host) // resizes, which re-lays out onto the new anchor
      if (remode) build(U) // calm and play bodies differ in stiffness
      first = true
      stage.requestRender()
    },
    detach() {
      pointer?.dispose()
      pointer = null
      held = null
      anchorObserver.disconnect()
      stage.setHost(null)
      onFirstFrame = () => {}
    },
    poke,
    requestRender: () => stage.requestRender(),
    dispose() {
      clearTimeout(dropTimer)
      clearTimeout(faceTimer)
      pointer?.dispose()
      anchorObserver.disconnect()
      stage.dispose()
      dropSoft(body)
      dropSoft(head)
      dropSoft(puff)
      dropSoft(yarn)
      for (const m of [yarnMat, catBodyMat, catHeadMat, earMat, earInnerMat, pawMat, tailMat, puffMat, footMat, armMat, airMat, shellMat]) m.dispose()
      sphereGeo.dispose()
      coneGeo.dispose()
      strip.dispose()
      strandMat.dispose()
      tailGeo.dispose()
      ;(tailLine.material as THREE.Material).dispose()
      air.dispose()
      airLine.dispose()
      noiseTex.dispose()
      splatterTex.dispose()
      paperTex.dispose()
      sim?.dispose()
      catNear.dispose()
      scenePass.dispose()
      pipeline.dispose()
    },
  }
}
