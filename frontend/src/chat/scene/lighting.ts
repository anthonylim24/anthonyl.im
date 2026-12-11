/**
 * The lit look's studio, matched to the Blender renders (`art/studio.py`): Poly Haven's CC0
 * `studio_small_08` for reflections and ambient, one large warm key from the upper left, a broad
 * front light, a cool fill and a rim. Night dims the room and cools it; `rig.ts` dials the four lights to
 * what Lim is doing (mood, a reply in the making, a reveal), the place, the toys and the time of day.
 *
 * Nothing renders a shadow map: the key's shadows, the occlusion and the bounce are the analytic
 * proxies' (`proxies.ts`), so every device draws the same floor, the WebGL2 fallback included.
 */
import * as THREE from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import type { Proxies } from './proxies'
import { FOLLOW, RATE, createLevels, drift, easeRig, flashed, rigTarget, sweepYaw, type Levels, type RigInput } from './rig'
import studioUrl from './studio.hdr?url'

export type Lighting = {
  /** The environment has arrived (until then the lights alone light the stage). */
  ready: Promise<void>
  /**
   * Dial the rig toward `input` (`rig.ts`), `dt` wall seconds on, at scene time `t`. `still` (reduced motion)
   * snaps to the end state with no drift, sweep or swell. True while a dial is still turning or the key sweeps:
   * a frame that moves the light is no calm frame.
   */
  update(input: RigInput, dt: number, t: number, still: boolean): boolean
  dispose(): void
}

const mix = new THREE.Color()
const ref = new THREE.Color()
const part = new THREE.Color()
/** The light the rig throws on the stage at `l`: the key, half the fill and a little of the rim. */
const stageLight = (l: Levels, out: THREE.Color) =>
  out.copy(l.keyColor).multiplyScalar(l.key)
    .add(part.copy(l.fillColor).multiplyScalar(0.5 * l.fill))
    .add(part.copy(l.rimColor).multiplyScalar(0.3 * l.rim))
const clamp = (x: number) => THREE.MathUtils.clamp(x, 0.45, 1.6)
const ref2 = new THREE.Vector2()
/** How much brighter the key's floor pool lifts the floor while the key follows the action, and at a landing's pop. */
const SPOT = 0.3
const FLASH_SPOT = 0.35

export function createLighting(scene: THREE.Scene, proxies: Proxies, renderer: THREE.Renderer): Lighting {
  const lights = new THREE.Group()
  const light = (at: [number, number, number]) => {
    const l = new THREE.DirectionalLight('#FFFFFF', 1)
    l.position.set(...at)
    lights.add(l, l.target)
    return l
  }
  const KEY_AT = new THREE.Vector3(-3.6, 10.4, 4.8)
  const key = light([KEY_AT.x, KEY_AT.y, KEY_AT.z])
  // The clear coat mirrors this one's softbox (`Softboxes` in `limLook.ts`).
  key.userData.softbox = true
  const front = light([0.8, 3.2, 8.4])
  const fill = light([7.6, 2.8, 5.2])
  const rim = light([2.4, 6, -7.6])
  proxies.key.value.copy(key.position).normalize()
  proxies.rim.value.copy(rim.position).normalize()
  scene.add(lights)

  const target = createLevels()
  const cur = createLevels()
  // `cur` with a landing's pop folded in: what the lights are set to.
  const shown = createLevels()
  // Where the key's floor pool sits (world x, z), easing after the action, and the spot by Lim it comes home to.
  const spotAt = new THREE.Vector2()
  const home = new THREE.Vector2()
  // The calm studio for the same night, place and toys: the floor's pool is the rig's light against it.
  const calm = createLevels()
  const calmIn = {} as RigInput
  let first = true
  const aim = new THREE.Spherical().setFromVector3(KEY_AT)
  const at = new THREE.Spherical()
  let env: THREE.RenderTarget | null = null
  let gone = false
  // The blurred reflections are worked out here, the shader in one task and the drawing in the next,
  // not in the middle of the stage's first compile, where together they held the page for a third of a second.
  // Query param busts stale uncompressed CDN copies cached before content-negotiation rolled out.
  const ready = new HDRLoader().loadAsync(`${studioUrl}?enc=1`).then(async (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping
    const pmrem = new THREE.PMREMGenerator(renderer)
    await pmrem.compileEquirectangularShader()
    await new Promise((done) => setTimeout(done, 0))
    if (!gone) {
      env = pmrem.fromEquirectangular(tex)
      scene.environment = env.texture
      scene.environmentRotation.set(0, THREE.MathUtils.degToRad(200), 0)
    }
    pmrem.dispose()
    tex.dispose()
  })

  return {
    ready,
    update(input, dt, t, still) {
      rigTarget(input, target)
      const quick = first || still ? 1 : 1 - Math.exp(-FOLLOW * dt)
      const moving = easeRig(cur, target, first || still ? 1 : 1 - Math.exp(-RATE * dt), quick)
      const l = flashed(cur, shown)
      scene.environmentIntensity = l.env
      key.intensity = l.key
      key.color.copy(l.keyColor)
      front.intensity = l.front
      front.color.copy(l.frontColor)
      fill.intensity = l.fill
      fill.color.copy(l.fillColor)
      rim.intensity = l.rim
      rim.color.copy(l.rimColor)
      // The softbox drifts a little, swings across Lim while a reply is made and leans after the action. The key's
      // direction feeds the proxies too, so the floor's shadows and Lim's coat highlight follow it.
      const [yaw, pitch] = still ? [0, 0] : drift(t)
      const swing = still ? 0 : sweepYaw(t, l.sweep)
      at.set(aim.radius, aim.phi + pitch, aim.theta + yaw + swing + l.follow * l.lean)
      key.position.setFromSpherical(at)
      proxies.key.value.copy(key.position).normalize()
      proxies.keyColor.value.copy(key.color).multiplyScalar(key.intensity)
      proxies.rimColor.value.copy(rim.color).multiplyScalar(rim.intensity)
      proxies.sky.value.copy(l.sky).multiplyScalar(scene.environmentIntensity)
      // The key's pool on the floor: beside Lim on the key's side, or over the action while the key follows it.
      const lim = proxies.centres[0]
      const kx = key.position.x
      const kz = key.position.z
      const kl = Math.hypot(kx, kz) || 1
      home.set(lim.x + (0.75 * kx) / kl, lim.z + (0.75 * kz) / kl)
      if (first || !input.focus) spotAt.lerp(home, first ? 1 : quick)
      else spotAt.lerp(ref2.set(input.focus.x, input.focus.z), quick)
      first = false
      proxies.spot.value.set(spotAt.x, spotAt.y, SPOT * l.follow + FLASH_SPOT * l.flash, l.follow)
      Object.assign(calmIn, input)
      calmIn.cue = 'calm'
      calmIn.pop = 0
      rigTarget(calmIn, calm)
      const pool = proxies.pool.value
      const [a, b] = [stageLight(l, mix), stageLight(calm, ref)]
      pool.setRGB(clamp(a.r / b.r), clamp(a.g / b.g), clamp(a.b / b.b))
      proxies.back.value.copy(l.backColor).multiplyScalar(l.back)
      proxies.rigged.value = l.off
      const chasing = l.follow > 0.001 && spotAt.distanceTo(input.focus ? ref2.set(input.focus.x, input.focus.z) : home) > 0.01
      return moving || chasing || (!still && (l.sweep > 0.001 || input.pop > 0 || l.flash > 0))
    },
    dispose() {
      gone = true
      scene.remove(lights)
      if (env && scene.environment === env.texture) scene.environment = null
      env?.dispose()
    },
  }
}
