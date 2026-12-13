/**
 * Lim, the jelly companion. A gumdrop-shaped shape-matching soft body (the
 * shared Jelly toolkit) in a gelatin shader, with painted lidded eyes, a
 * springy tuft, and a small stage of toys: jelly beans to bump, throw and
 * feed to Lim, and a bouncy gumball.
 *
 * The page drives Lim through moods (typing, thinking, talking, …) and
 * one-shot beats (hop on send, babble per streamed chunk, cheer when done).
 * Everything else is Lim's own: anticipation before every jump, stretch in
 * the air, squash + dust + a floor ripple on landing, falling asleep when
 * ignored, getting dizzy when shaken, and a handful of easter eggs (see
 * `stunt`, the poke combo that pops Lim into a litter of mini Lims, and
 * feeding).
 */
import { GelAir } from './gel'
import * as THREE from 'three/webgpu'
import { attribute, float, mix, normalView, normalize } from 'three/tsl'
import { createStage } from '../../three/stage'
import { gumdropRest } from './gumdrop'
import { Jelly, type Vec3 } from '../../three/jelly'
import { skinJelly, skinnedJellyGeometry, syncJellyGeometry } from '../../three/jellyMesh'
import { bindJellyPointer } from '../../three/jellyPointer'
import { QueuePressure } from '../../three/queuePressure'
import { bodyImpulse, reachAlong, shapeCentre, type BodyShape, type Collider } from '../../three/physics'
import { packPit, pitColourOf, pitLayout, pitMeshes, pitPalette, pitTopUp } from '../../three/pitLayout'
import type { PitBody, PitFrame } from '../../three/swarmHost'
import type { PitSim } from './limPit'
import { bodySpeed, dropPit, emptyPit, placePit, pushShare, shockPit, takePit, type PitQueue } from './pitQueue'
import { sound } from '../sound'
import type { Stunt } from '../eggs'
import { ITEMS, MAX_ITEMS, actionsFor, type Action, type ItemSpec, type PlaceSpec, type Shape, type Trait, type Tweak } from '../world/spec'
import { Weather, backdropMaterial, createPlaceUniforms, easePlace } from './env'
import { buildItemModel, bodyRest, createItemMaterials, jellyLook, modelLook, smooth, type ToyLook } from './items'
import { MODELED, catalogKey, itemBounds, loadToyMesh, toyMeshNow } from './toyMesh'
import { QUIRKS, clink, tapTraits, tickTraits, type QuirkToy, type Stage } from './quirks'
import { Fixture, fixtureKind } from './fixtures'
import { SceneryStage } from './scenery'
import { createLighting, type Lighting } from './lighting'
import { createFlash, cueOf, flashStep, hit, swell, type RigInput } from './rig'
import { createPost, type Post } from './post'
import { GIVE_UP_MS, isMobile, median, ours, readFit, saveFit, shed, SOFTEST_DPR, startTier, strike, type Graphics, type Rung, type Strikes, type Tier } from './quality'
import { Pool, Tuft, heartGeometry, starGeometry } from './fx'
import { cameraWatch } from './cameraWatch'
import { reportClientEvent } from '../../lib/telemetry'
import {
  CONFETTI,
  FACES,
  PAL,
  addRestNormals,
  bubbleMaterial,
  dustMaterial,
  col,
  createEyeMaterial,
  createLimUniforms,
  floorGlowMaterial,
  FLOOR_Y,
  floorMaterial,
  gel,
  haloMaterial,
  hullMaterial,
  inkOf,
  limBodyColor,
  limJelly,
  miniCastNode,
  miniLook,
  paintStage,
  pitMaterial,
  plastic,
  rippleMaterial,
  shadowMaterial,
  smoothNormals,
  type Face,
  type FaceName,
  type V3,
} from './limLook'

export type LimMood = 'idle' | 'typing' | 'thinking' | 'talking' | 'happy' | 'sad'
/** Small things the page tells Lim about. */
export type LimReaction = 'key' | 'shout' | 'wink'

/** What the scene is doing while it comes up, in order. */
export type LoadStep = 'gpu' | 'toys' | 'light' | 'warm'

/** A screen rectangle in host px. */
export type BodyBox = { left: number; top: number; right: number; bottom: number }

export type LimSceneOptions = {
  canvas: HTMLCanvasElement
  host: HTMLElement
  reducedMotion: boolean
  night: boolean
  mood: LimMood
  /** A word to float above Lim's head ("boop!", "z", "yum!"). */
  onEmote?: (word: string, kind?: 'bounce') => void
  /** A line for the page to say out loud (its live region): what the stage is doing that a reader cannot see. */
  onNotice?: (line: string) => void
  /** Top of Lim's head in host px, plus px per world unit. */
  onAnchor?: (x: number, y: number, unit: number) => void
  /** The scene has drawn its first, still frame: it is built and warm, and waits for `enter()`. `body` is Lim's
   * silhouette on that frame in host px, for the drawing to land on. */
  onFirstFrame?: (body: BodyBox) => void
  /** How far the scene has come up: `done` runs from 0 to 1 across the steps. */
  onProgress?: (step: LoadStep, done: number) => void
  /** The GPU context was lost: nothing will draw again. Dispose and show the drawing. */
  onLost?: (reason: string) => void
  /** The world to start in (restored from a previous visit). */
  world?: LimWorld
  /** The items or the place changed. */
  onWorld?: (world: LimWorld) => void
  /** Something went through the hoop or into the goal. */
  onScore?: (event: ScoreEvent) => void
  /** The visitor's graphics setting (see `quality.ts`); Auto when left out. */
  graphics?: Graphics
  /** The tier the stage runs at, once it starts and whenever Auto moves it. */
  onTier?: (tier: Tier) => void
  /** What the stage draws with and the tier it starts at, as soon as the GPU is up: for a report on a slow load. */
  onRenderer?: (backend: 'webgpu' | 'webgl2', tier: Tier) => void
  /** Auto gave up the lit look: build the scene again (it will start on the toon look). */
  onRebuild?: () => void
}

/** Points so far: the visitor's shots against Lim's. */
export type Score = { you: number; lim: number }
export type ScoreEvent = Score & { kind: 'hoop' | 'goal'; by: 'you' | 'lim'; points: number }
export type LimWorld = {
  items: ItemSpec[]
  place: PlaceSpec | null
  tweak?: Tweak
  /** Names of what Lim has on. */
  worn?: string[]
  /** Kept while there is a hoop or a goal to score in. */
  score?: Score
}

export type LimScene = {
  setMood(mood: LimMood): void
  setNight(night: boolean): void
  /** Look toward a point in viewport px (pointer, caret, a hovered chip). */
  lookAt(clientX: number, clientY: number): void
  hop(): void
  talk(): void
  cheer(confetti: boolean): void
  stunt(kind: Stunt): void
  /** Pour `n` gumballs over the stage (the ball pit). */
  pour(n: number): void
  react(kind: LimReaction): void
  /** Drop an item into the world; `then` is what Lim does with it once it lands. */
  addItem(spec: ItemSpec, then?: Action): void
  /** Move to a place, or back to the studio with null. */
  setPlace(spec: PlaceSpec | null): void
  /** Have Lim do something with an item by name ('' = the newest). False if there is no such item. */
  act(action: Action, target: string): boolean
  /** Change the weather, gravity, grip or light of wherever Lim is. */
  tweak(set: Tweak): void
  clear(what: 'items' | 'place' | 'all'): void
  /** Lim comes on stage: the clock starts, the starter toys drop in and Lim makes its entrance. Once only. */
  enter(): void
  world(): LimWorld
  /** Something is being made (the model is thinking): Lim conjures until told to stop. */
  conjure(on: boolean, made?: boolean): void
  dispose(): void
}

const FOV = 30
const PITCH = THREE.MathUtils.degToRad(10)
const LIM_H = 1.75
const FLOOR_LINE = 0.8
const G = 14
/** Items fall a little faster than Lim: small things read better snappy. */
const ITEM_G = 16
const MINIS = 6
/** The ball pit: most balls at once on WebGPU and on WebGL2 (a full pit recycles its oldest), their colours, the
 * least balls a pour drops a second and how long the rest takes (the pour is timed by the wall clock), the pit
 * size the rig reads as full, the pit floor's back and front, and how long the balls stay before they shrink
 * away, over `PIT_DRAIN_S`. A typed "ball pit" pours 5,000 on WebGPU or 2,000 on WebGL. */
const PIT_CAP_WEBGPU = 12000
const PIT_CAP_WEBGL = 4000
const PIT_COLOURS = ['#9FD3FF', '#FF8FA8', '#FFD25E', '#B7F0A6', '#C7B6FF', '#FFB48A']
/** Two worker batches share the dominant colour. All batches draw together. */
const PIT_DOMINANT = 2
const PIT_BATCHES = pitMeshes(PIT_COLOURS.length, PIT_DOMINANT)
const PIT_RATE = 300
const PIT_POUR_S = 2
const PIT_FULL_SIZE = 3000
const PIT_BACK = -2.6
const PIT_FRONT = 1.6
const PIT_S = 20
const PIT_DRAIN_S = 1.2
/** Under reduced motion the pit is poured and settled inside one worker message, over this much of its own
 * time: the whole pour and its settling (about 3 s at 5,000 balls) with room to spare. */
const PIT_SETTLE_S = 12
/** How deep the balls' own volume would lie if it melted flat over the pit's floor. Loose-packed they stand
 * about 1.6 times that and the heap crowns higher still, so a pour of any size settles as a bed around Lim's
 * waist with his face clear: the balls are sized to fill it (`pitBallSize`), however many are poured.
 *
 * `PIT_REACH` is how far to the sides of Lim the pit is poured, whatever the stage: the balls do not spread
 * over the floor they are sized against, they pile where they land, so a wider stage at the same `fill` means
 * bigger balls in the same heap and a deeper bed. Measured, 5,000 balls: the bed stands 0.83 against Lim on
 * the 2.08-reach stage a 1280 x 800 window gives, and 1.36 -- over his eyes -- on the 7.18-reach strip a
 * 640 x 420 window gives, where its floor is three times the area. Bounded, the same pour stands 0.83 to 0.93
 * on every stage, and a letterbox keeps bare mat and strays to the sides instead of a pit to the horizon. */
const PIT_FILL = 0.30
const PIT_REACH = 2.8
/** The least of the picture a gumball may cover, in css pixels across (`pitTopUp`). */
const MIN_BALL_PX = 12
const MINI = 0.36
/** Where the backdrop's ground meets its sky, as a fraction of the canvas height (see env.ts). */
const HORIZON = 0.47
const ROUND: Record<Shape, number> = { ball: 1, bean: 1, drop: 0.85, heart: 0.8, star: 0.7, cone: 0.6, disc: 0.6, ring: 0.6, cylinder: 0.5, box: 0.25 }

const POKE_WORDS = ['hehe!', 'boop!', 'eep!', 'squish!', 'tee-hee', 'wobble!', 'again!']

/** Rest-space surface point (and its outward direction) nearest a direction. */
function surfacePoint(rest: Float32Array, dir: Vec3): { p: Vec3; n: Vec3 } {
  const l = Math.hypot(...dir)
  let best = 0
  let bestDot = -Infinity
  for (let i = 0; i < rest.length; i += 3) {
    const r = Math.hypot(rest[i], rest[i + 1], rest[i + 2]) || 1
    const d = (rest[i] * dir[0] + rest[i + 1] * dir[1] + rest[i + 2] * dir[2]) / (r * l)
    if (d > bestDot) {
      bestDot = d
      best = i
    }
  }
  const p: Vec3 = [rest[best], rest[best + 1], rest[best + 2]]
  const r = Math.hypot(...p)
  return { p, n: [p[0] / r, p[1] / r, p[2] / r] }
}

const FACE_KEYS = [
  'w', 'curve', 'open', 'o', 'blush', 'lidTop', 'lidBot', 'seam', 'smile', 'tilt', 'brow', 'sad', 'pupil', 'heart', 'dizzy',
] as const satisfies readonly (keyof Face)[]
/** How fast each part of the face moves (1/s): lids and mouths snap, blush lingers. */
const FACE_RATE: Record<(typeof FACE_KEYS)[number], number> = {
  w: 14, curve: 14, open: 16, o: 14, blush: 6, lidTop: 20, lidBot: 20, seam: 16, smile: 16, tilt: 10,
  brow: 10, sad: 4, pupil: 11, heart: 12, dizzy: 10,
}

/** How long Lim's entrance runs: the probes and the models wait for it to end (`enter`). */
const ENTRANCE_MS = 2000

/** The rug spreads under Lim this long (s) into the entrance, over `RUG_S`, overshooting a little as jelly would. */
const RUG_AT = 0.35
const RUG_S = 0.7
const rugSpread = (s: number) => {
  const k = Math.min(1, Math.max(0, s / RUG_S)) - 1
  return 1 + 2.2 * k ** 3 + 1.2 * k ** 2
}
/** How often a calm frame works out the slow light again (`paint`): at 30 fps, 7.5 times a second; at 15, 3.75. */
const CALM_REFRESH = 4
/** After this long (s) with nothing but a breath or a blink moving, the stage draws 15 frames a second, not 30. */
const DEEP_CALM_S = 4

/** The longest the scene waits for the GPU to catch up with its warm-up before it is handed over anyway. */
const GPU_WAIT_MS = 5000

/**
 * Hands the main thread back for a moment, so the scene is built in steps short enough that a tap or a
 * keystroke in the chat is answered meanwhile. Only where nothing can call into a half-built scene:
 * before the stage's first listener is added, or once every part is declared.
 */
const nextTask = () =>
  (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler?.yield?.() ?? new Promise<void>((done) => setTimeout(done, 0))

export async function createLimScene(opts: LimSceneOptions): Promise<LimScene> {
  const { canvas, host, reducedMotion } = opts
  const startWith = opts.world?.items ?? [ITEMS.gumball.spec, ITEMS.bean.spec]
  // The starter toys' models download while the GPU starts.
  const models = Promise.all(startWith.map(catalogKey).filter((key) => key !== null).map(loadToyMesh))
  const graphics = opts.graphics ?? 'auto'
  let post: Post | null = null
  let tier: Tier = { look: 'toon' }
  let strikes: Strikes = { count: 0, at: 0 }
  const born = performance.now()
  // What each recent frame cost the main thread and the GPU, so a capped display is not taken for a slow one.
  const cpuMs: number[] = []
  const note = (into: number[], ms: number) => {
    into.push(ms)
    if (into.length > 60) into.shift()
  }
  const mobile = isMobile()
  const stage = await createStage({
    canvas,
    host,
    reducedMotion,
    alpha: true,
    // Lim can stop drawing in a window nobody has looked at for a minute: nothing it shows runs on a clock.
    rest: true,
    // A phone starts at 1.25× density: a 3× screen's pixels are past what the eye resolves at arm's length.
    maxDpr: mobile ? 1.25 : undefined,
    // Auto would rather draw Lim softer than change how Lim is drawn (`SOFTEST_DPR`).
    crawl: graphics === 'auto' ? { ms: GIVE_UP_MS, dpr: SOFTEST_DPR } : undefined,
    shed: (slow) => {
      if (!ours(Math.max(median(cpuMs), pressure.median()), slow.median)) return true
      if (graphics !== 'auto') return false
      const judged = strike(strikes, performance.now(), born, slow.median)
      strikes = judged.strikes
      // Not yet: an empty answer would let the stage lower its resolution instead.
      if (!judged.act) return true
      const next = shed(tier, slow)
      if (JSON.stringify(next) === JSON.stringify(tier)) return false
      tier = next
      saveFit(next)
      opts.onTier?.(next)
      if (next.look === 'toon') opts.onRebuild?.()
      else setRung(next.rung)
      return true
    },
  })
  const { renderer } = stage
  opts.onProgress?.('gpu', 0.2)
  renderer.setClearColor(0x000000, 0)
  const webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true
  const pitCap = webgpu ? PIT_CAP_WEBGPU : PIT_CAP_WEBGL
  const gpuQueue = (renderer.backend as { device?: GPUDevice }).device?.queue
  const pressure = new QueuePressure(gpuQueue)
  tier = startTier(graphics, { webgpu, still: reducedMotion, phone: mobile }, readFit())
  opts.onRenderer?.(webgpu ? 'webgpu' : 'webgl2', tier)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 80)
  const airPockets = new GelAir()
  const u = createLimUniforms(opts.night, tier.look === 'lit')
  let lighting: Lighting | null = null
  if (tier.look === 'lit' && u.proxies) {
    lighting = createLighting(scene, u.proxies, renderer)
    // WebGL2 draws the lit look straight to the canvas: the passes are WebGPU only.
    if (webgpu) post = createPost(renderer, scene, camera, { rung: tier.rung, temporal: !reducedMotion, mobile })
  }
  const ink = inkOf(u)
  const emote = (word: string) => opts.onEmote?.(word)
  const notice = (line: string) => opts.onNotice?.(line)

  // ── Lim ──────────────────────────────────────────────────────────
  const limRest = gumdropRest(4)
  // Soft enough to ring for several beats after every move, firm enough (low
  // beta) that impacts squash and spring back instead of settling as a pancake.
  const LIM_STIFF = 0.085
  const LIM_BETA = 0.3
  const lim = new Jelly(limRest.positions, {
    fixedElastic: true,
    stiffness: LIM_STIFF,
    beta: LIM_BETA,
    damping: 0.9,
    gravity: [0, -G, 0],
    floor: 0,
    friction: 0.45,
    // However hard Lim is shaken or thrown, the surface never folds over itself.
    maxStray: 0.34,
  })
  const UPRIGHT = 0.08
  lim.upright = UPRIGHT
  const limGeo = skinnedJellyGeometry(lim, limRest.index)
  addRestNormals(limGeo)
  await nextTask()
  /** Where each of Lim's vertices was when last drawn: the lit look's motion vectors (`limJelly`). */
  const previous = new THREE.BufferAttribute(Float32Array.from(limGeo.attributes.position.array), 3)
  previous.setUsage(THREE.DynamicDrawUsage)
  limGeo.setAttribute('previous', previous)
  const trackMotion = () => {
    previous.array.set(limGeo.attributes.position.array)
    previous.needsUpdate = true
  }
  const limN = smoothNormals(u.rot, 0.6)
  const restC: Vec3 = [...lim.center]
  const eyeL = surfacePoint(limRest.positions, [-0.36, 0.2, 0.91])
  const eyeR = surfacePoint(limRest.positions, [0.36, 0.2, 0.91])
  const EYE_R = 0.215
  const eyeRest = (s: { p: Vec3; n: Vec3 }): Vec3 => [
    s.p[0] - s.n[0] * EYE_R * 0.3,
    s.p[1] - s.n[1] * EYE_R * 0.3,
    s.p[2] - s.n[2] * EYE_R * 0.3,
  ]
  const eyeRests = [eyeRest(eyeL), eyeRest(eyeR)]
  const eyeNormals = [eyeL.n, eyeR.n]
  // The skin round each eye's rim. Wherever a squash or a turn lifts it over the eye more than at rest,
  // the eye rises along its own axis by as much, so the jelly never slices the painted ball.
  const eyeRings = [eyeL, eyeR].map(({ p, n }) => {
    const t1 = new THREE.Vector3(0, 1, 0).cross(new THREE.Vector3(...n)).normalize()
    const t2 = new THREE.Vector3(...n).cross(t1)
    return Array.from({ length: 12 }, (_, k) => {
      const a = (k / 12) * Math.PI * 2
      const at = new THREE.Vector3(...p).addScaledVector(t1, Math.cos(a) * EYE_R).addScaledVector(t2, Math.sin(a) * EYE_R)
      return surfacePoint(limRest.positions, [at.x, at.y, at.z]).p
    })
  })
  const anchors = { restC, eyeX: Math.abs(eyeL.p[0]), eyeY: eyeL.p[1] }
  const mouthRest = surfacePoint(limRest.positions, [0, anchors.eyeY - 0.33, 0.97]).p
  const headTopRest: Vec3 = [0, 0.95, 0]
  const baseRest: Vec3 = [0, -0.8, 0]
  const restEyeGap = Math.hypot(eyeRests[0][0] - eyeRests[1][0], eyeRests[0][1] - eyeRests[1][1], eyeRests[0][2] - eyeRests[1][2])
  const restHeight = headTopRest[1] - baseRest[1]
  /**
   * How far the drawn skin stands above the goal shape this frame: pressed flat on the floor, the goal
   * sinks under it and the skin is lifted whole (`skinJelly`). The face, tuft and anything worn ride the
   * skin, not the goal: on the goal the eyes sank up to 0.3 below the painted brows and mouth.
   */
  let skinLift = 0
  /** Lim's skin as last drawn: its middle across, its base, height and half-width (the collision ball fits it). */
  const skinBox = { x: 0, z: 0, lo: 0, h: 1, w: 1 }
  const measureSkin = () => {
    const p = limGeo.attributes.position.array as Float32Array
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i++) {
      const k = i % 3
      if (p[i] < lo[k]) lo[k] = p[i]
      if (p[i] > hi[k]) hi[k] = p[i]
    }
    skinBox.x = (lo[0] + hi[0]) / 2
    skinBox.z = (lo[2] + hi[2]) / 2
    skinBox.lo = lo[1]
    skinBox.h = hi[1] - lo[1]
    skinBox.w = (hi[0] - lo[0]) / 2
  }
  measureSkin()
  /** The skin's height and half-width at rest, which the old fixed ball (1.16 across and up, 0.26 below the middle) was fitted to. */
  const restBox = { h: skinBox.h / lim.scale, w: skinBox.w / lim.scale }
  const onSkin = (rest: Vec3, out: Vec3): Vec3 => {
    lim.attach(rest, out)
    out[1] += skinLift
    return out
  }

  // A jelly you can see into, drawn after everything solid (the floor included). It still writes depth,
  // normals and motion like a solid, so the screen-space passes treat it as the surface it is. The
  // outline draws after it, so Lim's own depth hides all of the shell but the band round its edge.
  const pu = createPlaceUniforms()
  const floorPlace = { amount: pu.amount, sky: pu.skyBottom, floor: pu.floor, dots: pu.dots, rug: pu.rug, pattern: pu.pattern }
  /** Lim's body, or the minis' (`slot`: which proxy is each body's own, `limJelly`; `cast`: which of the
   * litter it is, which gives it its own tint and mouth): the lit look's jelly, or the toon look's gel. */
  const bodyMaterial = (n: typeof limN, slot: Parameters<typeof limJelly>[4] = 0, cast: Parameters<typeof limJelly>[5] = float(0)): THREE.NodeMaterial => {
    if (u.proxies) return limJelly(u, u.proxies, n, anchors, slot, cast)
    const body = limBodyColor(u, n, anchors, 1, cast)
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true })
    m.colorNode = body.color
    m.opacityNode = body.alpha
    return m
  }
  const bodyMat = bodyMaterial(limN)
  const limMesh = new THREE.Mesh(limGeo, bodyMat)
  limMesh.renderOrder = 1
  const hullMat = hullMaterial(ink, 0.03, limN.local)
  hullMat.transparent = true
  // The lit look draws its outlines inside each surface (`edgeDistance` in `limLook.ts`); the hulls are the toon look's.
  hullMat.visible = !u.lit
  const limHull = new THREE.Mesh(limGeo, hullMat)
  limHull.renderOrder = 2
  limMesh.frustumCulled = limHull.frustumCulled = false
  scene.add(limMesh, limHull)
  await nextTask()

  // Eyes: a painted ball in an ink ring.
  const sphere = new THREE.SphereGeometry(1, 32, 20)
  const eyeMats = [createEyeMaterial(u, -1), createEyeMaterial(u, 1)]
  const eyeHullMat = hullMaterial(ink, 0)
  // The lit look's eyes draw their line inside themselves (`createEyeMaterial`); the ink ring is the toon look's.
  eyeHullMat.visible = !u.lit
  const rims: THREE.Mesh[] = []
  // Drawn after the see-through body (as Lim's outline is), so its depth hides the half set into the jelly.
  for (const m of [eyeHullMat, ...eyeMats.map((e) => e.mat)]) m.transparent = true
  const makeEye = (i: number) => {
    const group = new THREE.Group()
    const rim = new THREE.Mesh(sphere, eyeHullMat)
    rim.scale.setScalar(1.13)
    const ball = new THREE.Mesh(sphere, eyeMats[i].mat)
    ball.renderOrder = rim.renderOrder = 2
    group.add(ball, rim)
    scene.add(group)
    rims.push(rim)
    return group
  }
  const eyes = [makeEye(0), makeEye(1)]

  // The tuft: same jelly, one size smaller.
  const tuft = new Tuft(
    [[0.02, 0.86, 0.04], [0.03, 1.03, 0.04], [0.09, 1.18, 0.04], [0.21, 1.27, 0.04], [0.33, 1.27, 0.04], [0.42, 1.21, 0.04]],
    [0.085, 0.08, 0.07, 0.06, 0.048, 0.034],
  )
  let tuftMat: THREE.NodeMaterial = new THREE.MeshBasicNodeMaterial()
  if (u.lit) {
    const tinted = mix(col(PAL.top), u.tint as unknown as V3, u.tintAmt)
    const tone = mix(tinted, col('#D9939B'), u.sad.mul(0.4)).mul(mix(float(1), float(0.86), u.night))
    tuftMat = plastic(u, tone, { glow: col(PAL.glow), line: mix(col(PAL.shade).mul(0.62), col(PAL.shade).mul(0.4), u.night), from: 1 })
  } else {
    const n = normalize(normalView)
    const tinted = mix(col(PAL.top), u.tint as unknown as V3, u.tintAmt)
    tuftMat.colorNode = gel(n, n, {
      base: mix(tinted, col('#D9939B'), u.sad.mul(0.4)).mul(mix(float(1), float(0.84), u.night)),
      // A lighter shade than the body's: at this size a full shadow band reads as a dark nick in the tip.
      shade: mix(mix(col(PAL.shade), col(PAL.top), 0.55), col('#9A3A7C'), u.night),
      light: col(PAL.light),
      rim: mix(col(PAL.rim), col(PAL.nightRim), u.night),
      rimAmt: float(0.4),
      glow: col(PAL.glow),
      window: 0,
    })
  }
  const tuftMesh = new THREE.Mesh(tuft.geo, tuftMat)
  if (u.lit) {
    // Drawn after the see-through body, as the eyes are, so the jelly's depth hides the root buried in it.
    tuftMat.transparent = true
    tuftMesh.renderOrder = 2
  }
  const tuftHull = new THREE.Mesh(tuft.geo, Object.assign(hullMaterial(ink, 0.026), { visible: !u.lit }))
  tuftMesh.frustumCulled = tuftHull.frustumCulled = false
  scene.add(tuftMesh, tuftHull)

  // A nose bubble for naps: swells on the out-breath, pops when Lim wakes.
  const noseRest = surfacePoint(limRest.positions, [0.1, anchors.eyeY - 0.2, 0.97]).p
  const bubble = new THREE.Mesh(sphere, bubbleMaterial(u))
  bubble.visible = false
  bubble.renderOrder = 3
  scene.add(bubble)
  let bubbleSize = 0

  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMaterial(u))
  halo.scale.setScalar(5.2)
  halo.renderOrder = -1
  scene.add(halo)
  const limParts = [limMesh, limHull, tuftMesh, tuftHull, halo, ...eyes]

  await nextTask()

  // ── Floor, shadows, ripples ──────────────────────────────────────
  let site: PlaceSpec | null = opts.world?.place ?? null
  /** Tweaks on top of the place (or of the studio): weather, gravity, grip, light. */
  let mods: Tweak = { ...opts.world?.tweak }
  // `mods` and `site` are only ever replaced, never mutated, so the air is
  // rebuilt only when one of them changes: reading it every frame is free.
  let airOf: { mods: Tweak; site: PlaceSpec | null; air: ReturnType<typeof readAir> } | null = null
  const readAir = () => ({
    weather: mods.weather ?? site?.weather ?? 'none',
    weatherColor: mods.weatherColor ?? site?.weatherColor ?? '#FFFFFF',
    gravity: mods.gravity ?? site?.gravity ?? 1,
    slippery: mods.slippery ?? site?.slippery ?? false,
    dark: mods.dark ?? site?.dark ?? false,
  })
  const air = () => {
    if (airOf?.mods !== mods || airOf.site !== site) airOf = { mods, site, air: readAir() }
    return airOf.air
  }
  /**
   * Whether the stage is lit for night. In the studio the night toggle decides; a place keeps its own
   * light, so a sunny meadow stays sunny on a night page and its sky, Lim and the toys all agree.
   */
  const dark = () => (site ? air().dark : night || air().dark)
  /** Whether the place the sky shows is lit for night: kept while that sky fades out on the way back to the studio. */
  let placeDark = false
  /**
   * The night light (`u.night`): the studio's, the place's, or between them as far as the sky has faded
   * in (`pu.amount`). Snapped to the place while its sky was still fading in over a night page, the stage
   * lit for day under a sky the page's night showed through grey, with the sun a brown disc.
   */
  const nightLight = () => {
    if (site) placeDark = air().dark
    const studio = night || (mods.dark ?? false) ? 1 : 0
    return studio + ((placeDark ? 1 : 0) - studio) * (pu.amount.value as number)
  }
  easePlace(pu, site, 1)
  const floor = new THREE.Mesh(
    // Stop where floorOpacity reaches zero. Transparent fragments
    // beyond the fade still cost a full floor shader and write depth.
    new THREE.PlaneGeometry(24, 25.5),
    floorMaterial(u, floorPlace),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.z = 5.25 // z = -7.5 … 18
  floor.position.y = FLOOR_Y
  const setRung = (rung: Rung) => post?.setRung(rung)
  scene.add(floor)
  // The sky rides on the camera, far behind everything, so it always fills the view.
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), backdropMaterial(pu))
  backdrop.position.z = -60
  backdrop.renderOrder = -20
  backdrop.frustumCulled = false
  camera.add(backdrop)
  scene.add(camera)
  const weather = new Weather()
  scene.add(weather.mesh)
  weather.set(air().weather, air().weatherColor)
  // The landscape between the stage and the sky: trees, a volcano, clouds.
  const scenery = new SceneryStage(u, pu, { reducedMotion })
  scene.add(scenery.group)
  stage.onStruggle(() => scenery.thin())
  /** Why the GPU went away, if it did: a scene still loading is never handed over (see `bringUp`). */
  let lostReason: string | null = null
  stage.onLost((reason) => {
    lostReason = reason
    opts.onLost?.(reason)
  })

  const flat = new THREE.PlaneGeometry(1, 1)
  /** The toys' contact shadows share one material; each sets its own strength. */
  const toyShadowMat = shadowMaterial(u, null)
  const makeShadow = (mat: THREE.Material) => {
    const mesh = new THREE.Mesh(flat, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -0.03
    mesh.renderOrder = 1
    mesh.userData.strength = 0.3
    // The lit look's floor takes its shadows from the proxies (`proxies.ts`).
    if (!u.lit) scene.add(mesh)
    return { mesh }
  }
  type Shadow = ReturnType<typeof makeShadow>
  const limShadow = makeShadow(shadowMaterial(u, PAL.top))

  const ripples = Array.from({ length: 4 }, () => {
    const { mat, k } = rippleMaterial(u)
    const mesh = new THREE.Mesh(flat, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -0.025
    mesh.renderOrder = 2
    mesh.visible = false
    scene.add(mesh)
    return { mesh, k, size: 1, speed: 1 }
  })
  let nextRipple = 0
  const ripple = (x: number, z: number, size: number, speed = 1.6) => {
    if (reducedMotion) return
    const r = ripples[nextRipple++ % ripples.length]
    r.mesh.position.x = x
    r.mesh.position.z = z
    r.k.value = 0
    r.size = size
    r.speed = speed
    r.mesh.visible = true
  }

  // ── Items ────────────────────────────────────────────────────────
  // Everything on the stage that isn't Lim: built from a spec (see items.ts),
  // so the starter toys, the catalog and things the model invents are one kind.
  const itemMats = createItemMaterials(u, ink)
  // A hoop and a goal stand at the edges of the stage; their colliders are what balls bounce off.
  const fixtures: Fixture[] = []
  const colliders: Collider[] = []
  /** Lim only minds the hoop (it can jump into the rim); the goal is simply out of bounds. */
  const limColliders: Collider[] = []
  lim.colliders = limColliders
  const hoopOf = () => fixtures.find((f) => f.kind === 'hoop') ?? null
  const goalOf = () => fixtures.find((f) => f.kind === 'goal') ?? null
  const makeToy = (spec: ItemSpec, renew: boolean) => {
    const rest = bodyRest(spec)
    const has = (trait: Trait) => spec.traits.includes(trait)
    const soft = has('soft')
    const jelly = new Jelly(rest.positions, {
      stiffness: soft ? 0.24 : 0.34,
      beta: soft ? 0.16 : 0.05,
      damping: has('bouncy') ? 0.35 : has('floaty') ? 1.6 : 1.1,
      maxStray: soft ? 0.1 : 0.06,
      gravity: [0, -16, 0],
      floor: rest.lift,
      friction: has('bouncy') ? 0.86 : 0.4,
      substeps: 2,
      // Bouncy things give back most of a fall, off the floor or a backboard.
      restitution: has('bouncy') ? 0.72 : 0,
    })
    jelly.bounceMin = 2.2
    jelly.colliders = colliders
    // Nothing thin (a rim, a post) is stepped over or passed through.
    jelly.core = rest.radius * 0.55
    jelly.maxTravel = rest.radius * 0.5
    const geo = skinnedJellyGeometry(jelly, rest.index)
    const hex = spec.parts[0].color
    // A catalog toy is drawn as its Blender model once that has arrived; until then, and for anything else, as its jelly.
    const key = catalogKey(spec)
    const model = key ? toyMeshNow(key) : null
    const look: ToyLook = key && model ? modelLook(ITEMS[key].spec, model, rest, u, itemMats) : jellyLook(spec, geo, itemMats)
    scene.add(look.group)
    return {
      spec, has, hex, jelly, geo, look, key, rest, shadow: makeShadow(toyShadowMat), r: rest.radius, half: rest.half,
      /** Drawn over everything (in hand, or on the way into Lim's mouth). */
      top: false,
      slot: 0, depth: 0.25, beta: jelly.beta, stiffness: jelly.stiffness,
      /** A starter toy comes back after it is eaten; anything else is gone. */
      renew,
      /** Seconds at rest; the sim skips toys that have settled. */
      still: 0,
      asleep: false,
      /** Being swallowed since this time, then gone until `backAt`. */
      eatenAt: -1,
      backAt: -1 as number,
      worn: null as 'hat' | 'glasses' | null,
      nextFx: 0,
      /** Something to shoot: it bounces and it comes back down. */
      ball: has('bouncy') && !has('floaty'),
      /** Who sent it on its way last, and from where (a long shot is worth more). */
      by: null as 'you' | 'lim' | null,
      from: 0,
      /** Its centre a frame ago: a score is a crossing. */
      prev: [0, 0, 0] as Vec3,
      scoredAt: -9,
      memo: {} as Record<string, number>,
    }
  }
  type Toy = ReturnType<typeof makeToy>
  const toys: Toy[] = []
  /** The scene was disposed (unmounted, or its GPU was lost): nothing late may touch it. */
  let gone = false
  const wakeToy = (toy: Toy) => {
    toy.asleep = false
    toy.still = 0
  }
  /** Stand each fixture at its edge of the stage (the framing, or the set of fixtures, changed). */
  const placeFixtures = () => {
    const rim = Math.min(2.35, topY - 1)
    for (const f of fixtures) f.place(f.kind === 'hoop' ? Math.max(reach - 0.55, 2.3) : -Math.max(reach - 1.25, 1.9), rim)
    colliders.length = 0
    limColliders.length = 0
    for (const f of fixtures) {
      colliders.push(...f.colliders)
      // Backboard and rim.
      if (f.kind === 'hoop') limColliders.push(f.colliders[0], f.colliders[1])
    }
    for (const toy of toys) wakeToy(toy)
  }

  // ── Particles ────────────────────────────────────────────────────
  const plain = (side: THREE.Side = THREE.DoubleSide) => new THREE.MeshBasicNodeMaterial({ side })
  const popIn = (k: number) => Math.min(1, k * 9) * Math.min(1, (1 - k) * 2.5)
  const confetti = new Pool(new THREE.PlaneGeometry(0.12, 0.07), plain(), 140, {
    gravity: 6.5, drag: 1.6, flutter: 1.4, settle: true, shape: (k) => Math.min(1, (1 - k) * 6),
  })
  // Dust puffs: soft discs lying on the floor that swell as they slide out from
  // under a landing and thin away. Never in front of the body.
  const dust = new Pool(new THREE.PlaneGeometry(2, 2), dustMaterial(u), 40, {
    gravity: 0, drag: 3.4, shape: (k) => (0.6 + 0.8 * k) * Math.min(1, (1 - k) * 3.5),
  })
  dust.mesh.renderOrder = 2
  const stars = new Pool(starGeometry(4, 0.34), plain(), 40, { gravity: 3, drag: 2.2, billboard: true, shape: popIn })
  const hearts = new Pool(heartGeometry(), plain(), 24, { gravity: -1.1, drag: 1.4, billboard: true, flutter: 1.8, shape: popIn })
  const bubbles = new Pool(new THREE.SphereGeometry(1, 14, 10), bubbleMaterial(u), 24, { gravity: -1.4, drag: 1.1, flutter: 1.2, shape: popIn })
  bubbles.mesh.renderOrder = 3
  const pools = [confetti, dust, stars, hearts, bubbles]
  for (const p of pools) scene.add(p.mesh)
  /** Light on the floor under glowing toys, laid out afresh every frame. */
  const glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), floorGlowMaterial(), 8)
  glows.count = 0
  glows.frustumCulled = false
  glows.renderOrder = 2
  glows.setColorAt(0, new THREE.Color())
  scene.add(glows)

  // ── Layout ───────────────────────────────────────────────────────
  let halfW = 2.5
  let topY = 4
  let unit = 100
  let w = 1
  let h = 1
  let wide = true
  const camBase = new THREE.Vector3()
  let camTargetY = 0
  /** 0 to 1: the camera pulls back to take in a hoop or a goal. */
  let court = 0
  // Desktop layout (the page's own breakpoint): the stage dissolves over its
  // last 72px before the chat panel. The camera slides over by half of that so
  // Lim stands in the middle of what's visible, and `reach` is the half-width
  // of that visible stage.
  const desk = window.matchMedia('(min-width: 1024px)')
  let shiftX = 0
  let reach = 2.5
  const layout = (sw: number, sh: number) => {
    w = sw
    h = sh
    wide = sw >= 820
    const aspect = sw / sh
    let vh = LIM_H / (sh < 220 ? 0.52 : wide ? 0.38 : 0.55)
    const minW = (wide ? 5.6 : 4.6) + court * (wide ? 2.8 : 2)
    if (vh * aspect < minW) vh = minW / aspect
    const dist = vh / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    camTargetY = (FLOOR_LINE - 0.5) * vh
    camera.aspect = aspect
    unit = sh / vh
    shiftX = desk.matches ? 36 / unit : 0
    camBase.set(shiftX, camTargetY + dist * Math.sin(PITCH), dist * Math.cos(PITCH))
    camera.position.copy(camBase)
    camera.lookAt(shiftX, camTargetY, 0)
    camera.updateProjectionMatrix()
    backdrop.scale.set(2 * 60 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * aspect * 1.04, 2 * 60 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * 1.04, 1)
    pu.aspect.value = aspect
    halfW = (vh * aspect) / 2
    reach = halfW - shiftX
    // The floor's light reaches a couple of units past the bodies, which stay on the visible stage.
    u.proxies?.floor.cover(shiftX - halfW - 2, shiftX + halfW + 2, -3.5, 3.5)
    topY = camTargetY + vh / 2 - 0.05
    unit = sh / vh
    placeFixtures()
    // Where the floor runs out at the backdrop's horizon, and how steeply the land must fall away behind it.
    const dip = Math.tan(PITCH + Math.atan((0.5 - HORIZON) * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))))
    scenery.layout({ groundZ: camBase.z - camBase.y / dip, slope: dip, halfW, dist, wide })
  }
  stage.onResize(layout)
  stage.onResize(() => {
    u.lineWidth.value = 1.5 * renderer.getPixelRatio() + 0.5
  })

  // ── Start pose: Lim pops to life where the static mascot stood ───
  lim.translate(0, 0.81, 0)
  /** Everything the pointer can grab and that collides; items and minis come and go. */
  const bodies: Jelly[] = [lim]
  /** A toy collides as the box its parts fill (what its model is fitted to); Lim and the minis as balls. */
  const info = new Map<Jelly, { r: number; m: number; toy?: Toy; shape?: BodyShape }>([[lim, { r: 1, m: 6 }]])

  // ── State ────────────────────────────────────────────────────────
  let t = 0
  let mood: LimMood = opts.mood
  let night = opts.night
  let grabbed = false
  let grabbedAt = 0
  let held: Toy | null = null
  const tracking = { toy: null as Toy | null, until: 0, vx: 0, vy: 0, interest: 0 }
  const follow = (toy: Toy) => {
    if (reducedMotion) return
    tracking.toy = toy
    tracking.until = t + 1.6
    tracking.vx = tracking.vy = 0
  }
  const stereo = (x: number) => (x - shiftX) / halfW
  let errand: { toy: Toy; then: () => void; by: number; x: number } | null = null
  let keepy: { toy: Toy; count: number; until: number; cool: number } | null = null
  const tally: Score = { you: Math.max(0, Math.round(opts.world?.score?.you ?? 0)), lim: Math.max(0, Math.round(opts.world?.score?.lim ?? 0)) }
  /** Shots Lim still means to take, and what it is aiming at. */
  let rally = 0
  let aim: Fixture | null = null
  let lastClank = -9
  let hugUntil = 0
  let hugSide = 1
  let lastOuch = -9
  /** Conjuring since this time (0 = not). */
  let conjuring = 0
  /** When the last reveal's swell of light began (`swell`). */
  let revealAt = -Infinity
  /** The studio rig is still turning a dial or sweeping the key (`lighting.update`): no calm frame. */
  let lightMoving = false
  let nextSpark = 0
  let nextMutter = 0
  let mutters = 0
  let nearSince = 0
  let snatched = false
  let pokedUntil = 0
  let pokes: number[] = []
  let happyUntil = 0
  let act: { face: FaceName; until: number } | null = null
  let winkUntil = 0
  let cheerTimer: ReturnType<typeof setTimeout> | undefined
  let talkOpen = 0
  let talkO = 0
  let lastTalk = 0
  let talkCount = 0
  let nextBlink = 1.5
  let blinkUntil = 0
  let nextFidget = 4
  let nextWobble = 0
  let thinkSide = 1
  let nextHomeHop = 0
  let nextSaccade = 0
  let entryScale = reducedMotion ? 1 : 0.72
  let entryVel = 0
  let lastActive = 0
  let sleep: 'awake' | 'yawning' | 'asleep' = 'awake'
  let napUntil = 0
  let nextZ = 0
  let shaken = 0
  let shakeDir = 0
  let dizzyUntil = 0
  let nextOrbit = 0
  let lastBonk = -1
  let lastClink = -1
  /** A landing's warm pop on the key (`Flash` in `rig.ts`), and where and when the last one landed. */
  const flash = createFlash()
  const landed = { x: 0, z: 0, at: -Infinity }
  const thump = (x: number, z: number, power: number) => {
    if (reducedMotion) return
    hit(flash, power)
    landed.x = x
    landed.z = z
    landed.at = t
  }
  let lastShout = -9
  let lastKey = 0
  let inflate = 0
  let nextShiver = 0
  let shiverSide = 1
  let full = 0
  let chewUntil = 0
  let chewSide = 1
  let shake = 0
  let call: { x: number; z: number; until: number } | null = null
  let dance: { t0: number; until: number; step: number; lean: number } | null = null
  let flip: { t0: number; dur: number; at: number } | null = null
  let spin: { t0: number; dur: number; turns: number; at: number } | null = null
  let popped: { t0: number; merging: boolean } | null = null
  const size = { x: 1, v: 0, target: 1, until: 0 }
  const squash = { x: 0, v: 0 }
  /** Cheek puff: widens the body at the middle for a beat (chewing). */
  const cheeks = { x: 0, v: 0 }
  const queue: { at: number; fn: () => void }[] = []
  const look = { x: 0, y: 0, at: -10, clientX: 0, clientY: 0 }
  const wander = { x: 0, y: 0, until: 0 }
  const jitter = { x: 0, y: 0 }
  const lean = { yaw: 0, pitch: 0, roll: 0 }
  const par = { x: 0, y: 0 }
  const f: Face & { blink: number } = { ...FACES[mood], browL: [...FACES[mood].browL], browR: [...FACES[mood].browR], blink: 0 }
  let wasAirborne = false
  let brace = 0
  const vbar: Vec3 = [0, 0, 0]
  const prevV: Vec3 = [0, 0, 0]
  const tmp: Vec3 = [0, 0, 0]
  const tmp2: Vec3 = [0, 0, 0]
  const mouthAt: Vec3 = [0, 0, 0]
  const eyeMid: Vec3 = [0, 0, 0]
  const quat = new THREE.Quaternion()
  const eyeQuat = new THREE.Quaternion()
  const NO_TURN = new THREE.Quaternion()
  const CAM_DIR = new THREE.Vector3(0, Math.sin(PITCH), Math.cos(PITCH))
  const eyeInv = new THREE.Quaternion()
  const overAt = new THREE.Vector3()
  /** How far a point of the skin `w` stands over the front of an eye at `c`, stretched `sx` by `sy` and turned by the inverse of `eyeInv`, along the eye's axis. */
  const overEye = (w: Vec3, c: Vec3, sx = 1, sy = 1) => {
    overAt.set(w[0] - c[0], w[1] - c[1], w[2] - c[2]).applyQuaternion(eyeInv)
    const x = overAt.x / (EYE_R * sx)
    const y = overAt.y / (EYE_R * sy)
    return overAt.z - EYE_R * 0.72 * Math.sqrt(Math.max(0, 1 - x * x - y * y))
  }
  eyeInv.setFromUnitVectors(new THREE.Vector3(0, 0, 1), CAM_DIR).slerp(NO_TURN, 0.3).invert()
  const eyeOverRest = eyeRings.map((ring, i) => ring.map((p) => overEye(p, eyeRests[i])))
  const rotM4 = new THREE.Matrix4()
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const proj = new THREE.Vector3()
  let hostRect = host.getBoundingClientRect()
  stage.onResize(() => {
    hostRect = host.getBoundingClientRect()
  })

  const ease = (cur: number, target: number, rate: number, dt: number) =>
    reducedMotion ? target : cur + (target - cur) * (1 - Math.exp(-rate * dt))
  const later = (delay: number, fn: () => void) => queue.push({ at: t + delay, fn })
  const setAct = (name: FaceName, dur: number) => {
    act = { face: name, until: t + dur }
  }
  const toHost = (p: Vec3): [number, number] => {
    proj.set(p[0], p[1], p[2]).project(camera)
    return [((proj.x + 1) / 2) * w, ((1 - proj.y) / 2) * h]
  }
  const bodyBox = (): BodyBox => {
    const p = limGeo.attributes.position.array as Float32Array
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    for (let i = 0; i < p.length; i += 3) {
      const [x, y] = toHost([p[i], p[i + 1], p[i + 2]])
      box.left = Math.min(box.left, x)
      box.right = Math.max(box.right, x)
      box.top = Math.min(box.top, y)
      box.bottom = Math.max(box.bottom, y)
    }
    return box
  }

  // ── Effects ──────────────────────────────────────────────────────
  const burst = (count: number, power: number) => {
    if (reducedMotion) return
    lim.attach(headTopRest, tmp)
    for (let k = 0; k < count; k++) {
      const c = confetti.spawn(CONFETTI[k % CONFETTI.length], 2.4 + Math.random() * 1.4)
      c.p.set(tmp[0] + (Math.random() - 0.5) * 0.6, tmp[1] + 0.1, tmp[2] + (Math.random() - 0.5) * 0.4)
      const a = Math.random() * Math.PI * 2
      const s = (1.2 + Math.random() * 2.6) * power
      c.v.set(Math.cos(a) * s, (4.2 + Math.random() * 3.4) * power, Math.sin(a) * s * 0.4)
      c.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
      c.angle = Math.random() * Math.PI
      c.spin = (Math.random() - 0.5) * 16
    }
  }
  /** Confetti falling from above the stage. */
  const rain = (count: number) => {
    if (reducedMotion) return
    for (let k = 0; k < count; k++) {
      const c = confetti.spawn(CONFETTI[k % CONFETTI.length], 3 + Math.random() * 1.5)
      c.p.set((Math.random() - 0.5) * 2 * halfW, topY + Math.random() * 0.8, (Math.random() - 0.5) * 1.6)
      c.v.set((Math.random() - 0.5) * 1.5, -Math.random() * 2, 0)
      c.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
      c.spin = (Math.random() - 0.5) * 16
    }
  }
  /** A ring of dust kicked out along the floor. */
  const puff = (x: number, z: number, count: number, power: number, radius = 1.15) => {
    if (reducedMotion) return
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + Math.random() * 0.6
      const d = dust.spawn('#ffffff', 0.3 + Math.random() * 0.14, 0.2 + Math.random() * 0.14)
      d.p.set(x + Math.cos(a) * radius, -0.02, z + Math.sin(a) * radius * 0.8)
      d.v.set(Math.cos(a) * (1.6 + Math.random()) * power, 0, Math.sin(a) * 1.2 * power)
      // Flat on the floor.
      d.axis.set(1, 0, 0)
      d.angle = -Math.PI / 2
    }
  }
  const sparkle = (x: number, y: number, z: number, count: number, power = 1, colours?: readonly string[]) => {
    if (reducedMotion) return
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2
      const hex = colours ? colours[Math.floor(Math.random() * colours.length)] : k % 3 ? '#FFD25E' : '#FFFFFF'
      const s = stars.spawn(hex, 0.45 + Math.random() * 0.35, 0.07 + Math.random() * 0.08)
      s.p.set(x, y, z)
      s.v.set(Math.cos(a) * 3 * power, Math.sin(a) * 3 * power + 1, 0)
      s.spin = (Math.random() - 0.5) * 12
    }
  }
  /** Flakes thrown up from a point that flutter down and settle: feathers, seeds, rain. */
  const flakes = (at: Vec3, count: number, power: number, colours: readonly string[]) => {
    if (reducedMotion) return
    for (let k = 0; k < count; k++) {
      const c = confetti.spawn(colours[k % colours.length], 1.6 + Math.random() * 1.2)
      c.p.set(at[0] + (Math.random() - 0.5) * 0.3, at[1], at[2] + (Math.random() - 0.5) * 0.2)
      const a = Math.random() * Math.PI * 2
      const s = (0.6 + Math.random() * 1.6) * power
      c.v.set(Math.cos(a) * s, (2 + Math.random() * 2.4) * power, Math.sin(a) * s * 0.4)
      c.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
      c.spin = (Math.random() - 0.5) * 14
    }
  }
  const blow = (at: Vec3, count: number) => {
    if (reducedMotion) return
    for (let k = 0; k < count; k++) {
      const b = bubbles.spawn('#ffffff', 1.8 + Math.random() * 1.2, 0.08 + Math.random() * 0.1)
      b.p.set(at[0] + (Math.random() - 0.5) * 0.3, at[1], at[2] + 0.2)
      b.v.set((Math.random() - 0.5) * 1.6, 0.8 + Math.random() * 1.2, (Math.random() - 0.5) * 0.4)
    }
  }
  const glowTint = new THREE.Color()
  const glowAt = new THREE.Matrix4()
  const love = (count: number) => {
    if (reducedMotion) return
    lim.attach(headTopRest, tmp)
    for (let k = 0; k < count; k++) {
      const hrt = hearts.spawn(k % 2 ? '#FF4F86' : '#FF8FA8', 1.3 + Math.random() * 0.7, 0.1 + Math.random() * 0.07)
      hrt.p.set(tmp[0] + (Math.random() - 0.5) * 1.3, tmp[1] - 0.3 + Math.random() * 0.4, tmp[2] + 0.5)
      hrt.v.set((Math.random() - 0.5) * 1.2, 1 + Math.random(), 0)
      hrt.angle = (Math.random() - 0.5) * 0.6
    }
  }
  const grav = () => G * air().gravity
  const toyGravity = (toy: Toy): Vec3 => [0, toy.has('floaty') ? 2.4 : -ITEM_G * air().gravity, 0]
  /** Gravity, grip and light follow the place. */
  const applyPlace = () => {
    lim.gravity = [0, -grav(), 0]
    lim.friction = air().slippery ? 0.95 : 0.45
    for (const toy of toys) {
      if (!toy.worn && toy.eatenAt < 0) toy.jelly.gravity = toyGravity(toy)
      toy.jelly.friction = air().slippery ? 0.96 : toy.has('bouncy') ? 0.86 : 0.4
      wakeToy(toy)
    }
    u.night.value = nightLight()
    weather.set(air().weather, air().weatherColor)
  }
  /** A thump on the floor jolts every toy near it, and the studio's key pops warm over it (`rig.ts`). */
  const shock = (x: number, z: number, power: number) => {
    thump(x, z, power / 5)
    for (const toy of toys) {
      if (toy.eatenAt >= 0 || toy.backAt >= 0 || toy.worn) continue
      const d = Math.hypot(toy.jelly.center[0] - x, toy.jelly.center[2] - z)
      const k = power / (1 + d * d * 0.6)
      if (k < 0.4) continue
      wakeToy(toy)
      toy.jelly.kick(Math.sign(toy.jelly.center[0] - x) * k * 0.3, k, 0)
      toy.jelly.spin(0, 0, (Math.random() - 0.5) * k * 2)
    }
    // The ball pit round it jumps too.
    if (pit) shockPit(pit, x, z, Math.min(7, power * 1.6), 1.4 + power * 0.2)
  }

  // ── Moves ────────────────────────────────────────────────────────
  /** Every jump is three beats: crouch (anticipation), launch stretched, land squashed. */
  const jump = (vx: number, vyAsked: number, vz: number, antic = 0.11) => {
    if (reducedMotion) return
    // Never higher than the stage has room for (head and tuft included).
    const vy = Math.min(vyAsked, Math.sqrt(2 * grav() * Math.max(0.04, topY - 1.75 * lim.scale - 0.6)))
    squash.v += 2.2 + vy * 0.2
    later(antic, () => {
      if (popped) return
      lim.kick(vx, vy, vz)
      squash.v -= 2.4 + vy * 0.26
      tuft.flick(-vx * 0.6, -vy * 0.5, 0)
      if (vy > 4) {
        puff(lim.center[0], lim.center[2], 5, 0.7)
        sound.boing(vy / 9)
      }
    })
  }
  /** Draw a toy over everything while it's in hand or on its way into Lim's mouth. */
  const onTop = (toy: Toy, on: boolean) => {
    // In hand it holds its shape instead of dangling from the pinned patch.
    toy.jelly.beta = on ? 0.06 : toy.beta
    toy.jelly.stiffness = on ? 0.4 : toy.stiffness
    toy.top = on
    toy.look.onTop(on)
  }
  /** Something happened: reset the nap timer, and wake Lim unless a nap was asked for. */
  const active = (nudge = false) => {
    lastActive = t
    stage.pace(60)
    if (nudge) napUntil = 0
    if (sleep === 'awake' || t < napUntil) return
    const was = sleep
    sleep = 'awake'
    if (was === 'asleep' && !reducedMotion) {
      // The bubble bursts first.
      onSkin(noseRest, tmp)
      sparkle(tmp[0] + 0.1, tmp[1], tmp[2] + 0.3, 4, 0.5)
      sound.pop()
      setAct('shock', 0.6)
      emote('!')
      jump(0, 3.6, 0, 0.02)
      sound.squeak()
    }
  }
  const nod = (to: 'sleepy' | 'now') => {
    if (reducedMotion) return
    sleep = 'yawning'
    setAct('yawn', 1.7)
    squash.v -= 3.2
    sound.yawn()
    later(to === 'now' ? 1.7 : 2.4, () => {
      if (sleep !== 'yawning') return
      sleep = 'asleep'
      nextZ = t + 0.6
    })
  }
  const dizzy = () => {
    if (t < dizzyUntil) return
    dizzyUntil = t + 3.4
    shaken = 0
    setAct('dizzy', 3.4)
    emote('woah…')
  }
  const startDance = (dur: number) => {
    if (popped) return
    dance = { t0: t, until: t + dur, step: -1, lean: 0 }
    setAct('happy', dur)
  }

  // ── Toy quirks (quirks.ts): the stage's own effects, handed to each toy ──
  const quirkToys = new WeakMap<Toy, QuirkToy>()
  const asQuirk = (toy: Toy) => {
    let q = quirkToys.get(toy)
    if (!q) {
      q = {
        key: toy.key,
        has: toy.has,
        center: toy.jelly.center,
        get held() {
          return held === toy
        },
        kick(vx, vy, vz) {
          wakeToy(toy)
          toy.jelly.kick(vx, vy, vz)
        },
        spin(wx, wy, wz) {
          wakeToy(toy)
          toy.jelly.spin(wx, wy, wz)
        },
        memo: toy.memo,
      }
      quirkToys.set(toy, q)
    }
    return q
  }
  const onStage = (toy: Toy) => toy.eatenAt < 0 && toy.backAt < 0 && !toy.worn
  const quirkOf = (toy: Toy) => (toy.key ? QUIRKS[toy.key] : undefined)
  const quirkStage: Stage = {
    get t() {
      return t
    },
    get night() {
      return u.night.value as number
    },
    get toys() {
      return toys.filter(onStage).map(asQuirk)
    },
    sparkle: (at, count, power, colours) => sparkle(at[0], at[1], at[2] + 0.2, count, power, colours),
    flakes,
    bubbles: blow,
    puff: (at, count, power, radius) => puff(at[0], at[2], count, power, radius),
    glow(toy, hex, strength) {
      if (glows.count >= glows.instanceMatrix.count) return
      // Brighter at night, fainter the higher the toy floats, and stronger in the lit look (`floorGlowMaterial` takes 0.6 of it).
      const k = strength * (0.4 + 0.6 * (u.night.value as number)) * Math.max(0, 1 - toy.center[1] / 4) * (u.lit ? 1.6 : 1)
      if (k < 0.02) return
      glowAt.makeScale(3, 1, 3).setPosition(toy.center[0], 0.02, toy.center[2])
      glows.setMatrixAt(glows.count, glowAt)
      glows.setColorAt(glows.count, glowTint.set(hex).multiplyScalar(k))
      glows.count++
    },
    later,
    emote,
    lim: {
      center: lim.center,
      get dancing() {
        return !!dance && t < dance.until
      },
      kick: (vx, vy, vz) => lim.kick(vx, vy, vz),
      face: setAct,
      dance: startDance,
      dizzy: () => dizzy(),
      sleepy: () => nod('sleepy'),
      point(at) {
        tuft.flick(Math.sign(at[0] - lim.center[0]) * 2.4, 0.6, 0)
      },
    },
  }
  /** Each toy's quirk and traits for this frame, and the floor glow they leave. */
  const tickQuirks = (dt: number) => {
    glows.count = 0
    for (const toy of toys) {
      if (!onStage(toy)) continue
      const q = asQuirk(toy)
      quirkOf(toy)?.tick?.(quirkStage, q, dt)
      tickTraits(quirkStage, q, toy.hex)
    }
    glows.instanceMatrix.needsUpdate = true
    if (glows.instanceColor) glows.instanceColor.needsUpdate = true
  }
  const startSpin = (turns: number, dur: number) => {
    spin = { t0: t, dur, turns, at: 0 }
    sound.whoosh()
  }
  const startFlip = () => {
    const vy = Math.min(wide ? 8.2 : 6.4, Math.sqrt(2 * grav() * Math.max(0.2, topY - 3.4)))
    const antic = 0.16
    jump(0, vy, 0, antic)
    flip = { t0: t + antic + 0.07, dur: Math.max(0.4, (2 * vy) / grav() - 0.16), at: 0 }
    setAct('flying', flip.dur + antic + 0.07)
    later(antic + flip.dur + 0.05, () => {
      setAct('smug', 1.2)
      sparkle(lim.center[0], lim.center[1] + 1.1, 0.6, 8)
      sound.sparkle()
    })
  }
  const resize = (target: number, dur: number) => {
    size.target = target
    size.until = t + dur
    size.v += (target - size.x) * 6
    sound.boing(target > 1 ? 0.9 : 0.3)
    if (target > 1) later(0.25, () => shock(lim.center[0], lim.center[2], 5))
  }

  // ── Mini Lims (the poke-combo easter egg) ────────────────────────
  type Mini = { jelly: Jelly; geo: THREE.BufferGeometry; parts: THREE.Object3D[]; eyes: THREE.Group[]; shadow: Shadow; nextHop: number; scale: number; eyeK: number; lid: number; rests: Vec3[] }
  let minis: Mini[] | null = null
  // Their materials exist from the start, so the stage builds them while it loads. The minis are Lim's own
  // jelly (`limJelly`), all of them one mesh and one draw: each vertex carries its mini's proxy slot (the minis
  // fill the proxies first, in order), which gives each its own chord, hem and outline.
  const miniN = { local: normalize(normalView), view: normalize(normalView), spec: normalize(normalView) }
  const miniSlot = attribute('slot', 'float')
  const miniMat = bodyMaterial(miniN, miniSlot.add(0.5).toInt(), miniCastNode(miniSlot))
  const miniHull = hullMaterial(ink, 0.02)
  miniHull.visible = !u.lit
  const miniShadow = shadowMaterial(u, PAL.top)
  /** Every mini's skin in one geometry, copied from each one's own after it is skinned (`updateMinis`). */
  let minisGeo: THREE.BufferGeometry | null = null
  const minisBody: THREE.Mesh[] = []
  const buildMinis = (): Mini[] => {
    const rest = gumdropRest(2)
    const built = Array.from({ length: MINIS }, (_, i) => {
      // Which of the litter this one is (`miniLook`): its build, its eyes, and the `cast` the material works
      // out from the slot it carries in its vertices, which gives it its tint and its mouth.
      const look = miniLook(i)
      const scale = MINI * look.build
      const jelly = new Jelly(rest.positions, {
        stiffness: 0.2, beta: 0.3, damping: 1.2, gravity: [0, -16, 0], floor: 0, friction: 0.4, substeps: 2,
      })
      jelly.upright = 0.14
      jelly.scale = scale
      const geo = skinnedJellyGeometry(jelly, rest.index)
      const miniEyes = [0, 1].map((k) => {
        const group = new THREE.Group()
        const rim = new THREE.Mesh(sphere, eyeHullMat)
        rim.scale.setScalar(1.13)
        group.add(new THREE.Mesh(sphere, eyeMats[k].mat), rim)
        return group
      })
      const shadow = makeShadow(miniShadow)
      const parts = [...miniEyes, shadow.mesh]
      for (const p of parts) p.visible = false
      scene.add(...miniEyes)
      info.set(jelly, { r: scale, m: 1 })
      return {
        jelly, geo, parts, eyes: miniEyes, shadow, nextHop: 0, scale,
        eyeK: look.eye,
        lid: look.lid,
        rests: eyeRests.map((e) => [e[0] * look.apart, e[1] + 0.02 * look.cast, e[2]] as Vec3),
      }
    })
    const verts = built[0].geo.attributes.position.count
    const merged = new THREE.BufferGeometry()
    const attr = (name: string, size: number, from?: (g: THREE.BufferGeometry) => ArrayLike<number>) => {
      const a = new THREE.BufferAttribute(new Float32Array(verts * MINIS * size), size)
      built.forEach((m, i) => a.array.set(from ? from(m.geo) : new Float32Array(verts).fill(i), i * verts * size))
      merged.setAttribute(name, a)
      return a
    }
    for (const name of ['position', 'normal', 'previous']) attr(name, 3, (g) => g.attributes[name === 'previous' ? 'position' : name].array).setUsage(THREE.DynamicDrawUsage)
    attr('rest', 3, (g) => g.attributes.rest.array)
    attr('slot', 1)
    const index = built[0].geo.index!.array
    merged.setIndex(Array.from({ length: MINIS * index.length }, (_, k) => index[k % index.length] + Math.floor(k / index.length) * verts))
    minisGeo = merged
    const mesh = new THREE.Mesh(merged, miniMat)
    mesh.renderOrder = 1
    const hull = new THREE.Mesh(merged, miniHull)
    hull.renderOrder = 2
    for (const m of [mesh, hull]) {
      m.frustumCulled = false
      m.visible = false
      minisBody.push(m)
    }
    scene.add(mesh, hull)
    return built
  }
  /** Put a body's rest shape (scaled) at a point, at rest. */
  const place = (jelly: Jelly, geo: THREE.BufferGeometry, scale: number, x: number, y: number, z: number) => {
    const rest = geo.attributes.rest.array as Float32Array
    let cy = 0
    for (let i = 1; i < rest.length; i += 3) cy += rest[i]
    cy /= jelly.count
    for (let i = 0; i < rest.length; i += 3) {
      jelly.x[i] = x + rest[i] * scale
      jelly.x[i + 1] = y + (rest[i + 1] - cy) * scale
      jelly.x[i + 2] = z + rest[i + 2] * scale
    }
    jelly.v.fill(0)
    jelly.goal.set(jelly.x)
    jelly.center[0] = x
    jelly.center[1] = y
    jelly.center[2] = z
  }
  const pop = () => {
    if (popped || reducedMotion) return
    minis ??= buildMinis()
    popped = { t0: t, merging: false }
    const [cx, cy, cz] = lim.center
    for (const toy of toys) unwear(toy)
    errand = keepy = null
    for (const p of limParts) p.visible = false
    limShadow.mesh.visible = false
    bodies.splice(bodies.indexOf(lim), 1)
    for (const m of minisBody) m.visible = true
    minis.forEach((m, i) => {
      const a = (i / MINIS) * Math.PI * 2
      place(m.jelly, m.geo, m.scale, cx + Math.cos(a) * 0.4, Math.max(0.4, cy) + Math.sin(a) * 0.3, cz * 0.5)
      m.jelly.kick(Math.cos(a) * 4.5, 4.5 + Math.random() * 3 + Math.sin(a) * 2, (Math.random() - 0.5) * 2)
      m.nextHop = t + 0.9 + Math.random() * 0.6
      m.jelly.scale = m.scale
      for (const p of m.parts) p.visible = true
      bodies.push(m.jelly)
    })
    inflate = 0
    pokes = []
    dance = flip = spin = null
    burst(60, 1.15)
    sparkle(cx, cy, cz + 1, 12, 1.4)
    ripple(cx, cz, 5.5, 1.3)
    shock(cx, cz, 3.2)
    shake += 0.09
    setAct('whee', 6)
    sound.pop()
    emote('pop!')
  }
  const merge = () => {
    if (!popped || !minis) return
    let mx = 0
    for (const m of minisBody) m.visible = false
    for (const m of minis) {
      mx += m.jelly.center[0] / MINIS
      for (const p of m.parts) p.visible = false
      bodies.splice(bodies.indexOf(m.jelly), 1)
    }
    place(lim, limGeo, 1, THREE.MathUtils.clamp(mx, -halfW + 1.2, halfW - 1.2), restC[1] + 0.81, 0)
    for (const p of limParts) p.visible = true
    limShadow.mesh.visible = true
    bodies.unshift(lim)
    popped = null
    entryScale = 0.32
    entryVel = 2
    squash.x = 0
    squash.v = 0
    setAct('happy', 1.6)
    puff(lim.center[0], 0, 10, 1.3)
    shock(lim.center[0], 0, 4)
    sound.pop()
    later(0.12, () => sound.chime())
    emote('ta-da!')
    active()
  }

  // ── Feeding ──────────────────────────────────────────────────────
  // Keep only presentation geometry. The real toy leaves the solver and the
  // inventory as usual. These opaque meshes enter the gel's existing stage copy.
  const meals: { model: ReturnType<typeof buildItemModel>; born: number; radius: number; name: string }[] = []
  let mealFrame = 0
  const digest = (index = 0) => {
    const [meal] = meals.splice(index, 1)
    meal?.model.group.removeFromParent()
    meal?.model.dispose()
  }
  const swallow = (toy: Toy) => {
    // A static meal never ages out. Refresh repeated foods in place so
    // feeding the renewable bean cannot accumulate copies on a still stage.
    const duplicate = reducedMotion ? meals.findIndex(meal => meal.name === toy.spec.name) : -1
    if (duplicate >= 0) digest(duplicate)
    if (meals.length === 3) digest()
    const mesh = toy.key && toyMeshNow(toy.key)
    const model = mesh && toy.key ? modelLook(ITEMS[toy.key].spec, mesh, toy.rest, u, itemMats) : buildItemModel(toy.spec, itemMats)
    model.group.matrixAutoUpdate = true
    const bounds = new THREE.Box3().setFromObject(model.group)
    const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius
    const offset = bounds.getCenter(new THREE.Vector3())
    for (const child of model.group.children) child.position.sub(offset)
    scene.add(model.group)
    meals.push({ model, name: toy.spec.name, born: t, radius: Math.max(radius, 0.01) })
    // Several actions in one chat response can share a presentation frame.
    // Present the final inventory once more when there is no animation loop.
    if (reducedMotion && !mealFrame) {
      mealFrame = requestAnimationFrame(() => {
        mealFrame = 0
        if (!gone) stage.requestRender()
      })
    }
  }
  const floatMeals = () => {
    while (meals.length && t - meals[0].born >= 9) digest()
    const { x, z, lo, h, w } = skinBox
    const unit = Math.min(w, h * 0.55)
    for (const slot of u.meals) slot.value.set(0, 0, 0, 0)
    for (let i = 0; i < meals.length; i++) {
      const { model, born, radius } = meals[i]
      const age = reducedMotion ? 2 : t - born
      const dive = THREE.MathUtils.smoothstep(age, 0, 0.75)
      const fade = 1 - THREE.MathUtils.smoothstep(age, 7, 9)
      const phase = age * 1.7 + i * 2.4
      const lane = (i - (meals.length - 1) / 2) * 0.36
      const group = model.group
      group.visible = !popped
      group.scale.setScalar((unit * (meals.length === 1 ? 0.28 : 0.19) * fade) / radius)
      group.position.set(
        x + w * (lane + Math.sin(phase) * (meals.length === 1 ? 0.32 : 0.065)),
        lo + h * (0.43 - dive * (meals.length === 3 && i === 1 ? 0.235 : 0.17) + Math.cos(phase) * 0.04),
        z + unit * (0.46 - dive * 0.23 + 0.05 * Math.sin(phase)),
      )
      group.rotation.set(0.2 * Math.cos(phase), 0.54 * Math.sin(age + i), -0.42 * Math.sin(phase))
      u.meals[i].value.set(group.position.x, group.position.y, group.position.z, unit * fade * (meals.length === 1 ? 1 : 0.72))
    }
  }
  const eat = (toy: Toy) => {
    quirkOf(toy)?.eaten?.(quirkStage, asQuirk(toy))
    toy.eatenAt = t
    toy.jelly.gravity = [0, 0, 0]
    toy.jelly.anchor = { target: mouthAt, k: 420, c: 30 }
    const inPlay = bodies.indexOf(toy.jelly)
    if (inPlay >= 0) bodies.splice(inPlay, 1)
    later(0.26, () => {
      if (!toys.includes(toy)) return
      swallow(toy)
      toy.look.group.visible = toy.shadow.mesh.visible = false
      toy.eatenAt = -1
      toy.backAt = toy.renew ? t + 6 + Math.random() * 3 : Infinity
      toy.jelly.anchor = null
      // Anything but a starter toy is gone for good once it is swallowed.
      if (!toy.renew) later(0, () => removeToy(toy, false))
      full += 1
      chewUntil = t + 1.1
      // Eyes open and on the busy cheek while chewing; shut only for the swallow.
      setAct('munch', 1.1)
      later(1.1, () => setAct('chew', 0.32))
      // Four chews, cheeks out on each, then the swallow.
      for (let k = 0; k < 4; k++) {
        later(0.06 + k * 0.26, () => {
          cheeks.v += 9
          chewSide = k % 2 ? 1 : -1
          lim.kick(chewSide * 0.18, 0, 0)
          u.browL.value.y += 0.02
          sound.blip()
        })
      }
      later(1.1, () => {
        // The gulp: a swallow down, and the belly swells where the colour starts.
        squash.v += 2.6
        size.v += 0.9
        sound.gulp()
        // The colour rises from the belly as the bean goes down.
        u.tint.value.set(toy.hex)
        u.tintLevel.value = 0.1
        tintGoal = 0.56
        tintUntil = t + 9
      })
      later(1.45, () => {
        if (toy.has('hot')) {
          // Too spicy: steam, a yelp, and a lap of the stage.
          setAct('shock', 1.4)
          u.tint.value.set('#E8402E')
          emote('HOT!')
          sound.squeak()
          jump(0, 6, 0, 0.04)
          for (let k = 0; k < 4; k++) later(k * 0.12, () => sparkle(mouthAt[0], mouthAt[1], mouthAt[2] + 0.2, 4, 0.7))
          return
        }
        if (toy.has('cold')) {
          setAct('worried', 1.4)
          emote('brr!')
          for (let k = 0; k < 8; k++) later(k * 0.06, () => lim.kick(k % 2 ? -0.9 : 0.9, 0, 0))
          return
        }
        setAct('smug', 1.1)
        emote(full >= 3 ? 'so full…' : 'yum!')
        if (full >= 3) later(0.9, () => nod('now'))
      })
      later(2.8, () => {
        if (sleep !== 'awake' || popped) return
        // A burp, and the embarrassment afterwards.
        squash.v -= 4
        lim.kick(0, 1.6, 0)
        setAct('ooh', 0.5)
        sound.burp()
        emote('burp')
        later(0.5, () => setAct('smug', 0.9))
      })
    })
  }
  let tintGoal = 0
  let tintUntil = 0
  const returnToy = (toy: Toy) => {
    toy.backAt = -1
    toy.jelly.scale = 1
    toy.jelly.gravity = toyGravity(toy)
    seat(toy)
    place(toy.jelly, toy.geo, 1, toy.slot, topY + 0.4, toy.depth)
    toy.prev = [...toy.jelly.center]
    toy.by = null
    toy.look.group.visible = toy.shadow.mesh.visible = true
    onTop(toy, false)
    wakeToy(toy)
    bodies.push(toy.jelly)
  }

  // ── The world: items in and out ──────────────────────────────────
  // `saved` keeps a bean that has been eaten and is growing back; otherwise only what is really on the stage.
  const worldNow = (saved = false): LimWorld => ({
    items: [...toys.filter((toy) => (saved ? toy.backAt !== Infinity : toy.backAt < 0)).map((toy) => toy.spec), ...fixtures.map((f) => f.spec)],
    place: site,
    tweak: mods,
    worn: toys.filter((toy) => toy.worn).map((toy) => toy.spec.name),
    score: fixtures.length ? { ...tally } : undefined,
  })
  const changed = () => opts.onWorld?.(worldNow(true))
  /** Where a thing at `x`, `z` stands across the screen, and how much wider it looks there than at Lim's depth. */
  const onScreen = (x: number, z: number) => {
    const k = camBase.z / (camBase.z - z)
    return { x: shiftX + (x - shiftX) * k, k }
  }
  /** Half the width a toy shows across the screen at Lim's depth, and how far its middle sits off its body's. */
  const acrossOf = (toy: Toy) => {
    const shape = info.get(toy.jelly)?.shape
    return shape ? { mid: shape.centre[0], half: shape.half[0] } : { mid: 0, half: toy.r }
  }
  /**
   * A free spot on the floor, as far from the other items as it can get. The camera looks down the depth,
   * so a toy straight behind another is hidden by it: room is counted across the screen. Where two must
   * share a stretch of it, both still read: the overlap is a sliver of the smaller, the smaller stands in
   * front, and nothing stands inside anything else.
   */
  const seat = (toy: Toy) => {
    const mine = acrossOf(toy)
    // With motion reduced a floaty thing hangs in the air (`addItem`), clear of whatever stands below it.
    const high = reducedMotion && toy.has('floaty') ? 1.4 : toy.half[1]
    // Lim's skirt, as wide as it looks across the screen; a toy only ever overlaps its hem, from in front.
    const limHalf = 1.05
    const limAt = onScreen(lim.center[0], lim.center[2])
    // A toy may not stand inside the goal, nor past where the stage fades out.
    const goalLine = (goalOf()?.front ?? -Infinity) + 0.35 + toy.r
    const outer = Math.max(limHalf + mine.half, reach - 0.05 - mine.half)
    const near = Math.min(outer, reducedMotion ? limHalf - 0.35 : limHalf + mine.half + 0.05)
    // Nothing nudges things apart when motion is reduced, so the spot is chosen in depth too and must stand
    // clear where it will stay; the outermost spots fill first, so the floor beside Lim is left for a later
    // toy to stand in front of its hem. In motion a toy drops in beside Lim and finds its own room.
    const depths = reducedMotion ? [-0.5, -0.2, 0.1, 0.4, 0.7, 1, 1.3] : [-0.4 + (toys.indexOf(toy) % 3) * 0.42]
    const lean = reducedMotion ? 0.12 : -0.12
    let bestScore = -Infinity
    for (let side = -1; side <= 1; side += 2) {
      for (let d = near; d <= outer + 1e-6; d += 0.05) {
        const x = Math.max(goalLine, side * d)
        for (const z of depths) {
          const me = onScreen(x + mine.mid, z)
          const wide = mine.half * me.k
          let across = 3
          let solid = 3
          let cost = 0
          const share = (overlap: number, readable: boolean) => {
            // An overlap that hides too much of either, or the bigger thing in front, rules the spot out.
            if (overlap > 0) cost += readable ? overlap * 3 : 5 + overlap * 20
          }
          for (const other of toys) {
            if (other === toy || other.backAt >= 0 || other.worn) continue
            const theirs = acrossOf(other)
            const them = onScreen(other.jelly.center[0] + theirs.mid, other.jelly.center[2])
            const gap = Math.abs(me.x - them.x) - wide - theirs.half * them.k
            const smaller = Math.min(wide, theirs.half * them.k)
            const smallInFront = wide <= theirs.half * them.k ? z > other.jelly.center[2] + 0.2 : other.jelly.center[2] > z + 0.2
            solid = Math.min(solid, Math.hypot(other.jelly.center[0] - x, other.jelly.center[2] - z) - other.r - toy.r)
            if (Math.abs(other.jelly.center[1] - high) > other.half[1] + toy.half[1]) continue
            across = Math.min(across, gap)
            share(-gap, -gap <= 0.3 * smaller && smallInFront)
          }
          // Lim's hem may be covered by a hand's breadth, by a toy standing in front of it: its face stays clear.
          const hem = limHalf + wide - Math.abs(me.x - limAt.x)
          const clearOfLim = Math.hypot(x - lim.center[0], z - lim.center[2]) - 1 - toy.r
          share(hem, reducedMotion && hem <= 0.3 && clearOfLim >= 0 && z > lim.center[2])
          // Nor may it stand past the stage's edge, where the canvas cuts it off or the panel fades it out.
          share(Math.abs(me.x) + wide - reach, false)
          if (Math.abs(me.x) + wide > reach) cost += 5
          // Room on screen matters most, then room in depth.
          const score = Math.min(0.5, Math.max(0, across)) * 3 + Math.min(0.5, solid) * 0.5 + Math.min(0, solid) * 20 - cost + Math.abs(x) * lean - Math.abs(z) * 0.05
          if (score > bestScore) {
            bestScore = score
            toy.slot = x
            toy.depth = z
          }
        }
      }
    }
  }
  /** Trade a toy's jelly look for its model once the model has arrived and its materials are built. */
  const dressToy = async (toy: Toy) => {
    const { key } = toy
    if (!key || toyMeshNow(key)) return
    const model = await loadToyMesh(key)
    if (!model || gone) return
    const look = modelLook(ITEMS[key].spec, model, toy.rest, u, itemMats)
    const built = await (post ? post.compile(look.group) : renderer.compileAsync(look.group, camera, scene)).then(() => true, () => false)
    if (!built || gone || !toys.includes(toy)) return look.dispose()
    look.group.visible = toy.look.group.visible
    look.onTop(toy.top)
    toy.look.dispose()
    toy.look = look
    scene.add(look.group)
    look.update(toy.geo, toy.jelly)
    stage.requestRender()
  }
  const shapeOf = (spec: ItemSpec): BodyShape => {
    const { lo, hi } = itemBounds(spec)
    // How round the body is: a ball meets you as a ball, a box at its corners; several parts fill their box loosely.
    const round = spec.parts.length > 1 ? 0.55 : ROUND[spec.parts[0].shape]
    return {
      centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
      half: [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, Math.max(0.04, (hi[2] - lo[2]) / 2)],
      round,
    }
  }
  const addToy = (spec: ItemSpec, renew: boolean, height: number) => {
    const toy = makeToy(spec, renew)
    void dressToy(toy)
    toys.push(toy)
    info.set(toy.jelly, { r: toy.r, m: toy.has('heavy') ? 4 : 1, toy, shape: shapeOf(spec) })
    bodies.push(toy.jelly)
    seat(toy)
    toy.jelly.gravity = toyGravity(toy)
    if (air().slippery) toy.jelly.friction = 0.96
    place(toy.jelly, toy.geo, 1, toy.slot, Math.max(height, toy.half[1] + 0.02), toy.depth)
    toy.prev = [...toy.jelly.center]
    return toy
  }
  const addFixture = (spec: ItemSpec) => {
    const f = new Fixture(spec, itemMats)
    fixtures.push(f)
    scene.add(f.group)
    placeFixtures()
    return f
  }
  const removeFixture = (f: Fixture, poof: boolean) => {
    const i = fixtures.indexOf(f)
    if (i < 0) return
    fixtures.splice(i, 1)
    if (aim === f) aim = null
    if (poof && !reducedMotion) {
      sparkle(f.target[0], f.target[1], f.target[2] + 0.3, 9, 0.9)
      sound.pop()
    }
    f.dispose()
    placeFixtures()
    // Nothing left to score in: the game is over.
    if (!fixtures.length) tally.you = tally.lim = rally = 0
    changed()
  }
  const removeToy = (toy: Toy, poof: boolean) => {
    const i = toys.indexOf(toy)
    if (i < 0) return
    if (held === toy) {
      snatched = true
      pointer.release()
      snatched = false
      held = null
    }
    toys.splice(i, 1)
    const b = bodies.indexOf(toy.jelly)
    if (b >= 0) bodies.splice(b, 1)
    info.delete(toy.jelly)
    if (errand?.toy === toy) errand = null
    if (keepy?.toy === toy) keepy = null
    if (poof && !reducedMotion) {
      sparkle(toy.jelly.center[0], toy.jelly.center[1], toy.jelly.center[2] + 0.2, 7, 0.8)
      sound.pop()
    }
    scene.remove(toy.shadow.mesh)
    toy.look.dispose()
    toy.geo.dispose()
    changed()
  }

  // ── Wearing things ───────────────────────────────────────────────
  const unwear = (toy: Toy) => {
    if (!toy.worn) return
    toy.worn = null
    if (toy.key === 'sunglasses') toy.jelly.scale = 1
    changed()
    toy.jelly.anchor = null
    toy.jelly.upright = 0
    toy.jelly.gravity = toyGravity(toy)
    bodies.push(toy.jelly)
    wakeToy(toy)
    if (reducedMotion) {
      seat(toy)
      place(toy.jelly, toy.geo, 1, toy.slot, toy.half[1] + 0.02, toy.depth)
      return
    }
    toy.jelly.kick((Math.random() < 0.5 ? -1 : 1) * 2.4, 3.2, 0)
  }
  // The catalog shades have long arms. Their lenses project below the bridge
  // from the elevated camera, so lift the bridge and fit the pair over both eyes.
  const wearTarget = (toy: Toy, out: Vec3) => {
    if (toy.worn === 'hat') return onSkin([0, 0.84 + toy.half[1], 0.02], out)
    const lift = toy.key === 'sunglasses' ? 0.21 : 0.01
    return onSkin([0, anchors.eyeY + lift, eyeL.p[2] + 0.2], out)
  }
  const wear = (toy: Toy) => {
    const slot = toy.has('hat') ? 'hat' : 'glasses'
    for (const other of toys) if (other.worn === slot) unwear(other)
    toy.worn = slot
    if (toy.key === 'sunglasses') toy.jelly.scale = 1.38
    changed()
    wakeToy(toy)
    onTop(toy, false)
    const b = bodies.indexOf(toy.jelly)
    if (b >= 0) bodies.splice(b, 1)
    toy.jelly.gravity = [0, 0, 0]
    toy.jelly.anchor = { target: [...toy.jelly.center], k: 900, c: 55 }
    toy.jelly.upright = 0.5
    if (reducedMotion) {
      // Nothing will spring it into place: put it there.
      wearTarget(toy, tmp)
      place(toy.jelly, toy.geo, 1, tmp[0], tmp[1], tmp[2])
      return
    }
    later(0.45, () => {
      setAct('smug', 1.3)
      emote('ta-da!')
      sound.sparkle()
      squash.v += 2
    })
  }

  // ── Things Lim does with an item ─────────────────────────────────
  /** Hop over next to an item, then do something once there. */
  const approach = (toy: Toy, then: () => void, gap = 0.15, side = Math.sign(lim.center[0] - toy.jelly.center[0]) || 1) => {
    // Lim's skirt is about 1.25 wide: stand that far off, plus the item, plus a gap.
    const leftmost = Math.max(-reach + 1.15, (goalOf()?.front ?? -Infinity) + 1.35)
    const x = THREE.MathUtils.clamp(toy.jelly.center[0] + side * (1.25 * lim.scale + toy.r + gap), leftmost, reach - 1.15)
    call = { x, z: 0, until: t + 3.2 }
    errand = { toy, then, by: t + 1.9, x }
    nextHomeHop = Math.min(nextHomeHop, t + 0.15)
  }
  /** Send an item up in an arc that comes down over Lim's head. */
  const lob = (toy: Toy) => {
    wakeToy(toy)
    follow(toy)
    const g = Math.max(2, -toyGravity(toy)[1] || ITEM_G * air().gravity)
    lim.attach(headTopRest, tmp2)
    const peak = Math.min(topY - toy.r - 0.1, tmp2[1] + 1.25)
    const up = Math.sqrt(2 * g * Math.max(0.3, peak - toy.jelly.center[1]))
    // Time to rise to the peak and fall back to just above the head.
    const time = up / g + Math.sqrt((2 * Math.max(0.05, peak - tmp2[1] - toy.r - 0.3)) / g)
    toy.jelly.velocity(tmp)
    toy.jelly.kick((lim.center[0] - toy.jelly.center[0]) / time - tmp[0], up - tmp[1], -tmp[2])
    toy.jelly.spin(0, 0, (Math.random() - 0.5) * 5)
  }
  /** Lim takes a shot: a lob at the hoop, or a low drive at the goal. False if there is nothing to shoot at. */
  const shoot = (toy: Toy) => {
    const hoop = hoopOf()
    const goal = goalOf()
    // What was asked for; else what the ball is for; else whichever is there.
    const named = /basket/.test(toy.spec.name) ? hoop : /soccer|foot/.test(toy.spec.name) ? goal : null
    const f = (aim && fixtures.includes(aim) ? aim : null) ?? named ?? (hoop && goal ? (Math.random() < 0.5 ? hoop : goal) : (hoop ?? goal))
    aim = null
    if (!f) return false
    // Line up behind the ball, on the far side from the target.
    approach(toy, () => {
      if (!fixtures.includes(f)) return
      wakeToy(toy)
      toy.by = 'lim'
      toy.from = toy.jelly.center[0]
      const c = toy.jelly.center
      // Lim is decent, not perfect: a miss rattles the rim or clears the bar.
      const sure = Math.random() < 0.62
      if (f.kind === 'hoop') {
        const lob = () => {
          if (!toys.includes(toy) || toy === held || !fixtures.includes(f)) return
          wakeToy(toy)
          // Solve the lob through the drag the ball flies with: v' = -g - k·v, to arrive just over the rim after T.
          const g = Math.max(3, -toyGravity(toy)[1])
          const k = Math.max(0.05, toy.jelly.damping)
          const dx = f.target[0] - c[0]
          const T = (0.95 + Math.abs(dx) * 0.1) * Math.sqrt(16 / g)
          const glide = (1 - Math.exp(-k * T)) / k
          const off = sure ? (Math.random() - 0.5) * 0.12 : (Math.random() < 0.5 ? -1 : 1) * (0.42 + Math.random() * 0.5)
          toy.jelly.velocity(tmp)
          toy.jelly.kick(
            (dx + off) / glide - tmp[0],
            (f.target[1] + 0.12 - c[1] + (g * T) / k) / glide - g / k - tmp[1],
            (f.target[2] - c[2]) / glide - tmp[2],
          )
          // Backspin, like a proper jump shot.
          toy.jelly.spin(0, 0, Math.sign(dx) * 5)
        }
        // Lim could not get behind the ball (it is against the goal or the wall): flick it up first, and shoot from over its own head.
        if (Math.sign(lim.center[0] - c[0]) === Math.sign(f.target[0] - c[0])) {
          toy.jelly.velocity(tmp)
          toy.jelly.kick(-tmp[0], 7.6 - tmp[1], -tmp[2])
          later(0.36, lob)
        } else lob()
        if (lim.contacts > 0) lim.kick(0, 3.4, 0)
        squash.v -= 2.2
        tuft.flick(0, 4, 0)
        setAct('whee', 0.9)
        emote('hup!')
        sound.boing(0.6)
      } else {
        const dir = Math.sign(f.target[0] - c[0]) || -1
        lim.kick(dir * 2.4, 2.6, 0)
        squash.v += 2
        later(0.13, () => {
          if (!toys.includes(toy)) return
          wakeToy(toy)
          toy.jelly.velocity(tmp)
          toy.jelly.kick(dir * (6.5 + Math.random() * 2) - tmp[0], (sure ? 1.5 + Math.random() * 1.2 : 4.8 + Math.random() * 1.5) - tmp[1], (f.target[2] - c[2]) * 1.2 - tmp[2])
          toy.jelly.spin(0, 0, -dir * 7)
          sparkle(c[0], c[1], c[2] + 0.3, 5)
          sound.bonk(0.7)
          setAct('whee', 0.8)
        })
      }
      // Watch where it goes; in a rally, go again.
      later(3.4, () => {
        if (rally > 0 && toys.includes(toy) && !popped && held !== toy && sleep === 'awake' && !grabbed) {
          rally--
          aim = f
          play('shoot', toy)
        } else rally = 0
      })
    }, 0.12, Math.sign(toy.jelly.center[0] - f.target[0]) || 1)
    return true
  }
  /** Something went through the hoop or over the line. */
  const scoreWith = (f: Fixture, toy: Toy) => {
    toy.scoredAt = t
    const by = toy.by ?? 'you'
    // One shot, one score: a rebound that rolls back in counts for nobody.
    toy.by = null
    // From the far side of the stage it is a three.
    const points = f.kind === 'hoop' ? (Math.abs(toy.from - f.target[0]) > 3.1 ? 3 : 2) : 1
    tally[by] += points
    f.swish()
    wakeToy(toy)
    if (f.kind === 'hoop') {
      // The net takes the pace off it.
      toy.jelly.velocity(tmp)
      toy.jelly.kick(-tmp[0] * 0.7, 0, -tmp[2] * 0.7)
    } else {
      // It sits in the net for a moment, then rolls back out.
      later(1, () => {
        if (!toys.includes(toy) || toy === held || !fixtures.includes(f)) return
        wakeToy(toy)
        toy.jelly.kick(f.out * (3 + Math.random()), 2.6, 0)
      })
    }
    opts.onScore?.({ ...tally, kind: f.kind, by, points })
    changed()
    if (reducedMotion) return
    sparkle(f.target[0], f.target[1], f.target[2] + 0.4, 10, 1.1)
    sound.chime()
    active(true)
    if (popped) return
    const hoop = f.kind === 'hoop'
    if (by === 'lim') {
      emote(hoop ? (points === 3 ? 'three!' : 'swish!') : 'GOAL!')
      setAct('happy', 1.8)
      jump(0, 4.4, 0, 0.05)
      later(0.3, () => startSpin(1, 0.45))
      burst(28, 0.9)
    } else {
      emote(hoop ? (points === 3 ? 'from downtown!' : 'nice shot!') : 'goal!')
      setAct('whee', 1.3)
      jump(0, 3.4, 0, 0.05)
      burst(20, 0.8)
    }
  }
  const play = (action: Action, toy: Toy) => {
    if (reducedMotion || popped || toy.backAt >= 0 || toy.eatenAt >= 0) return
    active(true)
    const gaze = () => {
      wander.x = THREE.MathUtils.clamp((toy.jelly.center[0] - lim.center[0]) / 1.4, -1, 1)
      wander.y = THREE.MathUtils.clamp((toy.jelly.center[1] - lim.center[1]) / 1.2, -0.7, 0.9)
      wander.until = t + 1.8
      look.at = -10
    }
    gaze()
    if (action !== 'remove') follow(toy)
    if (action === 'remove') {
      // Something Lim is wearing comes off; anything else goes back in the box.
      if (toy.worn) {
        emote('phew')
        return unwear(toy)
      }
      emote('bye!')
      return removeToy(toy, true)
    }
    if (toy.worn && action !== 'look') unwear(toy)
    if (action === 'look') {
      setAct('ooh', 0.9)
      squash.v += 1.5
    } else if (action === 'eat') {
      if (!toy.has('edible')) {
        setAct('squint', 0.9)
        emote('not food!')
        for (let k = 0; k < 4; k++) later(k * 0.09, () => lim.kick(k % 2 ? -1 : 1, 0, 0))
        return
      }
      setAct('aah', 0.5)
      wakeToy(toy)
      later(0.3, () => {
        if (toys.includes(toy) && toy.eatenAt < 0 && !popped) {
          onTop(toy, true)
          eat(toy)
        }
      })
    } else if (action === 'wear') {
      if (!toy.has('hat') && !toy.has('glasses')) {
        setAct('thinking', 0.9)
        return emote('how?')
      }
      wakeToy(toy)
      wear(toy)
    } else if (action === 'shoot' || (action === 'kick' && goalOf() && !toy.has('heavy'))) {
      // With a goal up, a kick is a shot on goal. With nothing to shoot at, a shot is just a kick.
      if (action === 'kick') aim = goalOf()
      if (!shoot(toy)) play('kick', toy)
    } else if (action === 'kick') {
      approach(toy, () => {
        const dir = Math.sign(toy.jelly.center[0] - lim.center[0]) || 1
        lim.kick(dir * 2.4, 2.6, 0)
        squash.v += 2
        later(0.13, () => {
          wakeToy(toy)
          if (toy.has('heavy')) {
            // It barely budges, and Lim bounces off.
            toy.jelly.kick(dir * 0.8, 0.6, 0)
            lim.kick(-dir * 3, 2.2, 0)
            setAct('hit', 0.5)
            emote('oof!')
            sound.bonk(0.9)
            return
          }
          toy.by = 'lim'
          toy.from = toy.jelly.center[0]
          toy.jelly.kick(dir * (4.5 + Math.random() * 2), 5.5 + Math.random() * 1.5, 0)
          toy.jelly.spin(0, 0, -dir * 7)
          sparkle(toy.jelly.center[0], toy.jelly.center[1], toy.jelly.center[2] + 0.3, 5)
          sound.bonk(0.7)
          setAct('happy', 1)
          if (toy.has('musical')) sound.beat(0)
        })
      })
    } else if (action === 'bounce') {
      approach(toy, () => {
        // Pop it up over Lim's head and keep it up.
        wakeToy(toy)
        toy.jelly.velocity(tmp)
        lob(toy)
        keepy = { toy, count: 0, until: t + 8, cool: t + 0.4 }
        setAct('whee', 0.8)
      }, 0.3)
    } else if (action === 'hug' && (toy.has('prickly') || toy.has('hot') || toy.has('cold'))) {
      // Some things don't hug back.
      approach(toy, () => (toy.has('prickly') ? ouch(toy) : feel(toy)), 0)
    } else if (action === 'hug') {
      approach(toy, () => {
        hugSide = Math.sign(toy.jelly.center[0] - lim.center[0]) || 1
        hugUntil = t + 1.5
        setAct('chew', 1.5)
        happyUntil = t + 2.2
        love(4)
        wakeToy(toy)
        toy.jelly.kick(-hugSide * 1.2, 1.2, 0)
        emote('aww')
        sound.sparkle()
      }, 0)
    } else if (action === 'nap') {
      approach(toy, () => {
        napUntil = t + 9
        nod('now')
      }, 0.05)
    } else if (action === 'dance') {
      startDance(4.5)
      emote('♪')
    }
  }
  /** What Lim makes of something new. */
  const greet = (toy: Toy, then?: Action) => {
    if (reducedMotion) return
    const act1 =
      then ??
      (toy.has('scary') ? null
        : toy.has('hat') || toy.has('glasses') ? 'wear'
        : toy.has('musical') ? 'dance'
        : toy.has('hot') || toy.has('cold') || toy.has('prickly') ? 'hug'
        : toy.ball ? (fixtures.length ? 'shoot' : 'bounce')
        : 'look')
    later(0.2, () => {
      if (!toys.includes(toy)) return
      play('look', toy)
      emote(toy.spec.name.length <= 12 ? `${toy.spec.name}!` : 'ooh!')
    })
    later(1.1, () => {
      if (!toys.includes(toy) || popped) return
      if (!act1) {
        // Scary: jump, then back off to the far side and peek.
        setAct('shock', 0.9)
        emote('eek!')
        sound.squeak()
        lim.kick(-Math.sign(toy.jelly.center[0]) * 1.5, 3.4, 0)
        call = { x: -Math.sign(toy.jelly.center[0] || 1) * Math.max(0, reach - 1.25), z: 0, until: t + 6 }
        later(0.9, () => setAct('worried', 2.4))
      } else if (act1 !== 'look') play(act1, toy)
    })
  }
  /** Too hot or too cold to cuddle. */
  const feel = (toy: Toy) => {
    const away = Math.sign(lim.center[0] - toy.jelly.center[0]) || 1
    if (toy.has('hot')) {
      setAct('shock', 0.9)
      emote('hot!')
      sound.squeak()
      lim.kick(away * 2.4, 4, 0)
      sparkle(toy.jelly.center[0], toy.jelly.center[1] + toy.r, toy.jelly.center[2] + 0.3, 5, 0.6)
    } else {
      setAct('worried', 1.4)
      emote('brr!')
      for (let k = 0; k < 10; k++) later(k * 0.055, () => lim.kick(k % 2 ? -0.9 : 0.9, 0, 0))
    }
  }
  const ouch = (toy: Toy) => {
    lastOuch = t
    setAct('hit', 0.6)
    emote('ouch!')
    sound.squeak()
    const away = Math.sign(lim.center[0] - toy.jelly.center[0]) || 1
    lim.kick(away * 2.6, 3.6, 0)
    sparkle(toy.jelly.center[0], toy.jelly.center[1] + toy.r, toy.jelly.center[2] + 0.3, 4, 0.6)
    later(0.6, () => setAct('worried', 1.2))
  }
  const MUTTERS = ['hmm…', 'mixing…', 'a pinch of sparkle', 'squish, squish', 'nearly…', 'so close…']
  /** Waiting on the model: a ring of sparkles gathers overhead while Lim fusses beneath it. */
  const conjureBeat = () => {
    if (!conjuring || popped) return
    const age = t - conjuring
    lim.attach(headTopRest, tmp)
    const cx = tmp[0]
    const cy = Math.min(topY - 0.5, tmp[1] + 0.95)
    if (t > nextSpark) {
      nextSpark = t + 0.07
      // The ring tightens and quickens the longer it takes.
      const a = t * (4 + Math.min(4, age * 0.4))
      const r = 0.75 - Math.min(0.35, age * 0.03) + Math.sin(t * 3) * 0.06
      const s = stars.spawn(CONFETTI[Math.floor(t * 9) % CONFETTI.length], 0.55, 0.07 + Math.random() * 0.05)
      s.p.set(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.42, 0.4 + Math.sin(a) * 0.3)
      s.v.set(-Math.sin(a) * 0.6, 0.25, 0)
      s.spin = 6
    }
    if (t > nextMutter) {
      nextMutter = t + 1.7
      // Past the last line it keeps to the late ones rather than starting over.
      emote(MUTTERS[mutters < MUTTERS.length ? mutters : MUTTERS.length - 2 + (mutters % 2)])
      mutters++
      // Up on tiptoe for a look, then a little stir.
      if (mutters % 2) jump(0, 2.6, 0, 0.06)
      else for (let k = 0; k < 4; k++) later(k * 0.1, () => lim.kick(k % 2 ? -1 : 1, 0, 0))
      tuft.flick((Math.random() - 0.5) * 5, 2, 0)
      sound.blip()
    }
    // Eyes on the sparkles.
    wander.x = Math.sin(t * 1.4) * 0.35
    wander.y = 0.9
    wander.until = t + 0.3
    look.at = -10
    if (!act || act.until < t + 0.2) setAct(mutters % 2 ? 'ooh' : 'typing', 0.6)
  }
  /** Errands and games in progress (called every frame). */
  const pastimes = () => {
    conjureBeat()
    if (errand) {
      const near = Math.abs(lim.center[0] - errand.x) < 0.4 && lim.contacts > 0
      if (!toys.includes(errand.toy) || popped) errand = null
      else if (near || t > errand.by) {
        const { then } = errand
        errand = null
        call = null
        then()
      }
    }
    if (keepy) {
      const { toy } = keepy
      toy.jelly.velocity(tmp)
      const dx = toy.jelly.center[0] - lim.center[0]
      lim.attach(headTopRest, tmp2)
      const overhead = Math.abs(dx) < 1.1 && toy.jelly.center[1] < tmp2[1] + 0.5 + toy.r && toy.jelly.center[1] > tmp2[1] - 0.3
      if (!toys.includes(toy) || popped || grabbed || t > keepy.until || held === toy) keepy = null
      else if (overhead && tmp[1] < 0 && t > keepy.cool) {
        // Header: Lim hops into it and sends it back up over its head.
        keepy.count++
        keepy.cool = t + 0.35
        if (lim.contacts > 0) lim.kick(dx * 0.8, 2.4, 0)
        squash.v -= 2
        tuft.flick(0, 4, 0)
        lob(toy)
        sound.boing(0.5)
        opts.onEmote?.(`${keepy.count}!`, 'bounce')
        if (keepy.count >= 5) {
          keepy = null
          later(0.5, () => {
            setAct('smug', 1.3)
            burst(24, 0.8)
          })
        }
      } else if (toy.jelly.contacts > 0 && t > keepy.cool + 0.5) {
        // Dropped it.
        const count = keepy.count
        keepy = null
        setAct(count >= 2 ? 'happy' : 'sad', 1)
        emote(count >= 2 ? 'phew!' : 'oops')
      }
    }
  }
  /** How the place makes Lim feel, now and then. */
  const moodBeat = () => {
    const w = air().weather
    const mood2 = w === 'rain' ? 'wet' : w === 'snow' ? 'cold' : (site?.mood ?? (air().gravity < 0.6 ? 'floaty' : null))
    if (!mood2) return
    if (mood2 === 'cold') {
      setAct('worried', 1.1)
      emote('brr')
      for (let k = 0; k < 10; k++) later(k * 0.055, () => lim.kick(k % 2 ? -0.8 : 0.8, 0, 0))
    } else if (mood2 === 'hot') {
      setAct('squint', 1.3)
      squash.v += 3.5
      emote('phew')
    } else if (mood2 === 'floaty') {
      jump((Math.random() - 0.5) * 2, 5.4, 0)
      setAct('whee', 1.6)
      later(0.3, () => lim.spin(0, 0, (Math.random() < 0.5 ? -1 : 1) * 1.2))
    } else if (mood2 === 'wet') {
      setAct('squint', 0.9)
      for (let k = 0; k < 6; k++) later(k * 0.08, () => lim.kick(k % 2 ? -1.4 : 1.4, 0, 0))
      tuft.flick(6, 0, 0)
    } else if (mood2 === 'spooky') {
      setAct('worried', 1.6)
      wander.x = Math.random() < 0.5 ? -1 : 1
      wander.y = 0.2
      wander.until = t + 0.7
      later(0.7, () => {
        wander.x = -wander.x
        wander.until = t + 0.8
      })
    } else if (mood2 === 'party') {
      startDance(2.4)
    } else if (mood2 === 'cozy') {
      setAct('sleepy', 1.6)
      squash.v += 1.5
    } else {
      setAct('happy', 1)
      squash.v += 1.5
    }
  }

  // ── Pointer: grab, fling, poke, feed, call ───────────────────────
  const pointer = bindJellyPointer({
    host,
    camera,
    bodies,
    reducedMotion,
    touchDrag: true,
    pokeStrength: 3.2,
    // A wide, soft grip and a stretch limit: Lim pulls like taffy and trails a
    // wild pointer instead of creasing where the grabbed patch ends.
    grabRadius: 1.2,
    maxStretch: (body) => (body === lim ? 1.2 : Infinity),
    onPoke(body, point, pointerType) {
      const side = THREE.MathUtils.clamp((point[0] - body.center[0]) / body.radius, -1, 1)
      if (pointerType === 'touch' && sound.on && !reducedMotion) navigator.vibrate?.(8)
      active(true)
      const toy = info.get(body)?.toy
      if (toy) {
        wakeToy(toy)
        toy.by = 'you'
        toy.from = body.center[0]
        follow(toy)
        body.kick(-side * 2.4, 4.5 - Math.abs(side), 0)
        body.spin(0, 0, side * 7)
        sound.squeak(stereo(point[0]))
        const q = asQuirk(toy)
        tapTraits(quirkStage, q)
        quirkOf(toy)?.tap?.(quirkStage, q)
        return
      }
      if (body !== lim) {
        body.kick(0, 3.5, 0)
        sound.squeak(stereo(point[0]))
        return
      }
      pokedUntil = t + 0.55
      const now = t
      pokes = pokes.filter((p) => now - p < 4)
      pokes.push(now)
      // Giggle: a couple of quick side-to-side shivers.
      for (let k = 0; k < 3; k++) later(0.06 + k * 0.09, () => lim.kick(k % 2 ? -1.1 : 1.1, k === 0 ? 1.6 : 0, 0))
      squash.v += 3
      tuft.flick(-side * 4, 2, 0)
      sound.squeak(stereo(point[0]))
      // The third poke in a row knocks off whatever Lim is wearing.
      if (pokes.length === 3) for (const toy of toys) unwear(toy)
      // Keep poking and Lim puffs up… and up… and pops.
      if (pokes.length === 5) {
        happyUntil = t + 2
        burst(48, 1)
        emote('hehehe!')
      } else if (pokes.length >= 10) {
        pop()
      } else if (pokes.length > 5) {
        inflate = (pokes.length - 5) * 0.1
        setAct('worried', 1.6)
        emote(pokes.length === 9 ? 'uh oh…' : pokes.length === 7 ? 'careful!' : POKE_WORDS[pokes.length % POKE_WORDS.length])
      } else {
        emote(POKE_WORDS[Math.floor(Math.random() * POKE_WORDS.length)])
      }
    },
    onGrab(body) {
      active(true)
      if (body === lim) {
        grabbed = true
        grabbedAt = t
        sound.squeak()
        return
      }
      const toy = info.get(body)?.toy
      if (toy) {
        held = toy
        toy.by = 'you'
        rally = 0
        wakeToy(toy)
        onTop(toy, true)
      }
    },
    onRelease(body) {
      if (body === lim) {
        grabbed = false
        lim.velocity(vbar)
        if (Math.hypot(vbar[0], vbar[1]) > 6) sound.whoosh()
        return
      }
      const toy = info.get(body)?.toy
      if (!toy || snatched) return
      held = null
      follow(toy)
      toy.from = toy.jelly.center[0]
      wakeToy(toy)
      const near = Math.hypot(toy.jelly.center[0] - mouthAt[0], toy.jelly.center[1] - mouthAt[1])
      if (toy.has('edible') && !popped && sleep === 'awake' && near < 0.62) return eat(toy)
      onTop(toy, false)
      // Let go of a hat over Lim's head (or glasses over its eyes) and it goes on.
      lim.attach(headTopRest, tmp)
      const overHead = Math.hypot(toy.jelly.center[0] - tmp[0], toy.jelly.center[1] - tmp[1]) < 0.75
      if (!popped && ((toy.has('hat') && overHead) || (toy.has('glasses') && near < 0.8))) wear(toy)
    },
  })

  // Tap the floor and Lim hops over to see what's there.
  const tapRay = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const groundHit = new THREE.Vector3()
  const onTap = (e: PointerEvent) => {
    if (reducedMotion || e.button > 0 || pointer.grabbing() || popped) return
    if (e.target instanceof Element && e.target.closest('a, button, input, textarea')) return
    ndc.set(((e.clientX - hostRect.left) / w) * 2 - 1, -((e.clientY - hostRect.top) / h) * 2 + 1)
    tapRay.setFromCamera(ndc, camera)
    if (!tapRay.ray.intersectPlane(ground, groundHit) || groundHit.z < -1.4 || groundHit.z > 2.6) return
    active()
    call = {
      x: THREE.MathUtils.clamp(groundHit.x, -halfW + 1.15, halfW - 1.15),
      z: THREE.MathUtils.clamp(groundHit.z, -0.5, 0.6),
      until: t + 6,
    }
    ripple(groundHit.x, groundHit.z, 1.5, 2.4)
    nextHomeHop = Math.min(nextHomeHop, t + 0.28)
  }
  host.addEventListener('pointerdown', onTap)

  // ── Frame ────────────────────────────────────────────────────────
  const brain = (dt: number) => {
    lim.velocity(vbar)
    const speed = Math.hypot(vbar[0], vbar[1], vbar[2])
    const resting = lim.contacts > 0 && Math.abs(vbar[1]) < 0.4
    const busy = grabbed || mood === 'thinking' || mood === 'talking' || Boolean(dance || flip || spin) || t < dizzyUntil
    if (call && t > call.until) call = null

    // Home: centre stage, a step toward the chat while you type (where there's room), or
    // wherever the floor was last tapped.
    const homeX = call ? call.x : reach >= 3.1 && (mood === 'typing' || mood === 'talking') ? 0.3 : 0
    const homeZ = call ? call.z : 0
    const off = homeX - lim.center[0]
    const offZ = homeZ - lim.center[2]
    if (resting && !grabbed && !dance && sleep !== 'asleep' && t > nextHomeHop && (Math.abs(off) > 0.28 || Math.abs(offZ) > 0.5)) {
      const dir = Math.sign(off) * Math.min(1, Math.abs(off))
      jump(dir * 2.3, 4.6, offZ * 1.6, 0.08)
      nextHomeHop = t + 0.75
    }

    // Puffed up and worried: a shiver, and a nervous blink.
    if (inflate > 0 && t > nextShiver) {
      shiverSide = -shiverSide
      lim.kick(shiverSide * 0.45, 0, 0)
      nextShiver = t + 0.06
      if (Math.random() < 0.06) blinkUntil = t + 0.12
    }

    // Poke combo wears off; a full tummy settles; a tint fades.
    if (pokes.length && t - pokes[pokes.length - 1] > 3) {
      pokes = []
      inflate = 0
    }
    full = Math.max(0, full - dt * 0.04)
    if (t > tintUntil) tintGoal = 0
    u.tintAmt.value = ease(u.tintAmt.value, tintGoal, tintGoal > 0 ? 9 : 0.5, dt)
    u.tintLevel.value = Math.min(3, u.tintLevel.value + dt * 2.3)
    cheeks.v += (-260 * cheeks.x - 16 * cheeks.v) * dt
    cheeks.x += cheeks.v * dt

    // Thinking: shift the weight to one side, hold, then the other, with a slow blink on the turn.
    if (mood === 'thinking' && !dance && !flip && t > nextWobble) {
      thinkSide = -thinkSide
      lim.attach(headTopRest, tmp)
      lim.impulse([tmp[0], tmp[1] - 0.2, tmp[2]], [thinkSide * 2.4, 0, 0], 1.3)
      lim.kick(thinkSide * 0.5, 0.9, 0)
      squash.v += 1.4
      tuft.flick(thinkSide * 3.2, 0.8, 0)
      if (thinkSide > 0) blinkUntil = t + 0.22
      nextWobble = t + 1.05
    }

    // Idle life: little unprompted beats so Lim never stands frozen.
    if (!busy && (mood === 'idle' || mood === 'happy') && sleep === 'awake' && !held && t > nextFidget) {
      const roll = Math.random()
      const pals = toys.filter((toy) => toy.backAt < 0 && toy.eatenAt < 0 && !toy.has('scary') && !toy.has('prickly'))
      const whim = Math.random()
      if ((site || mods.weather || mods.gravity) && whim < 0.35) moodBeat()
      else if (pals.length && whim < 0.7 && !errand && !keepy) {
        // Play with something: whatever this item allows, short of eating it or putting it away.
        const toy = pals[Math.floor(Math.random() * pals.length)]
        const options = actionsFor(toy.spec).filter(
          (a) => a !== 'remove' && a !== 'eat' && a !== 'nap' && !(a === 'wear' && toy.worn) && !(a === 'shoot' && !fixtures.length),
        )
        // With a hoop or a goal up, a ball is mostly for shooting.
        play(toy.ball && fixtures.length && Math.random() < 0.6 ? 'shoot' : options[Math.floor(Math.random() * options.length)], toy)
      } else if (roll < 0.2) jump(0, 3.4, 0)
      else if (roll < 0.42) {
        lim.attach(headTopRest, tmp)
        lim.impulse(tmp, [(Math.random() < 0.5 ? -1 : 1) * 2.2, 0, 0], 1.1)
      } else if (roll < 0.56) squash.v += 4
      else if (roll < 0.68) {
        // Glance up just before the tuft springs loose.
        wander.x = 0
        wander.y = 0.8
        wander.until = t + 0.65
        later(0.16, () => tuft.flick((Math.random() - 0.5) * 7, 3, 0))
      } else if (roll < 0.8 && toys.length) {
        // Notice a toy.
        const toy = toys[Math.floor(Math.random() * toys.length)]
        follow(toy)
        wander.x = THREE.MathUtils.clamp((toy.jelly.center[0] - lim.center[0]) / 1.4, -1, 1)
        wander.y = -0.55
        wander.until = t + 1.6
      } else if (roll < 0.9) {
        winkUntil = t + 0.32
        squash.v += 1.5
      } else {
        wander.x = (Math.random() - 0.5) * 1.6
        wander.y = (Math.random() - 0.3) * 1.2
        wander.until = t + 1.4
      }
      nextFidget = t + 2.5 + Math.random() * 3
    }

    // Ignored for a while: a yawn, then a nap.
    if (sleep === 'awake' && mood === 'idle' && !busy && !popped && !held && t - lastActive > (dark() || site?.mood === 'cozy' ? 24 : 50)) nod('sleepy')
    if (sleep !== 'awake' && (mood !== 'idle' || grabbed)) active(grabbed)
    if (sleep === 'asleep' && t > nextZ) {
      emote('z')
      sound.snore()
      nextZ = t + 2.4
    }

    if (t > nextBlink) {
      blinkUntil = t + 0.12
      nextBlink = t + (Math.random() < 0.2 ? 0.26 : 2.2 + Math.random() * 3.4)
    }

    // Shaken about → dizzy.
    // Every hard change of direction in hand counts toward getting dizzy.
    const dir = Math.abs(vbar[0]) > 2.2 ? Math.sign(vbar[0]) : 0
    if (grabbed && dir && dir === -shakeDir) shaken += 0.42
    if (dir) shakeDir = dir
    shaken = Math.max(0, shaken - dt * 0.35)
    // Material: gooey in a gentle hand (pulls out like taffy), firm when shaken
    // hard or mid-stunt, where a soft body would smear.
    const goo = grabbed ? Math.max(0, 1 - shaken / 0.45) : 0
    const firm = flip || spin ? 1 : 0
    // The grabbed patch can't turn with the body, so in hand Lim is held
    // facing you: no folding round the grip, and the face stays in view.
    if (!flip && !spin) lim.upright = grabbed ? 0.6 : UPRIGHT
    lim.beta = flip ? 0.04 : LIM_BETA + (0.44 - LIM_BETA) * goo
    lim.stiffness = LIM_STIFF + (0.07 - LIM_STIFF) * goo + (0.3 - LIM_STIFF) * firm
    if (shaken > 1.6 && !grabbed) dizzy()
    prevV[0] = vbar[0]
    prevV[1] = vbar[1]
    prevV[2] = vbar[2]
    if (t < dizzyUntil) {
      if (t > nextOrbit) {
        lim.attach(headTopRest, tmp)
        const a = t * 5
        const s = stars.spawn('#FFD25E', 0.5, 0.085)
        s.p.set(tmp[0] + Math.cos(a) * 0.62, tmp[1] + 0.12 + Math.sin(a * 2) * 0.04, tmp[2] + Math.sin(a) * 0.3 + 0.2)
        s.v.set(0, 0.2, 0)
        s.spin = 5
        nextOrbit = t + 0.085
      }
      if (resting) lim.impulse([lim.center[0], lim.center[1] + 0.8, lim.center[2]], [Math.sin(t * 3.1) * 14 * dt, 0, 0], 1.2)
    }

    // Dancing: a hop on every beat, leaning into alternate sides.
    if (dance) {
      const step = Math.floor((t - dance.t0) / 0.25)
      if (step !== dance.step) {
        dance.step = step
        sound.beat(step)
        if (step % 2 === 0) {
          const side = (step / 2) % 2 ? 1 : -1
          dance.lean = side * 0.2
          if (lim.contacts > 0) lim.kick(side * 0.7, 2.9, 0)
          squash.v += 2.6
          tuft.flick(-side * 4, 0, 0)
          toys.forEach((toy, i) => {
            if (toy.backAt >= 0 || toy.eatenAt >= 0 || toy.worn || (i + step / 2) % 2) return
            wakeToy(toy)
            toy.jelly.kick(0, 3.4, 0)
            toy.jelly.spin(0, 0, side * 1.6)
          })
        }
        if (step % 16 === 12) startSpin(1, 0.4)
        if (step % 8 === 0) burst(12, 0.8)
      }
      if (t > dance.until) dance = null
    }
    u.disco.value = ease(u.disco.value, dance ? 1 : 0, 6, dt)

    // Landing: squash proportional to the impact, dust, a ripple, a thump.
    const airborne = lim.contacts === 0
    // Squint in anticipation of a hard landing, then open the eyes on
    // the rebound. A gentle hop or a hand carrying Lim never triggers it.
    const fall = -vbar[1]
    const gap = lim.center[1] - 0.8 * lim.scale
    const flinch = !grabbed && airborne && !reducedMotion && fall > 3
      ? smooth((fall - 3) / 4) * smooth(1 - gap / (fall * 0.16))
      : 0
    brace = ease(brace, flinch, flinch > brace ? 38 : 12, dt)
    if (wasAirborne && lim.floorImpact > 2.5) {
      const impact = lim.floorImpact
      squash.v += Math.min(6.5, impact * 0.62)
      tuft.flick(0, -impact * 0.7, 0)
      if (impact > 4.5) {
        if (!grabbed) blinkUntil = Math.max(blinkUntil, t + Math.min(0.115, impact * 0.012))
        puff(lim.center[0], lim.center[2], Math.min(12, Math.round(impact)), Math.min(1.6, impact / 7))
        ripple(lim.center[0], lim.center[2], 2.6 + impact * 0.16)
        shock(lim.center[0], lim.center[2], impact * 0.42)
        shake += Math.min(0.06, impact * 0.0045)
        sound.thud(impact / 11, stereo(lim.center[0]))
      }
    }
    lift = ease(lift, airborne || flip ? 1 : 0, airborne || flip ? 14 : 40, dt)
    wasAirborne = airborne

    // Squash & stretch: sprung, and stretched along the fall while airborne.
    const droop = mood === 'sad' ? FACES.sad.droop : sleep === 'asleep' ? 0.07 : 0
    const hang = grabbed && airborne ? -0.17 : 0
    const stretch = hang || airborne && !grabbed && !flip ? hang - Math.min(0.2, Math.abs(vbar[1]) * 0.022 + speed * 0.006) : 0
    squash.v += (-150 * (squash.x - droop - stretch) - 10 * squash.v) * dt
    // In the air the squash is capped lower: a wide airborne pancake pinches at the sides.
    squash.x = THREE.MathUtils.clamp(squash.x + squash.v * dt, -0.34, airborne ? 0.24 : 0.4)
    // A cartwheel turns as one clean shape: no squash riding through it.
    if (flip && t > flip.t0) {
      squash.x *= Math.exp(-14 * dt)
      squash.v *= Math.exp(-14 * dt)
    }
    entryVel += (-120 * (entryScale - 1) - 7 * entryVel) * dt
    entryScale += entryVel * dt
    if (size.until && t > size.until) {
      size.target = 1
      size.until = 0
    }
    // Tucks in for a cartwheel, so the turn clears the floor.
    const sizeGoal = size.target * (1 + inflate + Math.min(3, full) * 0.045) * (flip && t > flip.t0 - 0.05 ? 0.84 : 1)
    size.v += (-90 * (size.x - sizeGoal) - 9 * size.v) * dt
    size.x += size.v * dt
    sound.setVoice(1 / Math.max(0.5, size.x) ** 1.4)
    const breathe = sleep === 'asleep' ? Math.sin(t * 1.8) * 0.045 : Math.sin(t * 2.1) * (mood === 'thinking' ? 0.03 : 0.024)
    lim.scale = entryScale * size.x * (1 + breathe) * (mood === 'sad' ? 0.975 : 1)
    info.get(lim)!.r = lim.scale
    lim.squash[0] = 1 + squash.x * 0.55
    lim.squash[2] = 1 + squash.x * 0.55
    lim.squash[1] = 1 - squash.x
    // A sprung squash ripples the base, and the ripples outlast the spring a little: the hem holds its cut a beat longer.
    u.give.value = Math.max(Math.min(1, Math.abs(squash.x - droop - stretch) * 10 + Math.abs(squash.v) * 0.6), u.give.value * Math.exp(-4 * dt))
  }

  const minisBrain = () => {
    if (!popped || !minis) return
    const age = t - popped.t0
    const gather = age > 2.6
    let far = 0
    for (const m of minis) {
      far = Math.max(far, Math.abs(m.jelly.center[0]))
      if (m.jelly.contacts === 0 || t < m.nextHop) continue
      if (gather && m === minis[0] && age < 3.5) continue
      const toCentre = -m.jelly.center[0]
      const vx = gather ? THREE.MathUtils.clamp(toCentre * 2.2, -3.2, 3.2) : (Math.random() - 0.5) * 5
      m.jelly.kick(vx, 3 + Math.random() * 1.8, gather ? -m.jelly.center[2] * 2 : (Math.random() - 0.5) * 1.5)
      m.nextHop = t + 0.34 + Math.random() * 0.3
      if (Math.random() < 0.25) sound.squeak()
    }
    if (gather && !popped.merging && (far < 0.75 || age > 6)) {
      popped.merging = true
      for (const m of minis) m.jelly.kick(-m.jelly.center[0] * 3, 5, 0)
      // They dive into the middle and the big body bursts out of the pile.
      later(0.14, () => {
        burst(30, 0.9)
        merge()
      })
    }
  }

  const ca: Vec3 = [0, 0, 0]
  const cb: Vec3 = [0, 0, 0]
  /** Where a body's shape is centred now, and how far it reaches along n (Lim: a low, wide ball). */
  const reachOf = (body: Jelly, i: { r: number; shape?: BodyShape }, nx: number, ny: number, nz: number) => {
    if (i.shape) return reachAlong(body, i.shape, nx, ny, nz)
    if (body !== lim) return i.r
    // Lim's ball, stretched to the skin as drawn: a press spreads it wide and low.
    const w = (skinBox.w * 1.16) / restBox.w
    return 1 / Math.hypot(nx / w, ny / ((skinBox.h * 1.16) / restBox.h), nz / w)
  }
  const centreOf = (body: Jelly, i: { shape?: BodyShape }, out: Vec3) => {
    if (i.shape) return shapeCentre(body, i.shape, out)
    if (body === lim) {
      // Lim is a gumdrop, widest at the base: its collision ball sits low and wide so toys are pushed
      // clear of the skirt, not just the middle. It fits the skin as drawn (`skinBox`), not the particles:
      // pressed on the floor the skin is lifted and spread, and toys sank into the part the ball missed.
      out[0] = skinBox.x
      out[1] = skinBox.lo + skinBox.h * (0.55 / restBox.h)
      out[2] = skinBox.z
      return out
    }
    out[0] = body.center[0]
    out[1] = body.center[1]
    out[2] = body.center[2]
    return out
  }
  /** Lowest particle of a body pushed down by a contact back onto its floor (a sleeping toy has no sim to do it). */
  const keepUp = (body: Jelly) => {
    const ground = body.floor ?? 0
    let low = ground
    for (let i = 1; i < body.x.length; i += 3) if (body.x[i] < low) low = body.x[i]
    if (low < ground) body.translate(0, ground - low, 0)
  }

  const collide = () => {
    for (let a = 0; a < bodies.length; a++) {
      for (let b = a + 1; b < bodies.length; b++) {
        const A = bodies[a]
        const B = bodies[b]
        const ia = info.get(A)!
        const ib = info.get(B)!
        if (ia.toy?.asleep && ib.toy?.asleep) continue
        centreOf(A, ia, ca)
        centreOf(B, ib, cb)
        const dx = cb[0] - ca[0]
        const dy = cb[1] - ca[1]
        // Depth counts for less against Lim, so a toy is pushed out to the side
        // of the silhouette instead of sitting in front of it.
        const dz = (cb[2] - ca[2]) * (A === lim ? 0.35 : 1)
        const dist = Math.hypot(dx, dy, dz)
        if (dist < 1e-4) continue
        const nx = dx / dist
        const ny = dy / dist
        const nz = dz / dist
        // Each shape measured along the line between them: a rocket meets you nose first or side on.
        const ra = reachOf(A, ia, nx, ny, nz)
        const rb = reachOf(B, ib, -nx, -ny, -nz)
        const min = ra + rb
        if (dist >= min) continue
        // Lim opens wide for a bean in hand; don't shove it away from the mouth.
        if ((A === lim && ib.toy === held) || (B === lim && ia.toy === held)) continue
        // Nor the ball mid keepy-uppy: the header does that job.
        if (keepy && A === lim && ib.toy === keepy.toy) continue
        if (ia.toy) wakeToy(ia.toy)
        if (ib.toy) wakeToy(ib.toy)
        const wa = ib.m / (ia.m + ib.m)
        const wb = ia.m / (ia.m + ib.m)
        const pen = min - dist
        A.translate(-nx * pen * wa, -ny * pen * wa, -nz * pen * wa)
        B.translate(nx * pen * wb, ny * pen * wb, nz * pen * wb)
        // Nothing gets pressed through the floor.
        if (ny > 0) keepUp(A)
        if (ny < 0) keepUp(B)
        // Where the two surfaces meet, now they are apart.
        const px = ca[0] + nx * (ra - pen * wa)
        const py = ca[1] + ny * (ra - pen * wa)
        const pz = ca[2] + nz * (ra - pen * wa)
        // Bounce apart, rub, and let the rub turn them about their real lever arms (Lim keeps itself upright, so it only shoves).
        const soft = ia.toy?.has('soft') || ib.toy?.has('soft')
        const elastic = ia.toy?.has('bouncy') || ib.toy?.has('bouncy')
        const j = bodyImpulse(A, B, nx, ny, nz, {
          wa, wb, ra, rb,
          restitution: soft ? 0.24 : elastic ? 0.64 : 0.5,
          friction: soft ? 0.6 : elastic ? 0.32 : 0.45,
          spinA: A !== lim, spinB: B !== lim,
        })
        if (j <= 0) continue
        if (A === lim && ib.toy && j > 2) quirkOf(ib.toy)?.hit?.(quirkStage, asQuirk(ib.toy), 'lim', j)
        if (ia.toy && ib.toy && j > 3) {
          quirkOf(ia.toy)?.hit?.(quirkStage, asQuirk(ia.toy), 'toy', j)
          quirkOf(ib.toy)?.hit?.(quirkStage, asQuirk(ib.toy), 'toy', j)
          if (j > 6 && t - lastClink > 0.25) {
            lastClink = t
            clink(quirkStage, [px, py, pz])
          }
        }
        // Something small hitting Lim leaves a dent that rings, not a shove.
        if (A === lim && ib.toy?.has('prickly') && j > 1 && t - lastOuch > 1.4 && !grabbed) ouch(ib.toy)
        if (A === lim && j > 2) {
          lim.impulse([px, py, pz], [-nx * j * 0.9, -ny * j * 0.9, -nz * j * 0.9], 0.9, true)
          if (j > 7 && t - lastBonk > 0.3 && !grabbed) {
            lastBonk = t
            setAct('hit', 0.38)
            sparkle(px, py, pz + 0.3, 5)
            sound.bonk(Math.min(1, j / 14), stereo(px))
          }
        }
      }
    }
  }

  /** Stage walls and ceiling. Returns the hardest wall hit this frame. */
  const walls = (body: Jelly) => {
    // Bodies meet the stage edges whole: the body is moved back inside and its
    // motion reflected, so nothing is ever sliced flat by an invisible plane.
    // A goal's back net and a hoop's backboard stand in for the wall on their side; Lim stops at the goal line.
    const goal = goalOf()
    const hoop = hoopOf()
    const L = body === lim ? (goal ? goal.front + 0.1 : -(reach - 0.06)) : goal ? goal.back : -(reach - 0.4)
    const R = body === lim ? reach - 0.06 : hoop ? hoop.back + 0.25 : reach - 0.4
    const { x } = body
    let minX = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let i = 0; i < x.length; i += 3) {
      if (x[i] < minX) minX = x[i]
      if (x[i] > maxX) maxX = x[i]
      if (x[i + 1] > maxY) maxY = x[i + 1]
      if (x[i + 2] < minZ) minZ = x[i + 2]
      if (x[i + 2] > maxZ) maxZ = x[i + 2]
    }
    // A body wider than the stage (big Lim on a phone) just centres.
    const dx = maxX - minX > R - L ? (L + R) / 2 - (minX + maxX) / 2 : minX < L ? L - minX : maxX > R ? R - maxX : 0
    // Lim's ceiling is lower: the tuft needs the headroom. A shot at the hoop may arc out of frame.
    const top = body === lim ? topY - 0.62 : hoop ? topY + 1.4 : topY
    const dy = maxY > top ? top - maxY : 0
    // Depth is a shallow lane, measured at the body's middle (a body is deeper than the lane).
    const cz = (minZ + maxZ) / 2
    const dz = cz < -0.6 ? -0.6 - cz : cz > 0.55 ? 0.55 - cz : 0
    if (!dx && !dy && !dz) return 0
    body.translate(dx, dy, dz)
    body.velocity(tmp2)
    let hit = 0
    if (dx && tmp2[0] * dx < 0) {
      hit = Math.abs(tmp2[0])
      body.kick(-1.5 * tmp2[0], 0, 0)
      // The near side takes the knock, so the body rings instead of just turning round.
      body.impulse([dx > 0 ? minX : maxX, body.center[1], body.center[2]], [Math.sign(dx) * hit * 0.5, 0, 0], body.radius * 1.2)
    }
    if (dy && tmp2[1] > 0) body.kick(0, -1.3 * tmp2[1], 0)
    if (dz && tmp2[2] * dz < 0) body.kick(0, 0, -1.45 * tmp2[2])
    return hit
  }

  /** A bean held close enough to the open mouth gets snatched out of your hand. */
  const snatch = () => {
    if (!held || !held.has('edible') || popped || sleep !== 'awake' || grabbed) return
    const d = Math.hypot(held.jelly.center[0] - mouthAt[0], held.jelly.center[1] - mouthAt[1])
    if (d > 0.8) {
      nearSince = d < 1.7 ? nearSince : t
      return
    }
    // Give the "aah" a beat to open before the bite.
    if (t - nearSince < 0.16) return
    const toy = held
    snatched = true
    pointer.release()
    snatched = false
    held = null
    squash.v -= 1.6
    eat(toy)
  }

  // ── Ball pit (the "ball pit" easter egg) ──────────────────────────
  // Thousands of gumballs poured over the stage. They are not toys (each toy is a soft body with its own
  // mesh, six at most): they are a `Swarm`'s balls, stepped in a worker (`limPit.ts`, fetched on the first
  // pour) and drawn as one instanced mesh and one for all their shadows. They bump into Lim, the
  // toys and the fixtures as ellipsoids and colliders, and shove them back a frame later.
  type Pit = ReturnType<typeof makePit>
  let pit: Pit | null = null
  /** Scratch: a body's velocity this instant, before `bodySpeed` weighs it against the gap. */
  const inst: Vec3 = [0, 0, 0]
  const makePit = () => {
    const layout = pitLayout(pitCap, PIT_BATCHES)
    const colours = PIT_COLOURS.map((hex) => new THREE.Color(hex))
    const first = pitPalette(PIT_COLOURS.length, 0, PIT_DOMINANT)
    // The worker points local +Z at the eye. Keep a small lip past the
    // equator for camera motion between replies. The curved shell still
    // writes real depth, with 16 silhouette segments and only 80 triangles.
    const shell = new THREE.SphereGeometry(1, 16, 3, 0, Math.PI * 2, 0, Math.PI / 2 + 0.04).rotateX(Math.PI / 2)
    const balls = new THREE.InstancedMesh(shell, pitMaterial(u), pitCap)
    balls.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    balls.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(pitCap * 3), 3)
    balls.instanceColor.setUsage(THREE.DynamicDrawUsage)
    balls.count = 0
    balls.frustumCulled = false
    const shadows = new THREE.InstancedMesh(flat, toyShadowMat, pitCap)
    shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    shadows.count = 0
    shadows.frustumCulled = false
    shadows.renderOrder = 1
    shadows.userData.strength = u.lit ? 0.22 : 0.3
    scene.add(balls, shadows)
    const empty: PitQueue = { pending: 0, rate: PIT_RATE, droppedAt: 0, drainAt: Infinity, shocks: [], count: 0, awake: 0, dropping: 0, filling: false, arrived: false, frame: undefined }
    return {
      ...empty,
      balls, shadows, colours, layout,
      /** Which colour each worker batch draws this pour (`pitPalette`), the pour's own colour first. */
      palette: first,
      sim: null as PitSim | null,
      /** Ball size for this pour: the more balls, the smaller, so the pit lies the same depth (`pitBallSize`). */
      size: 1,
      /** Balls the bed holds at `size`; past it a new ball takes the oldest one's place (`pitTopUp`). */
      keep: pitCap,
      /** When the last step was sent (wall time, s). */
      sentAt: performance.now() / 1000,
      /** The bodies the last step was sent, in order, for its pushes, and where each of them was then. */
      bodies: [] as Jelly[],
      at: new WeakMap<Jelly, [number, number, number]>(),
      /** The last step's cost in ms, in the worker, and the simulated seconds the pit has run since the pour
       * began against the wall seconds it was given: both read by the dev frame hook. A pit far behind the
       * wall clock is a machine that cannot afford its steps. */
      ms: 0,
      simS: 0,
      /** The balls' centre (world) and mean colour, for the studio rig: the key follows a pour, the fill takes its colour. */
      centre: new THREE.Vector3(0, 0, (PIT_BACK + PIT_FRONT) / 2),
      color: new THREE.Color(),
      /** This pour has popped the key already. */
      popped: false,
      /** Reduced motion: the pit is placed settled and then left alone, and drains on a wall-clock timer. */
      still: false,
      drainTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    }
  }
  /**
   * The pit's side walls: the whole visible stage, or in to a goal or a hoop standing on it. The balls lie
   * inside the ellipse these and `PIT_BACK` / `PIT_FRONT` frame, which is the floor a pour is sized to fill.
   */
  const pitWalls = () => {
    const goal = goalOf()
    const hoop = hoopOf()
    const half = Math.min(reach, PIT_REACH) + 0.6
    return { minX: goal ? goal.back : -half, maxX: hoop ? hoop.back + 0.25 : half }
  }
  const pitArea = () => {
    const { minX, maxX } = pitWalls()
    return (Math.PI * (maxX - minX) * (PIT_FRONT - PIT_BACK)) / 4
  }
  /**
   * Drop `n` gumballs from above the stage over the next two seconds or so. Under reduced motion there is no
   * pour to watch: the pit is worked out to its settled state in the worker and put on the stage in one frame,
   * where it lies still until it goes (`drainTimer`). The scene's clock is frozen there, so the drain is on
   * wall-clock time, as `stillSmile` is.
   */
  const pour = (n: number) => {
    if (gone || !Number.isFinite(n) || n < 1) return
    const p = (pit ??= makePit())
    if (!p.pending) p.droppedAt = performance.now() / 1000
    if (!p.pending) p.popped = false
    // A pit that is starting from nothing gets its own colour; one being topped up keeps the colour it has.
    if (!p.pending && !p.count && !p.dropping) {
      p.sentAt = p.droppedAt
      p.palette = pitPalette(PIT_COLOURS.length, Math.random() * PIT_COLOURS.length, PIT_DOMINANT)
    }
    // How big a ball of this pour is, and how many of them the bed has room for at that size: on a short
    // window the balls stay large enough to see and new arrivals replace older ones sooner.
    const bed = pitTopUp(p.count, p.pending, Math.max(0, Math.floor(n)), pitCap, pitArea(), PIT_FILL, unit, MIN_BALL_PX)
    p.size = bed.size
    p.keep = bed.keep
    // One bounded live bed with a streaming backlog. Reduced motion only
    // needs the final bed. Never pack the whole backlog into one message.
    p.pending = reducedMotion ? bed.pending : Math.min(Number.MAX_SAFE_INTEGER, p.pending + Math.floor(n))
    p.rate = Math.max(PIT_RATE, Math.min(p.pending, p.keep, 5000) / PIT_POUR_S)
    p.drainAt = t + PIT_S
    // Five thousand gumballs burying the character is the biggest thing that happens on this page, so the
    // reader who cannot see it is told it is coming and told when it is there -- whether it pours over two
    // seconds or, under reduced motion, is worked out whole in one worker message that shows nothing for a
    // couple of seconds while it runs.
    notice('Filling the ball pit.')
    if (reducedMotion) {
      p.still = true
      clearTimeout(p.drainTimer)
      p.drainTimer = setTimeout(() => {
        if (!gone && pit) emptyPit(pit, pit.sim)
        if (pit) for (const m of [pit.balls, pit.shadows]) m.count = 0
        stage.requestRender()
      }, PIT_S * 1000)
    }
    if (!p.sim) {
      import('./limPit')
        .then(({ startPit }) => {
          if (!gone && pit && !pit.sim) pit.sim = startPit(pitCap, PIT_BATCHES, reducedMotion ? () => stage.requestRender() : undefined)
        })
        .catch((err: unknown) => {
          // The one easter egg that fetches code: say so rather than swallowing it, and let the next pour
          // try the fetch again.
          if (pit) pit.pending = 0
          emote('oh no!')
          notice("Lim's ball pit did not load. Ask again and it will have another go.")
          reportClientEvent('lim_pit_chunk_failed', 'The ball pit chunk did not load', { error: String(err).slice(0, 200) })
        })
    }
    active(true)
    stage.requestRender()
  }
  /** Takes the worker's last answer (pushes, sounds, the balls' instances), then sends it the next step. */
  const stepPit = (dt: number) => {
    const p = pit
    if (!p?.sim) return
    const got = takePit(p, p.sim)
    if (got) {
      p.ms = got.ms
      p.simS += got.simS
      // The balls gathered their impulse over `simS` of their own simulation, and a body here has just moved
      // `dt` of the scene's clock. Handed the lot, a body that had moved a fiftieth of a second took half a
      // second of ball pushes, so a slow renderer threw Lim out of his own pit; he landed hard enough to
      // thump the pit awake, which threw him out again, and 5,000 balls never slept.
      const share = pushShare(got.simS, dt)
      p.bodies.forEach((body, k) => {
        const i = info.get(body)
        if (!i || !got.hit[k] || Math.hypot(got.push[k * 3], got.push[k * 3 + 1], got.push[k * 3 + 2]) < 1e-4) return
        if (i.toy) wakeToy(i.toy)
        body.kick((got.push[k * 3] * share) / i.m, (got.push[k * 3 + 1] * share) / i.m, (got.push[k * 3 + 2] * share) / i.m)
      })
      got.colliderHit.forEach((hit, k) => {
        if (colliders[k] && hit > colliders[k].hit) colliders[k].hit = hit
      })
      if (got.impact > 4 && t - lastClink > 0.12) {
        lastClink = t
        sound.squeak()
      }
      // The first balls of a pour to land pop the key once, over the pit: a steady pour only holds the light up.
      if (got.impact > 1.5 && !p.popped) {
        p.popped = true
        thump(p.centre.x, p.centre.z, 0.5)
      }
      if (got.fresh) showPit(p, got)
      // The answer that finished the pour, every time one does: a pit held off this notice for the life of
      // the pit object said it once and never again, so every later pour was filled in silence.
      if (p.arrived) {
        p.drainAt = t + PIT_S
        notice('The ball pit is here.')
      }
    }
    const now = performance.now() / 1000
    const n = p.still ? placePit(p, p.sim) : dropPit(p, p.sim, now)
    if (n === null) return
    // Lim, the minis and every toy in play are bodies: ellipsoids the balls push out of and push.
    p.bodies.length = 0
    const sent: PitBody[] = []
    // How fast each body goes over the gap the pit is about to cover, which is not the same as how fast it is
    // going this instant (`bodySpeed`).
    const gap = Math.max(0, now - p.sentAt)
    for (const body of bodies) {
      const i = info.get(body)!
      if (i.toy && (i.toy.worn || i.toy.eatenAt >= 0)) continue
      const b: PitBody = { c: [0, 0, 0], half: [reachOf(body, i, 1, 0, 0), reachOf(body, i, 0, 1, 0), reachOf(body, i, 0, 0, 1)], v: [0, 0, 0] }
      centreOf(body, i, b.c)
      body.velocity(inst)
      bodySpeed(b.c, p.at.get(body), inst, gap, b.v)
      p.at.set(body, [b.c[0], b.c[1], b.c[2]])
      p.bodies.push(body)
      sent.push(b)
    }
    const { minX, maxX } = pitWalls()
    p.sim.send({
      // Wall time since the last step, whole, so the pit keeps time however slow the frames come. It caps the
      // gap itself, by how much of one it may catch up in a message (`MAX_CATCH_UP`) and how long it may spend
      // doing so (`MAX_BUDGET_MS`), and it meters the pour against the simulation it covers at `drop.rate`:
      // neither the pour's rate nor the catching up is this page's to cap.
      dt: now - p.sentAt,
      interactive: !p.still && dt > 0 && dt < 1 / 40,
      // Deep enough that balls spill in front of Lim and well behind him, with walls past the stage's sides that
      // lean in, so the heap's edges slope away instead of standing as a wall.
      world: { gravity: ITEM_G * air().gravity, floor: 0, minX, maxX, minZ: PIT_BACK, maxZ: PIT_FRONT, top: topY + 1, lean: 0.4 },
      colliders,
      bodies: sent,
      // Leave space at the front for the loose edge to spread below Lim’s face.
      drop: { n, rate: p.rate, minX: minX + 0.9, maxX: maxX - 0.9, y: topY + 0.2, minZ: PIT_BACK + 0.2, maxZ: PIT_FRONT - 0.75, size: p.size, keep: p.keep },
      shocks: p.shocks.splice(0),
      shrink: p.still || p.filling || p.pending || t <= p.drainAt ? 1 : Math.max(0, 1 - (t - p.drainAt) / PIT_DRAIN_S),
      frame: p.frame,
      eye: [camera.position.x, camera.position.y, camera.position.z],
      ...(p.still ? { settle: PIT_SETTLE_S } : {}),
    })
    p.frame = undefined
    p.sentAt = now
  }
  const uploadPrefix = (buffer: THREE.InstancedBufferAttribute, count: number) => {
    // A frame can be replaced before a draw, so discard the older range.
    buffer.clearUpdateRanges()
    if (count === 0) return
    buffer.addUpdateRange(0, count * buffer.itemSize)
    buffer.needsUpdate = true
  }
  /** Copies the worker's instances into the meshes: only the balls it says are worth drawing. */
  const showPit = (p: Pit, got: PitFrame) => {
    // Pack the worker's palette runs into a single draw. Fold crowd shade
    // into linear colour while copying, with no per-ball Three objects.
    const { balls, layout: at } = p
    const matrices = balls.instanceMatrix.array as Float32Array
    const colours = balls.instanceColor!.array as Float32Array
    balls.count = packPit(at, got, p.palette, p.colours, matrices, colours)
    uploadPrefix(balls.instanceMatrix, balls.count)
    uploadPrefix(balls.instanceColor!, balls.count)
    const shadows = got.counts[PIT_BATCHES] ?? 0
    ;(p.shadows.instanceMatrix.array as Float32Array).set(got.frame.subarray(at.shadows, at.shadows + shadows * 16))
    p.shadows.count = shadows
    uploadPrefix(p.shadows.instanceMatrix, shadows)
    // Where the balls are, which the worker worked out as it wrote them, and the colour the pit shows most
    // of, from the per-batch counts the worker already returned: a ball colour, not the mean of all six.
    p.centre.set(got.cx, 0, got.cz)
    p.color.set(PIT_COLOURS[pitColourOf(p.palette, got.counts)])
  }

  const stepToys = (dt: number) => {
    const hoop = hoopOf()
    for (const toy of toys) {
      if (toy.backAt >= 0) {
        if (t > toy.backAt && !popped) returnToy(toy)
        continue
      }
      if (toy.eatenAt >= 0) toy.jelly.scale = Math.max(0.05, 1 - (t - toy.eatenAt) / 0.24)
      if (toy.worn && toy.jelly.anchor) {
        // Worn things are sprung to their spot on Lim, so they wobble along.
        wearTarget(toy, toy.jelly.anchor.target)
        for (let k = 0; k < 4; k++) toy.jelly.uprightTarget[k] = lim.rotation[k]
      }
      if (toy.has('glowing') && t > toy.nextFx && !reducedMotion) {
        toy.nextFx = t + 1.1 + Math.random() * 1.4
        sparkle(toy.jelly.center[0], toy.jelly.center[1] + toy.r * 0.6, toy.jelly.center[2] + 0.2, 2, 0.35)
      }
      // Floaty things hover at head height instead of escaping to the ceiling.
      if (toy.has('floaty') && !toy.worn && toy.eatenAt < 0 && toy !== held) {
        toy.jelly.gravity[1] = THREE.MathUtils.clamp((1.35 + toy.r - toy.jelly.center[1]) * 7, -4, 4) + Math.sin(t * 1.3 + toy.r * 40) * 0.5
        toy.asleep = false
      }
      if (toy.asleep) continue
      // The stage is a shallow lane and the rim sits in the middle of it: a ball coming down near the hoop drifts into line.
      if (hoop && toy.ball && toy !== held && toy.jelly.contacts === 0) {
        const c = toy.jelly.center
        if (c[1] > hoop.target[1] - 0.2 && Math.abs(c[0] - hoop.target[0]) < 1.6) toy.jelly.kick(0, 0, (hoop.target[2] - c[2]) * 5 * dt)
      }
      toy.jelly.step(dt)
      toy.jelly.velocity(tmp)
      if (toy === tracking.toy) {
        tracking.vx = tmp[0]
        tracking.vy = tmp[1]
      }
      const calm = toy.jelly.contacts > 0 && Math.hypot(tmp[0], tmp[1], tmp[2]) < 0.06 && toy !== held && toy.eatenAt < 0 && !toy.worn
      toy.still = calm ? toy.still + dt : 0
      if (toy.still > 0.7) toy.asleep = true
    }
  }

  /** Watch every loose thing for a score, and every fixture for a knock. */
  const referee = () => {
    for (const toy of toys) {
      const c = toy.jelly.center
      // Only a shot counts: something that was thrown, kicked or dropped in, not a toy that fell there when it arrived.
      if (toy.by && !toy.asleep && toy.backAt < 0 && toy.eatenAt < 0 && !toy.worn && toy !== held && !toy.has('floaty') && t - toy.scoredAt > 0.8) {
        for (const f of fixtures) if (f.scored(toy.prev, c)) scoreWith(f, toy)
      }
      // Nothing is left lying in the goal: it rolls back out.
      if (toy !== held && toy.backAt < 0 && !toy.worn && t - toy.scoredAt > 1.6) {
        for (const f of fixtures) {
          if (f.kind !== 'goal' || c[0] > f.front - 0.05 || c[1] > 1.4) continue
          toy.jelly.velocity(tmp)
          if (Math.hypot(tmp[0], tmp[1], tmp[2]) > 0.8) continue
          toy.scoredAt = t
          wakeToy(toy)
          toy.jelly.kick(f.out * (3 + Math.random()), 2.4, 0)
        }
      }
      toy.prev[0] = c[0]
      toy.prev[1] = c[1]
      toy.prev[2] = c[2]
    }
    for (const f of fixtures) {
      let hit = 0
      for (const col of f.colliders) {
        if (col.hit > hit) hit = col.hit
        col.hit = 0
      }
      if (hit < 2.5) continue
      f.bump(hit)
      if (t - lastClank > 0.12) {
        lastClank = t
        sound.bonk(Math.min(1, hit / 12))
      }
    }
  }

  const faceName = (): FaceName => {
    if (grabbed) {
      // Carried: surprise, then a worried look at the drop, then up at whoever has hold.
      const k = (t - grabbedAt) % 3.6
      return k < 1.1 ? 'grabbed' : k < 2.4 ? 'worried' : 'ooh'
    }
    if (act && t < act.until) return act.face
    if (held && held.has('edible') && sleep === 'awake') {
      const d = Math.hypot(held.jelly.center[0] - mouthAt[0], held.jelly.center[1] - mouthAt[1])
      if (d < 1.7) return 'aah'
    }
    if (t < pokedUntil) return 'poked'
    if (t < happyUntil) return 'happy'
    if (sleep === 'asleep') return 'asleep'
    if (lim.contacts === 0 && Math.hypot(vbar[0], vbar[1]) > 6) return 'whee'
    if (mood === 'idle' && dark() && t - lastActive > 9) return 'sleepy'
    return mood
  }

  const updateFace = (dt: number) => {
    const target = FACES[faceName()]
    for (const k of FACE_KEYS) f[k] = ease(f[k], target[k], FACE_RATE[k], dt)
    for (let i = 0; i < 2; i++) {
      f.browL[i] = ease(f.browL[i], target.browL[i], 10, dt)
      f.browR[i] = ease(f.browR[i], target.browR[i], 10, dt)
    }
    talkOpen = ease(talkOpen, 0, 16, dt)
    talkO = ease(talkO, 0, 12, dt)
    const blinking = !reducedMotion && t < blinkUntil
    f.blink = ease(f.blink, blinking ? 1 : 0, blinking ? 70 : 20, dt)

    const talking = mood === 'talking'
    // Chewing: the closed mouth works side to side.
    u.mouthW.value = f.w * (t < chewUntil ? 1 + Math.sin(t * 24) * 0.16 : 1)
    u.mouthCurve.value = f.curve + (t < dizzyUntil ? Math.sin(t * 9) * 1.4 : 0)
    u.mouthOpen.value = f.open + (talking ? talkOpen : 0)
    u.mouthO.value = Math.min(1, f.o + (talking ? talkO : 0))
    u.mouthX.value = ease(
      u.mouthX.value,
      t < chewUntil ? chewSide * 0.15 : mood === 'thinking' && !act ? thinkSide * 0.065 : 0,
      18,
      dt,
    )
    u.blush.value = f.blush
    u.brow.value = f.brow
    u.browL.value.set(f.browL[0], f.browL[1])
    u.browR.value.set(f.browR[0], f.browR[1])
    u.sad.value = f.sad

    // Gaze: whatever is most interesting right now. A bean in hand beats the
    // pointer; thinking looks up and away; sadness looks at the floor.
    onSkin(eyeRests[0], tmp)
    onSkin(eyeRests[1], tmp2)
    eyeMid[0] = (tmp[0] + tmp2[0]) / 2
    eyeMid[1] = (tmp[1] + tmp2[1]) / 2
    eyeMid[2] = (tmp[2] + tmp2[2]) / 2
    const eyeGap = Math.hypot(tmp[0] - tmp2[0], tmp[1] - tmp2[1], tmp[2] - tmp2[2])
    const toward = (x: number, y: number, reach: number): [number, number] => {
      const dx = (x - eyeMid[0]) / reach
      const dy = (y - eyeMid[1]) / reach
      const l = Math.max(1, Math.hypot(dx, dy))
      return [dx / l, dy / l]
    }
    let gx = 0
    let gy = 0
    let interest = 0
    const watched = tracking.toy
    if (watched && (t >= tracking.until || watched.asleep || watched.worn || watched.eatenAt >= 0 || !toys.includes(watched))) tracking.toy = null
    if (sleep === 'asleep' || t < dizzyUntil) {
      gy = -0.2
    } else if (grabbed && (t - grabbedAt) % 3.6 > 1.1 && (t - grabbedAt) % 3.6 < 2.4) {
      // A long way down.
      gx = Math.sin(t * 2.3) * 0.25
      gy = -0.5
    } else if (t < chewUntil) {
      gx = chewSide * 0.7
      gy = -0.35
    } else if (held) {
      interest = 1
      ;[gx, gy] = toward(held.jelly.center[0], held.jelly.center[1], 1.1)
    } else if (mood === 'thinking') {
      // A 2.4 s loop: stare up-left, then a quick dart up-right and back.
      const k = (t % 2.4) / 2.4
      gx = k < 0.62 ? -0.6 + Math.sin(t * 0.9) * 0.08 : 0.55
      gy = k < 0.62 ? 0.62 : 0.5
    } else if (mood === 'sad') {
      gy = -0.75
    } else if (call && t < call.until - 4.6) {
      ;[gx, gy] = toward(call.x, 0, 1.4)
    } else if (mood === 'talking' && t - look.at > 0.6) {
      gx = Math.sin(t * 1.3) * 0.08
    } else if (tracking.toy && !grabbed && (mood === 'idle' || mood === 'happy')) {
      // Lead by one eye response time, with a short leash for fast throws.
      const c = tracking.toy.jelly.center
      const lead = Math.min(0.075, 0.55 / Math.max(1, Math.hypot(tracking.vx, tracking.vy)))
      ;[gx, gy] = toward(c[0] + tracking.vx * lead, c[1] + tracking.vy * lead, 1.15)
      interest = Math.max(0, 1 - Math.hypot(c[0] - eyeMid[0], c[1] - eyeMid[1]) / 3)
    } else if (t - look.at < (mood === 'typing' ? 6 : 2.5)) {
      const [ex, ey] = toHost(eyeMid)
      const dx = (look.clientX - hostRect.left - ex) / (unit * 3)
      const dy = -(look.clientY - hostRect.top - ey) / (unit * 3)
      const l = Math.max(1, Math.hypot(dx, dy))
      gx = dx / l
      gy = dy / l
    } else if (t < wander.until) {
      gx = wander.x
      gy = wander.y
    }
    // Eyes never hold perfectly still: tiny darts between fixations.
    if (t > nextSaccade) {
      jitter.x = (Math.random() - 0.5) * 0.09
      jitter.y = (Math.random() - 0.5) * 0.06
      nextSaccade = t + 0.5 + Math.random() * 1.6
    }
    tracking.interest = ease(tracking.interest, interest, 10, dt)
    look.x = ease(look.x, gx + jitter.x, 16, dt)
    look.y = ease(look.y, gy + jitter.y, 16, dt)

    // Head turn + lean follow the gaze (the eyes lead, the body follows);
    // typing leans right in. Flips and spins ride on top.
    const leanAmt = mood === 'typing' || held ? 1 : 0.4
    lean.yaw = ease(lean.yaw, THREE.MathUtils.clamp(look.x, -1, 1) * 0.28 * leanAmt, 5, dt)
    lean.pitch = ease(lean.pitch, -THREE.MathUtils.clamp(look.y, -1, 1) * 0.1 * leanAmt, 5, dt)
    const sway =
      sleep === 'asleep' ? Math.sin(t * 0.58) * 0.05
      : t < dizzyUntil ? Math.sin(t * 3.1) * 0.16
      : mood === 'thinking' ? thinkSide * 0.1
      : 0
    lean.roll = ease(lean.roll, -lean.yaw * 0.3 + (dance?.lean ?? 0) + sway + (t < chewUntil ? -chewSide * 0.07 : 0) + (t < hugUntil ? hugSide * 0.2 : 0), dance ? 14 : 5, dt)
    // Flips and pirouettes are rigid turns of the whole body (so nothing
    // twists or creases), with the upright target turning in step. The flip
    // is an aerial cartwheel: Lim's face stays toward you all the way round.
    let flipAngle = 0
    if (flip) {
      const k = (t - flip.t0) / flip.dur
      flipAngle = -Math.PI * 2 * smooth(k)
      if (k >= 0) lim.rotate(0, 0, 1, flipAngle - flip.at)
      flip.at = k >= 0 ? flipAngle : 0
      lim.upright = k >= 0 ? 0.3 : UPRIGHT
      if (k >= 1) {
        flip = null
        lim.upright = UPRIGHT
      }
    }
    let spinAngle = 0
    if (spin) {
      const k = (t - spin.t0) / spin.dur
      spinAngle = Math.PI * 2 * spin.turns * smooth(k)
      lim.rotate(0, 1, 0, spinAngle - spin.at)
      spin.at = spinAngle
      lim.upright = 0.3
      if (k >= 1) {
        spin = null
        lim.upright = UPRIGHT
      }
    }
    euler.set(lean.pitch, lean.yaw + spinAngle, lean.roll + flipAngle)
    quat.setFromEuler(euler)
    lim.uprightTarget[0] = quat.x
    lim.uprightTarget[1] = quat.y
    lim.uprightTarget[2] = quat.z
    lim.uprightTarget[3] = quat.w

    // Eyes ride the goal shape; their scale follows the local stretch.
    const sxEye = eyeGap / restEyeGap
    lim.attach(headTopRest, tmp)
    lim.attach(baseRest, tmp2)
    const syEye = Math.hypot(tmp[0] - tmp2[0], tmp[1] - tmp2[1], tmp[2] - tmp2[2]) / restHeight
    onSkin(mouthRest, mouthAt)
    quat.set(...lim.rotation)
    // Eyes counter-turn most of the way back toward the camera as the head
    // yaws or pitches (as eyes do), so the iris never slides off round the
    // side and leaves a blank white; they still roll with the body.
    proj.set(0, 0, 1).applyQuaternion(quat)
    eyeQuat.setFromUnitVectors(proj, CAM_DIR)
    eyeQuat.slerp(NO_TURN, 0.3).multiply(quat)
    const open = (1 - f.blink) * (1 - brace * 0.74)
    eyeInv.copy(eyeQuat).invert()
    eyes.forEach((eye, i) => {
      onSkin(eyeRests[i], tmp)
      // An eye turning away from the camera tucks into the body instead of
      // hanging off the silhouette.
      proj.set(...eyeNormals[i]).applyQuaternion(quat)
      const facing = smooth((proj.y * Math.sin(PITCH) + proj.z * Math.cos(PITCH) - 0.45) / 0.3)
      // A squash spreads the eyes onto the slope of the face, and a turn tips the skin on one side up over
      // the rim; the eye rises along its axis by as much as the skin stands higher over it than at rest.
      let rise = 0
      eyeRings[i].forEach((p, k) => {
        rise = Math.max(rise, overEye(onSkin(p, tmp2), tmp, sxEye, syEye) - eyeOverRest[i][k])
      })
      proj.set(0, 0, rise * facing).applyQuaternion(eyeQuat)
      eye.position.set(tmp[0] + proj.x, tmp[1] + proj.y, tmp[2] + proj.z)
      eye.quaternion.copy(eyeQuat)
      eye.scale.set(EYE_R * sxEye * facing, EYE_R * syEye * facing, EYE_R * 0.72 * facing)
      const e = eyeMats[i].u
      const wink = i === 1 && t < winkUntil ? 0 : 1
      e.look.value.set(look.x * 0.3 + (i === 0 ? 1 : -1) * tracking.interest * 0.045, look.y * 0.27 + (mood === 'sad' ? -0.04 : 0))
      e.pupil.value = f.pupil * (1 + tracking.interest * 0.075)
      e.lidTop.value = f.lidTop * open * wink
      e.lidBot.value = f.lidBot * open * wink
      e.seam.value = f.seam
      e.smile.value = wink ? f.smile : 1
      e.tilt.value = f.tilt
      e.heart.value = f.heart
      e.dizzy.value = f.dizzy
      // A shut eye is a lid and a lash line: the ink ring tucks away behind it.
      rims[i].scale.setScalar(1.13 - 0.2 * (1 - smooth(e.lidTop.value * 4)))
    })
    // The tuft shows the mood: wilts when sad or asleep, stands up when startled.
    const name = faceName()
    const bend =
      sleep === 'asleep' || mood === 'sad' ? 0.62
      : grabbed || name === 'shock' || name === 'whee' || name === 'worried' || name === 'ooh' ? -0.42
      : mood === 'typing' ? -0.3
      : 0
    // Thinking: it curls over and straightens again, like twirling a pencil.
    tuft.bend = ease(tuft.bend, mood === 'thinking' && !grabbed ? -0.35 + 0.25 * Math.sin(t * 2.6 + 1) : bend, 7, dt)

    const blown = sleep === 'asleep' && !popped ? 0.1 + 0.17 * (0.5 - 0.5 * Math.cos(t * 1.8 - 0.6)) : 0
    bubbleSize = ease(bubbleSize, blown, blown ? 5 : 30, dt)
    bubble.visible = bubbleSize > 0.01
    if (bubble.visible) {
      onSkin(noseRest, tmp)
      bubble.position.set(tmp[0] + bubbleSize * 0.75, tmp[1] + bubbleSize * 0.1, tmp[2] + bubbleSize * 0.8)
      bubble.scale.setScalar(bubbleSize)
    }
    halo.position.set(lim.center[0], lim.center[1], lim.center[2] - 0.8)
    halo.quaternion.copy(camera.quaternion)
  }

  const updateMinis = () => {
    if (!popped || !minis || !minisGeo) return
    const { position, normal, previous: before } = minisGeo.attributes as Record<string, THREE.BufferAttribute>
    before.array.set(position.array)
    for (const [i, m] of minis.entries()) {
      const up = skinJelly(m.geo, m.jelly, 0.05, 0)
      syncJellyGeometry(m.geo)
      position.array.set(m.geo.attributes.position.array, i * m.geo.attributes.position.array.length)
      normal.array.set(m.geo.attributes.normal.array, i * m.geo.attributes.normal.array.length)
      updateShadow(m.shadow, m.jelly, 3.1 * m.scale, 0.36)
      quat.set(...m.jelly.rotation)
      m.eyes.forEach((eye, k) => {
        m.jelly.attach(m.rests[k], tmp)
        eye.position.set(tmp[0], tmp[1] + up, tmp[2])
        eye.quaternion.copy(quat)
        const r = EYE_R * m.scale * m.eyeK
        eye.scale.set(r, r * m.lid, r * 0.72)
      })
    }
    position.needsUpdate = normal.needsUpdate = before.needsUpdate = true
  }

  /**
   * One picture of the stage; under the lit look, the floor's light from this frame's bodies goes first.
   * On a settled frame (`settled`) only Lim's breath (or a blink) moves, under 1 px a frame, so the light that changes
   * slowly across the screen (the floor map, the occlusion, the reflection) is worked out every
   * `CALM_REFRESH`th frame and reused in between.
   */
  const paint = () =>
    paintStage(() => {
      const reuse = calmFrames % CALM_REFRESH !== 0
      if (!reuse) u.proxies?.floor.bake(renderer)
      if (post) post.render(reuse)
      else renderer.render(scene, camera)
    })

  /** Lim (or the minis) and every toy in play, as the lit look's analytic light sees them: the box each one's points fill. */
  const lo: Vec3 = [0, 0, 0]
  const hi: Vec3 = [0, 0, 0]
  const limTone = new THREE.Color()
  const toyTone = new THREE.Color()
  const fillProxies = () => {
    u.proxies?.refill((put) => {
      const body = (x: ArrayLike<number>, color: THREE.Color, through: number, lamp = 0) => {
        lo[0] = lo[1] = lo[2] = Infinity
        hi[0] = hi[1] = hi[2] = -Infinity
        for (let i = 0; i < x.length; i += 3) {
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k], x[i + k])
            hi[k] = Math.max(hi[k], x[i + k])
          }
        }
        return put(lo, hi, color, through, lamp)
      }
      // The jelly lets about half the key through, in its own colour.
      limTone.set(PAL.top).lerp(u.tint.value, u.tintAmt.value as number)
      if (popped && minis) for (const m of minis) body(m.geo.attributes.position.array, limTone, 0.5)
      else body(limGeo.attributes.position.array, limTone, 0.5)
      // A glowing toy is a lamp at night, lighting the floor, the toys and Lim around it.
      const night = u.night.value as number
      for (const toy of toys) {
        if (!toy.look.group.visible || toy.worn || toy.eatenAt >= 0) continue
        if (!body(toy.jelly.x, toyTone.set(toy.hex), 0, toy.has('glowing') ? night : 0)) break
      }
    })
  }

  /** What the studio rig answers (`rig.ts`): Lim's mood and face, the place's light, the toys, a reveal. */
  const rigIn: RigInput = {
    cue: 'calm', night: 0, place: 0, placeKey: new THREE.Color(), placeSky: new THREE.Color(), toys: null, pop: 0,
    focus: null, pit: 0, pitColor: new THREE.Color(), flash: 0,
  }
  const toyMean = new THREE.Color()
  const focus = new THREE.Vector3()
  /** Where the action is, for the key to follow (`RigInput.focus`): a toy in hand or in flight, a landing, a pour. */
  const actionAt = (): THREE.Vector3 | null => {
    let fastest = 1.5
    let at: Toy | null = held
    if (!at) {
      for (const toy of toys) {
        if (toy.asleep || toy.worn || toy.eatenAt >= 0 || toy.backAt >= 0 || !toy.look.group.visible) continue
        toy.jelly.velocity(tmp)
        const speed = Math.hypot(tmp[0], tmp[1], tmp[2])
        if (speed > fastest) {
          fastest = speed
          at = toy
        }
      }
    }
    if (at) return focus.set(at.jelly.center[0], at.jelly.center[1], at.jelly.center[2])
    if (t - landed.at < 0.6) return focus.set(landed.x, 0, landed.z)
    if (pit && pit.pending) return focus.copy(pit.centre)
    return null
  }
  let lightTag = ''
  const dialLights = (rig: Lighting, wall: number) => {
    rigIn.cue = cueOf({ mood, face: faceName(), conjuring: conjuring > 0, sleeping: sleep !== 'awake' })
    rigIn.night = u.night.value as number
    rigIn.place = pu.amount.value as number
    // The place's sun where it has one, else its low sky; its high sky for the fill and the room.
    rigIn.placeKey.copy(pu.skyBottom.value).lerp(pu.orbColor.value, pu.sun.value as number)
    rigIn.placeSky.copy(pu.skyTop.value)
    let n = 0
    toyMean.setRGB(0, 0, 0)
    for (const toy of toys) {
      if (!toy.look.group.visible || toy.worn || toy.eatenAt >= 0) continue
      toyMean.add(toyTone.set(toy.hex))
      n++
    }
    rigIn.toys = n ? toyMean.multiplyScalar(1 / n) : null
    rigIn.pop = reducedMotion ? 0 : swell(t - revealAt)
    rigIn.focus = actionAt()
    rigIn.pit = pit ? Math.min(1, pit.count / PIT_FULL_SIZE) : 0
    if (pit) rigIn.pitColor.copy(pit.color)
    rigIn.flash = flashStep(flash, wall)
    lightMoving = rig.update(rigIn, wall, t, reducedMotion)
    // The rig's state for tests and the curious: `data-light` on the canvas, touched only on a change.
    const tag = `${rigIn.cue}${rigIn.night > 0.5 ? ' night' : ''}${rigIn.place > 0.5 ? ' place' : ''}${rigIn.toys ? ' toys' : ''}${rigIn.pit > 0.05 ? ' pit' : ''}${rigIn.focus ? ' follow' : ''}${rigIn.flash > 0.05 ? ' flash' : ''}${rigIn.pop > 0 ? ' reveal' : ''}${lightMoving ? ' moving' : ''}`
    if (tag !== lightTag) canvas.dataset.light = lightTag = tag
  }

  const updateShadow = (s: Shadow, body: Jelly, size: number, base: number) => {
    let minY = Infinity
    for (let i = 1; i < body.x.length; i += 3) minY = Math.min(minY, body.x[i])
    const lift = Math.max(0, minY)
    // The key light sits up and to the left, so the shadow slides right as the body rises.
    s.mesh.position.x = body.center[0] + lift * 0.16
    s.mesh.position.z = body.center[2]
    const k = 1 + lift * 0.35
    s.mesh.scale.set(size * k, size * 0.62 * k, 1)
    s.mesh.userData.strength = base / (1 + lift * 1.6)
  }

  const updateCamera = (dt: number) => {
    if (reducedMotion) return
    // A little parallax toward the pointer, and a shake on heavy landings.
    const fresh = t - look.at < 3
    const px = fresh ? THREE.MathUtils.clamp(((look.clientX - hostRect.left) / w) * 2 - 1, -1.6, 1.6) : 0
    const py = fresh ? THREE.MathUtils.clamp(((look.clientY - hostRect.top) / h) * 2 - 1, -1.2, 1.2) : 0
    par.x = ease(par.x, px, 2.2, dt)
    par.y = ease(par.y, py, 2.2, dt)
    shake *= Math.exp(-9 * dt)
    camera.position.set(
      camBase.x + par.x * 0.22 + Math.sin(t * 67) * shake,
      camBase.y - par.y * 0.1 + Math.cos(t * 53) * shake,
      camBase.z,
    )
    camera.lookAt(shiftX + par.x * 0.05, camTargetY, 0)
  }

  // The gumdrop's flat base belongs to the floor: off the ground it rounds out
  // (and flattens again on contact), so an airborne Lim is a droplet, not a
  // dome with its bottom sliced off.
  const limRestAttr = limGeo.attributes.rest.array as Float32Array
  let lift = 0
  const down = new THREE.Vector3()
  const roundBase = () => {
    if (lift < 0.01) return
    const out = limGeo.attributes.position.array as Float32Array
    down.set(0, -1, 0).applyQuaternion(quat.set(...lim.rotation))
    const amt = lift * 0.42 * lim.scale
    for (let i = 0; i < out.length; i += 3) {
      const y = limRestAttr[i + 1]
      if (y > -0.35) continue
      const r2 = (limRestAttr[i] * limRestAttr[i] + limRestAttr[i + 2] * limRestAttr[i + 2]) / 1.3
      const k = amt * Math.min(1, (-0.35 - y) / 0.4) * Math.max(0, 1 - r2)
      out[i] += down.x * k
      out[i + 1] = Math.max(0, out[i + 1] + down.y * k)
      out[i + 2] += down.z * k
    }
  }

  // Chewing: the cheek on the chewing side bulges out, alternating with each chew.
  const puffCheek = () => {
    const amt = Math.max(0, cheeks.x) * 0.5
    if (amt < 0.004) return
    const out = limGeo.attributes.position.array as Float32Array
    down.set(chewSide, 0, 0).applyQuaternion(quat.set(...lim.rotation))
    for (let i = 0; i < out.length; i += 3) {
      const x = limRestAttr[i] * chewSide
      const y = limRestAttr[i + 1]
      const z = limRestAttr[i + 2]
      if (x < 0.3 || z < -0.5) continue
      // A soft bump on the side of the face, out at the silhouette.
      const d2 = ((x - 0.95) / 0.8) ** 2 + ((y + 0.12) / 0.62) ** 2
      if (d2 >= 1) continue
      const k = amt * (1 - d2) ** 2
      out[i] += down.x * k
      out[i + 1] += down.y * k
      out[i + 2] += down.z * k
    }
  }

  /**
   * Builds every shader the stage needs now, before it is shown: everything on stage and everything
   * hidden (shown for a moment, behind the cover). The shared toy materials' probes wait for
   * `warmProbes`, after the entrance, so the first frame is not held for toys nobody has asked for yet.
   */
  const warm = async (report: (k: number) => void) => {
    const shown: THREE.Object3D[] = []
    scene.traverse((o) => {
      if (o.visible) return
      o.visible = true
      shown.push(o)
    })
    // Each step its own task, so the chat stays answerable while the stage warms.
    const breathe = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)))
    // With the passes on, the scene only ever draws through their targets, so that is what is built.
    await (post ? post.compile() : renderer.compileAsync(scene, camera))
    for (const o of shown) o.visible = false
    report(0.7)
    await breathe()
    // A whole still frame, not a bare paint: the skin and the face are placed before it draws. Painted as it
    // stood, the eyes sat at the origin at full size, and under reduced motion on a phone that picture showed
    // for a frame after the hand-off as a giant eyeball over the rug.
    frame(0)
    // The first frames that move anything run the simulation cold, slow enough to stall the entrance.
    // A few real ones here, behind the cover, get it compiled for these very bodies. (Reduced motion
    // never moves anything.)
    if (!reducedMotion) {
      for (let k = 0; k < 6; k++) {
        // A task, not a frame: a frame waits behind the GPU still drawing the paint above.
        await new Promise((done) => setTimeout(done, 0))
        rehearsing = true
        frame(1 / 60)
        rehearsing = false
      }
    }
    report(1)
  }
  /**
   * A probe per shared toy material, behind the camera, drawn through every pass by the live frames
   * (shadow, the screen-space targets, the final image) once its pipelines are built: a toy that comes
   * later then compiles nothing mid-play. One at a time while the page is idle.
   */
  const warmProbes = async () => {
    const ball = new THREE.SphereGeometry(0.05, 6, 4)
    ball.setAttribute('rest', ball.attributes.position.clone())
    ball.setAttribute('previous', ball.attributes.position.clone())
    ball.setAttribute('slot', new THREE.BufferAttribute(new Float32Array(ball.attributes.position.count), 1))
    ball.setAttribute('outline', new THREE.BufferAttribute(new Float32Array(ball.attributes.position.count).fill(0.01), 1))
    const idle = () =>
      new Promise<void>((done) => ('requestIdleCallback' in window ? requestIdleCallback(() => done(), { timeout: 2000 }) : setTimeout(done, 60)))
    const behind = new THREE.Matrix4().makeTranslation(camera.position.x, camera.position.y, camera.position.z + 4)
    /**
     * Ask for the pipelines up front — on WebGPU only. The call walks the whole scene, and WebGPU builds
     * what it finds off the main thread, so asking costs the page nothing. WebGL2 has no parallel compile:
     * there the same call is one main-thread task that grows with the stage, and with the pit poured it
     * ran from one second to eight. The two frames each step draws next link its program anyway, so on
     * WebGL2 that is all the warming a probe needs.
     */
    const ask = () => (webgpu ? (post ? post.compile() : renderer.compileAsync(scene, camera)).catch(() => {}) : Promise.resolve())
    /** Two live frames draw the probe through every pass (shadow, the screen-space targets, the image). */
    const seen = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    /**
     * Balls are still dropping or rolling. A pour wants every millisecond it can have, and a probe's
     * first draw links its program, which on WebGL2 is main-thread work measured in seconds. Nobody is
     * waiting on these toys, so they wait for the pit instead; the balls drain on their own, and if a
     * pour somehow never settles the worst that happens is what happened before any of this warming:
     * the toy builds its shader when it is first asked for.
     */
    const stirred = () => Boolean(pit && (pit.pending || pit.awake))
    /** Build and draw one shared material, on a ball behind the camera. */
    const warmOne = (m: THREE.Material) => async () => {
      while (!gone && stirred()) await new Promise((done) => setTimeout(done, 400))
      if (gone) return
      const probe = new THREE.Mesh(ball, m)
      probe.frustumCulled = false
      probe.position.set(camera.position.x, camera.position.y, camera.position.z + 4)
      scene.add(probe)
      await ask()
      await seen()
      scene.remove(probe)
    }
    /** The ball pit draws instanced, a shader of its own: one ball and a shadow behind the camera. */
    const warmPit = (meshes: THREE.InstancedMesh[]) => async () => {
      const p = pit
      if (!p) return
      for (const m of meshes) {
        m.count = 1
        m.setMatrixAt(0, behind)
        m.instanceMatrix.needsUpdate = true
      }
      await ask()
      await seen()
      if (!p.count) for (const m of meshes) m.count = 0
    }
    // One ball program and one shadow program. Spread synchronous WebGL
    // links across separate idle frames.
    const warmPitSteps = () => {
      if (reducedMotion) return []
      const p = (pit ??= makePit())
      const all = [p.balls, p.shadows]
      return webgpu ? [warmPit(all)] : all.map((m) => warmPit([m]))
    }
    const shared = [...itemMats.shaders(), toyShadowMat, miniMat, miniHull, miniShadow].map(warmOne)
    // WebGL2 links a program on the main thread and has nothing like WebGPU's parallel compile, so there
    // the order matters: the pit's instanced shaders are the costliest of the lot and a pour asks for
    // thousands of balls at once, so they are built first (a pour that beat this warm-up froze the main
    // thread for six seconds). On WebGPU the compile is off the main thread, so the toys, which arrive
    // sooner than a typed easter egg, lead.
    const pitWarm = warmPitSteps()
    for (const step of webgpu ? [...shared, ...pitWarm] : [...pitWarm, ...shared]) {
      // One material at a time while the page is idle: a batch of first draws is one long task.
      await idle()
      if (gone) break
      await step()
    }
    ball.dispose()
  }

  const drift: Vec3 = [0, 0, 0]
  /**
   * Nothing on stage moves faster than a breath, so the stage draws 30 frames a second (`stage.pace`), and 15
   * once that has lasted `DEEP_CALM_S` (a breath moves Lim under a pixel a frame even then):
   * Lim idle or asleep and at rest, no toy awake, nothing flying, no face being pulled or blink under way.
   * Anything that happens calls `active()`, which lifts it back to 60 before the next frame. A blink
   * moves only the eyes, so `settled` leaves it out: the slow light is reused through one (`paint`), and
   * the deep calm's clock keeps running through it.
   */
  const settled = () => {
    if (mood !== 'idle' || lightMoving || t < 3 || t - lastActive < 1.5 || popped || grabbed || held || errand || keepy || call || rally) return false
    if (dance || flip || spin || conjuring || t < dizzyUntil || t < hugUntil || (act && t < act.until + 0.3)) return false
    if (toys.some((toy) => !toy.asleep) || pools.some((p) => p.mesh.visible) || weather.mesh.visible) return false
    if (pit && (pit.pending || pit.awake || t > pit.drainAt)) return false
    lim.velocity(drift)
    return Math.hypot(drift[0], drift[1], drift[2]) < 0.3
  }
  const cameraMoved = cameraWatch()
  /** Frames in a row on which nothing but a breath or a blink moved (`settled`), the camera held still. */
  let calmFrames = 0
  /** When the current run of `calmFrames` began. */
  let calmSince = 0
  let first = true
  let rehearsing = false
  let anchorKey = ''
  /** When the last frame eased the place. */
  let placedAt = 0
  /** When the rug starts to spread (`enter`). */
  let rugAt = Infinity
  const frame = (dt: number) => {
    const began = performance.now()
    if (dt > 0) {
      t += dt
      u.time.value = t
      if (rugAt < Infinity) {
        u.rugGrow.value = rugSpread(t - rugAt)
        if (t - rugAt >= RUG_S) rugAt = Infinity
      }
      pu.time.value = t
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].at <= t) queue.splice(i, 1)[0].fn()
      }
      if (popped) {
        minisBrain()
        for (const m of minis!) m.jelly.step(dt)
      } else {
        pastimes()
        brain(dt)
        lim.step(dt)
      }
      snatch()
      stepToys(dt)
      tickQuirks(dt)
      collide()
      stepPit(dt)
      referee()
      for (const body of bodies) {
        const hit = walls(body)
        if (body === lim && hit > 7 && t - lastBonk > 0.35) {
          lastBonk = t
          const side = Math.sign(lim.center[0])
          sparkle(side * (reach - 0.2), lim.center[1] + 0.3, lim.center[2] + 0.6, 7)
          setAct('hit', 0.45)
          shake += 0.04
          shaken += 0.75
          sound.bonk(Math.min(1, hit / 16))
          if (shaken > 1.6 && !grabbed) dizzy()
        }
      }
      for (const r of ripples) {
        if (!r.mesh.visible) continue
        r.k.value = Math.min(1, r.k.value + dt * r.speed)
        const s = r.size * (0.25 + 0.75 * (1 - (1 - r.k.value) ** 3))
        r.mesh.scale.set(s, s * 0.62, 1)
        if (r.k.value >= 1) r.mesh.visible = false
      }
      updateCamera(dt)
      // The camera's moving (parallax easing home, a shake, the court's step back) is no calm frame: the
      // reused occlusion and reflection would lag a moving view (`paint`).
      const still = !cameraMoved(camera) && settled()
      calmFrames = still ? calmFrames + 1 : 0
      if (calmFrames === 1) calmSince = t
      stage.pace(!still || t < blinkUntil + 0.1 ? 60 : t - calmSince < DEEP_CALM_S ? 30 : 15)
    } else {
      calmFrames = 0
      // Reduced motion: the clock is stopped and the frame above did not run, but a pit asked for in one
      // still frame has to be sent and taken over the frames that follow.
      stepPit(0)
    }
    const simmed = performance.now()
    // The crossfade keeps to the clock, not to `dt` (capped at a 30th): at a few frames a second it took
    // ten times as long, a day place's sky half faded in over a night page for seconds.
    const wall = Math.max(dt, placedAt ? (began - placedAt) / 1000 : dt)
    placedAt = began
    easePlace(pu, site, dt > 0 ? 1 - Math.exp(-3.5 * wall) : 1)
    u.night.value = nightLight()
    // The sky draws nothing in the studio (its opacity is the place's share), yet shaded every pixel behind the stage.
    backdrop.visible = pu.amount.value > 0.002
    // With something to score in, step back far enough to see the whole court.
    const far = fixtures.length ? 1 : 0
    if (court !== far) {
      court = dt === 0 || Math.abs(far - court) < 0.004 ? far : court + (far - court) * (1 - Math.exp(-4.5 * dt))
      layout(w, h)
    }
    scenery.step(dt, t, camera)
    for (const f of fixtures) f.step(dt)
    // The skin first: the face rides it (`onSkin`).
    if (!popped) {
      // Lim is drawn as a smooth skin over the particles: all of the squash,
      // stretch and tumble, a soft-limited share of the ripples, never a crease.
      trackMotion()
      skinLift = skinJelly(limGeo, lim, flip ? 0.02 : 0.066 - 0.04 * Math.min(1, shaken), 0)
      puffCheek()
      roundBase()
      syncJellyGeometry(limGeo)
      measureSkin()
      u.rot.value.setFromMatrix4(rotM4.makeRotationFromQuaternion(quat.set(...lim.rotation)))
      updateShadow(limShadow, lim, 3.4 * lim.scale, 0.62)
    }
    floatMeals()
    lim.velocity(drift)
    airPockets.step(u.air, t, popped || reducedMotion ? 0 : dt, drift, u.rot.value.elements)
    updateFace(dt)
    tuft.scale = topY < 3 ? 0.62 : 1
    tuft.slack = flip || spin ? 0.3 : 1
    tuft.step(dt, onSkin)
    for (const p of pools) p.step(dt, t, camera)
    updateMinis()
    for (const toy of toys) {
      if (toy.asleep && !first) continue
      if (toy.look.skinned) skinJelly(toy.geo, toy.jelly, 0.045, toy.jelly.floor)
      toy.look.update(toy.geo, toy.jelly)
      toy.shadow.mesh.visible = !toy.worn && toy.look.group.visible
      updateShadow(toy.shadow, toy.jelly, 3.4 * toy.r * toy.jelly.scale, 0.24)
    }
    const hatOn = toys.some((toy) => toy.worn === 'hat')
    if (!popped) tuftMesh.visible = tuftHull.visible = !hatOn
    // The glow behind Lim is night's alone: by day it covered half the stage with nothing.
    if (!popped) halo.visible = u.night.value > 0
    weather.step(dt, t, { w: reach, h: topY }, camera, 0)
    fillProxies()
    if (lighting) dialLights(lighting, wall)
    const drawn = performance.now()
    // A rehearsal is for the simulation: nobody sees its pictures, and each one is a whole frame the
    // GPU has to work through before the stage can be shown (the warm-up's own draws cover the shaders).
    if (!rehearsing) paint()
    const sent = performance.now()
    note(cpuMs, sent - began)
    if (!rehearsing && !reducedMotion) pressure.sample()
    if (import.meta.env.DEV) (window as { __limFrame?: (info: unknown, split: number[]) => void }).__limFrame?.(renderer.info.render, [simmed - began, drawn - simmed, sent - drawn, pit?.ms ?? 0, pit?.awake ?? 0, pit?.count ?? 0, pit?.simS ?? 0, pit ? pit.pending + pit.dropping : 0])
    if (opts.onAnchor) {
      lim.attach(headTopRest, tmp)
      const [ax, ay] = toHost(tmp)
      // Only touch the DOM when the anchor actually moved.
      const key = `${Math.round(ax * 2)}|${Math.round(ay * 2)}|${Math.round(unit)}`
      if (key !== anchorKey) {
        anchorKey = key
        opts.onAnchor(ax, ay, unit)
      }
    }
    if (first && !rehearsing) {
      first = false
      opts.onFirstFrame?.(bodyBox())
    }
  }

  /** Let go of everything: the host's listeners, the passes, the stage and its GPU, every mesh. */
  const teardown = () => {
    gone = true
    cancelAnimationFrame(mealFrame)
    pit?.sim?.dispose()
    clearTimeout(pit?.drainTimer)
    clearTimeout(cheerTimer)
    host.removeEventListener('pointerdown', onTap)
    pointer.dispose()
    scenery.dispose()
    post?.dispose()
    u.proxies?.floor.dispose()
    lighting?.dispose()
    stage.dispose()
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose()
        const m = o.material as THREE.Material | THREE.Material[]
        for (const mat of Array.isArray(m) ? m : [m]) mat.dispose()
      }
    })
    if (import.meta.env.DEV) delete (window as { __lim?: LimScene }).__lim
  }
  /**
   * Waits, without holding the page, until the GPU has carried out what the warm-up sent it. Those
   * calls only queue the work: a GPU still working through it when the canvas is first shown makes
   * that paint wait, with the page frozen and the loading screen stuck at its end. Waiting here keeps
   * the page live meanwhile (the chat still answers). Hands over anyway after `GPU_WAIT_MS`.
   */
  const drawn = async () => {
    if (gpuQueue) {
      await Promise.race([gpuQueue.onSubmittedWorkDone().catch(() => {}), new Promise((done) => setTimeout(done, GPU_WAIT_MS))])
      return
    }
    const gl = (renderer.backend as { gl?: WebGL2RenderingContext }).gl
    const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!gl || !fence) return
    gl.flush()
    const until = performance.now() + GPU_WAIT_MS
    try {
      while (lostReason === null && performance.now() < until && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) {
        await new Promise((done) => setTimeout(done, 16))
      }
    } finally {
      gl.deleteSync(fence)
    }
  }
  /**
   * The waits before the scene is handed over. If one fails, or the GPU goes away meanwhile, the scene
   * tears itself down and the promise rejects: the page shows the drawing, and nothing is left bound to
   * the host (a grab cursor, touches that never scroll) or running on a dead context.
   */
  const bringUp = async () => {
    const alive = () => {
      if (lostReason !== null) throw new Error(`Lim's GPU context was lost while the scene loaded (${lostReason})`)
    }
    // Starter toys (or whatever was here last visit) drop in one after another, as their models if those come quickly.
    await Promise.race([models, new Promise((done) => setTimeout(done, 1500))])
    alive()
    opts.onProgress?.('toys', 0.35)
    for (const spec of startWith) if (fixtureKind(spec) && !fixtures.some((f) => f.kind === fixtureKind(spec))) addFixture(spec)
    startWith.filter((spec) => !fixtureKind(spec)).slice(0, MAX_ITEMS).forEach((spec, i) => {
      // Jelly beans grow back, so there is always something to feed Lim.
      const toy = addToy(spec, spec.name === 'jelly bean', reducedMotion ? 0 : 1.2 + i * 0.45)
      // Off stage until Lim has arrived (`enter`), so the hand-off shows Lim alone; the warm-up still builds them.
      if (!reducedMotion) toy.look.group.visible = toy.shadow.mesh.visible = false
    })
    // The rug grows in after Lim too; the drawing's own rug fades with it meanwhile.
    if (!reducedMotion) u.rugGrow.value = 0
    scenery.set(site)
    for (const toy of toys) {
      skinJelly(toy.geo, toy.jelly, 0.045, 0)
      toy.look.update(toy.geo, toy.jelly)
    }
    applyPlace()
    await nextTask()
    await Promise.race([lighting?.ready.catch(() => {}), new Promise((done) => setTimeout(done, 1500))])
    alive()
    opts.onProgress?.('light', 0.5)
    // The last tenth is the GPU working through the warm-up (`drawn`): the bar is full as the stage is handed over.
    await warm((k) => opts.onProgress?.('warm', 0.5 + 0.4 * k))
    alive()
    opts.onTier?.(tier)
    // One still frame, so the page can show the stage the moment it is revealed.
    frame(0)
    await drawn()
    alive()
    opts.onProgress?.('warm', 1)
  }
  try {
    await bringUp()
  } catch (error) {
    teardown()
    throw error
  }
  /**
   * Every catalog model, fetched and shaped one at a time while the page is idle, so a toy arrives as
   * itself instead of as a jelly that turns into it. Skipped when the visitor asked to save data.
   */
  const prefetchModels = async () => {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
    const idle = () =>
      new Promise<void>((done) => ('requestIdleCallback' in window ? requestIdleCallback(() => done(), { timeout: 1000 }) : setTimeout(done, 60)))
    for (const key of MODELED) {
      await idle()
      if (gone) return
      const mesh = await loadToyMesh(key)
      if (mesh && !gone) itemMats.model(mesh, ITEMS[key].spec)
    }
  }
  let entered = false
  const enter = () => {
    if (entered || gone) return
    entered = true
    stage.start(frame)
    // After the entrance (its hop and shake take 1.6 s), so no compile lands on its frames.
    setTimeout(() => void warmProbes().then(prefetchModels), reducedMotion ? 0 : ENTRANCE_MS)
    if (reducedMotion) return
    // Entrance: pop, hop, shake it off, then look at you. The rug spreads under the hop, and the
    // starter toys drop in from above the stage as Lim lands, as a returned toy does.
    rugAt = t + RUG_AT
    later(0.9, () => {
      toys.forEach((toy, i) => {
        place(toy.jelly, toy.geo, 1, toy.slot, topY + 0.4 + i * 0.45, toy.depth)
        toy.prev = [...toy.jelly.center]
        toy.look.group.visible = toy.shadow.mesh.visible = true
        wakeToy(toy)
      })
    })
    jump(0, 4.2, 0, 0.18)
    later(0.95, () => {
      for (let k = 0; k < 4; k++) later(k * 0.08, () => lim.kick(k % 2 ? -1.3 : 1.3, 0, 0))
      tuft.flick(5, 0, 0)
    })
    later(1.5, () => {
      blinkUntil = t + 0.12
      nextBlink = t + 0.3
    })
  }

  /** Reduced motion: the scene clock is frozen, so timed smiles end on wall-clock time. */
  const stillSmile = () => {
    happyUntil = t + 2.2
    stage.requestRender()
    clearTimeout(cheerTimer)
    cheerTimer = setTimeout(() => {
      happyUntil = 0
      stage.requestRender()
    }, 2200)
  }

  const api: LimScene = {
    setMood(next) {
      if (next === mood) return
      if (next === 'talking') talkCount = 0
      mood = next
      active()
      stage.requestRender()
    },
    setNight(next) {
      const was = dark()
      night = next
      u.night.value = nightLight()
      // Lim answers only a change it can see: in a place the toggle leaves the light alone.
      if (dark() !== was && !reducedMotion && t > 0.5) {
        active()
        if (next) {
          // Lights out: "ooh", look up at the dark, then get comfy.
          setAct('ooh', 1.1)
          wander.x = 0.2
          wander.y = 0.9
          wander.until = t + 1.1
          look.at = -10
        } else {
          // Lights on: too bright!
          setAct('squint', 0.9)
          squash.v += 3
        }
        sound.sparkle()
      }
      stage.requestRender()
    },
    lookAt(clientX, clientY) {
      if (Math.abs(clientX - look.clientX) + Math.abs(clientY - look.clientY) > 2) active()
      look.clientX = clientX
      look.clientY = clientY
      look.at = t
    },
    hop() {
      if (reducedMotion || grabbed || popped) return
      active()
      jump(0, wide ? 6.6 : 5.2, 0)
    },
    talk() {
      if (reducedMotion || t - lastTalk < 0.065) return
      lastTalk = t
      // Babble: every chunk is a new mouth shape, and a syllable if sound is on.
      talkOpen = 0.07 + Math.random() * 0.1
      talkO = Math.random() < 0.35 ? 0.8 : 0
      sound.blip()
      if (++talkCount % 5 === 0) {
        squash.v -= 2.4
        lim.kick(0, 1.4, 0)
        tuft.flick((Math.random() - 0.5) * 3, 0, 0)
      }
    },
    cheer(withConfetti) {
      if (reducedMotion) return stillSmile()
      happyUntil = t + 2.2
      active()
      if (popped) return
      jump(0, wide ? 5.2 : 4.2, 0)
      for (const toy of toys) {
        if (toy.worn || toy.backAt >= 0) continue
        wakeToy(toy)
        toy.jelly.kick((Math.random() - 0.5) * 2, 4 + Math.random() * 2, 0)
      }
      if (withConfetti) {
        burst(64, 1)
        later(0.35, () => startSpin(1, 0.4))
        sound.chime()
      }
    },
    pour,
    stunt(kind) {
      // A ball pit is a thing on the stage, not a move: under reduced motion it is placed settled, no pour.
      if (kind === 'pit' && reducedMotion) {
        pour(Math.min(5000, pitCap / 2))
        emote('ball pit!')
        return stillSmile()
      }
      if (reducedMotion) return stillSmile()
      active()
      if (popped) return
      // No headroom for a cartwheel on a small stage: pirouette instead.
      if (kind === 'flip' && topY > 3.75) startFlip()
      else if (kind === 'spin' || kind === 'flip') {
        jump(0, 3.8, 0)
        later(0.12, () => startSpin(2, 0.72))
        setAct('whee', 1.2)
      } else if (kind === 'dance') startDance(8)
      else if (kind === 'party') {
        startDance(5)
        for (let k = 0; k < 5; k++) later(k * 0.5, () => rain(22))
        sound.chime()
        emote('party!')
      } else if (kind === 'pop') later(0.3, pop)
      else if (kind === 'pit') {
        pour(Math.min(5000, pitCap / 2))
        jump(0, 3.6, 0)
        setAct('whee', 2)
        sound.chime()
        emote('ball pit!')
      }
      else if (kind === 'jump') {
        jump(0, Math.min(9.2, Math.sqrt(2 * grav() * Math.max(0.2, topY - 3.35))), 0, 0.2)
        setAct('whee', 1.5)
        emote('whee!')
      } else if (kind === 'love') {
        setAct('love', 3.4)
        jump(0, 3.6, 0)
        for (let k = 0; k < 6; k++) later(0.2 + k * 0.35, () => love(3))
        sound.sparkle()
      } else if (kind === 'sleep') {
        // Naps through the reply (and talks in its sleep) until disturbed after.
        napUntil = t + 9
        nod('now')
      }
      else if (kind === 'big') {
        resize(1.3, 6)
        setAct('ooh', 1)
        emote('BIG.')
      } else if (kind === 'tiny') {
        resize(0.5, 6)
        setAct('shock', 0.8)
        emote('eep')
      } else if (kind === 'boo') {
        setAct('shock', 1.3)
        lim.kick(0, 3.6, -0.8)
        for (let k = 0; k < 8; k++) later(0.35 + k * 0.05, () => lim.kick(k % 2 ? -0.8 : 0.8, 0, 0))
        sound.squeak()
        emote('eek!')
      } else if (kind === 'wave') {
        jump(0, 3.8, 0)
        later(0.5, () => {
          winkUntil = t + 0.45
          squash.v += 2
        })
        emote('hi!')
      }
    },
    react(kind) {
      if (reducedMotion) return
      active()
      if (kind === 'key') {
        // A tiny nod per keystroke: Lim reads along.
        if (lim.contacts > 0 && !grabbed && t - lastKey > 0.09) squash.v += 0.55
        lastKey = t
      } else if (kind === 'shout') {
        if (popped) return
        setAct('shock', 0.9)
        if (t - lastShout < 1.5) return
        lastShout = t
        lim.kick(-0.4, 1.7, 0)
        emote('eep!')
        sound.squeak()
      } else if (kind === 'wink') {
        winkUntil = t + 0.45
        squash.v += 2
      }
    },
    addItem(spec, then) {
      const kind = fixtureKind(spec)
      if (kind) {
        // One hoop, one goal: a new one takes the old one's place.
        const old = fixtures.find((f) => f.kind === kind)
        if (old) removeFixture(old, false)
        const f = addFixture(spec)
        changed()
        stage.requestRender()
        if (reducedMotion) return
        f.popIn()
        active(true)
        puff(f.kind === 'hoop' ? f.back - 0.3 : f.front - 0.4, 0, 8, 1, 0.5)
        sound.pop()
        later(0.25, () => {
          wander.x = f.side
          wander.y = f.kind === 'hoop' ? 0.7 : -0.1
          wander.until = t + 1.6
          look.at = -10
          setAct('ooh', 1)
          squash.v += 1.5
          emote(f.kind === 'hoop' ? 'hoops!' : 'goal!')
        })
        return
      }
      // A bean that was eaten and is growing back just comes back now, rather than a second one piling up.
      const regrowing = toys.find((toy) => toy.spec.name === spec.name && toy.renew && toy.backAt >= 0 && toy.backAt !== Infinity)
      if (regrowing && !popped) {
        returnToy(regrowing)
        active(true)
        greet(regrowing, then)
        changed()
        return
      }
      // Room for one more: the oldest thing not being worn makes way.
      // Reserve the slot of a bean that will grow back. Otherwise a full
      // stage exceeds the saved and chat inventory limits when it returns.
      const occupied = toys.filter((toy) => toy.backAt !== Infinity)
      if (occupied.length >= (reach < 3 ? 8 : MAX_ITEMS)) {
        const oldest = occupied.find((toy) => onStage(toy) && toy !== held)
        if (!oldest) {
          notice('All the toys are busy. Try again in a moment.')
          return
        }
        removeToy(oldest, true)
      }
      // With motion reduced nothing falls: it is simply there, on the floor.
      const toy = addToy(spec, spec.name === 'jelly bean', spec.traits.includes('floaty') ? 1.4 : reducedMotion ? 0 : topY + 0.5)
      active(true)
      greet(toy, then)
      // Still: no performance, but a hat still ends up on Lim's head.
      if (reducedMotion && (toy.has('hat') || toy.has('glasses'))) wear(toy)
      changed()
      stage.requestRender()
    },
    setPlace(spec) {
      if (JSON.stringify(spec) === JSON.stringify(site) && Object.keys(mods).length === 0) return
      site = spec
      // A new place brings its own air.
      mods = {}
      applyPlace()
      scenery.set(site)
      changed()
      stage.requestRender()
      if (reducedMotion) return
      active(true)
      // Look around at the new place, then feel it.
      setAct('ooh', 1.2)
      wander.x = 0.3
      wander.y = 0.9
      wander.until = t + 1.2
      look.at = -10
      squash.v += 3
      sound.whoosh()
      if (spec) later(1.4, moodBeat)
    },
    tweak(set) {
      mods = { ...mods, ...set }
      applyPlace()
      changed()
      stage.requestRender()
      if (reducedMotion) return
      active(true)
      setAct('ooh', 1)
      wander.x = 0
      wander.y = 0.9
      wander.until = t + 1
      look.at = -10
      later(1.1, moodBeat)
    },
    act(action, target) {
      const name = target.trim().toLowerCase()
      const live = toys.filter((toy) => toy.backAt < 0 && toy.eatenAt < 0)
      const found =
        !name || name === 'it' || name === 'that'
          ? live[live.length - 1]
          : (live.find((x) => x.spec.name === name) ?? live.find((x) => x.spec.name.includes(name) || name.includes(x.spec.name)))
      if (!found) {
        // Not a toy: the hoop or the goal, by name.
        const f = name ? fixtures.find((x) => x.spec.name === name || name.includes(x.spec.name) || name.includes(x.kind)) : undefined
        if (!f) return false
        if (action === 'remove') {
          removeFixture(f, true)
          stage.requestRender()
          return true
        }
        if (reducedMotion) return true
        active(true)
        wander.x = f.side
        wander.y = f.kind === 'hoop' ? 0.7 : -0.1
        wander.until = t + 1.6
        look.at = -10
        const ball = action === 'shoot' ? live.find((x) => x.ball && !x.worn) : undefined
        if (ball) {
          aim = f
          rally = 2
          play('shoot', ball)
        } else {
          setAct(action === 'shoot' ? 'thinking' : 'ooh', 1)
          if (action === 'shoot') emote('no ball!')
        }
        return true
      }
      // "Take it off" means the one Lim has on, if there are two alike.
      const toy = action === 'remove' && !found.worn ? (live.find((x) => x.worn && x.spec.name === found.spec.name) ?? found) : found
      if (reducedMotion) {
        // No performance, just the outcome (where there is one).
        if (action === 'remove' && toy.worn) {
          unwear(toy)
        } else if (action === 'remove') removeToy(toy, false)
        else if (action === 'wear' && (toy.has('hat') || toy.has('glasses'))) wear(toy)
        else if (action === 'eat' && toy.has('edible')) {
          u.tint.value.set(toy.hex)
          u.tintLevel.value = 3
          u.tintAmt.value = 0.56
          swallow(toy)
          // The clock is stopped, so nothing grows back: a starter bean is gone like anything else.
          removeToy(toy, false)
        }
        // Anything else is a performance Lim is not giving; the item is still there (the page says so).
        stage.requestRender()
        return true
      }
      // Asked to shoot, Lim takes three.
      if (action === 'shoot') rally = 2
      play(action, toy)
      return true
    },
    clear(what) {
      if (what !== 'place') {
        while (meals.length) digest()
        for (const toy of [...toys]) removeToy(toy, true)
        for (const f of [...fixtures]) removeFixture(f, true)
      }
      if (what === 'all' && pit) {
        clearTimeout(pit.drainTimer)
        emptyPit(pit, pit.sim)
        for (const m of [pit.balls, pit.shadows]) m.count = 0
      }
      if (what !== 'items') api.setPlace(null)
      changed()
      stage.requestRender()
    },
    world: () => worldNow(),
    conjure(on, made = true) {
      if (reducedMotion || Boolean(conjuring) === on) return
      if (on) {
        conjuring = t || 0.001
        nextSpark = nextMutter = t + 0.3
        mutters = 0
        active(true)
        return
      }
      conjuring = 0
      if (!made) {
        // Nothing came of it: the ring fizzles out and Lim deflates a little.
        setAct('sad', 1.1)
        squash.v += 3
        emote('pfft…')
        return
      }
      // Done: the ring pops, and the key and front swell for a moment.
      revealAt = t
      lim.attach(headTopRest, tmp)
      sparkle(tmp[0], Math.min(topY - 0.5, tmp[1] + 0.95), 0.5, 10, 1)
      sound.sparkle()
    },
    enter,
    dispose: teardown,
  }
  // Dev handle for driving beats from the console.
  if (import.meta.env.DEV) (window as { __lim?: LimScene }).__lim = api
  return api
}
