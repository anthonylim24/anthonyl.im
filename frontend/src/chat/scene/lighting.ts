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
import { RATE, createLevels, drift, easeRig, rigTarget, sweepYaw, type Levels, type RigInput } from './rig'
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
      const moving = easeRig(cur, target, first || still ? 1 : 1 - Math.exp(-RATE * dt))
      first = false
      scene.environmentIntensity = cur.env
      key.intensity = cur.key
      key.color.copy(cur.keyColor)
      front.intensity = cur.front
      front.color.copy(cur.frontColor)
      fill.intensity = cur.fill
      fill.color.copy(cur.fillColor)
      rim.intensity = cur.rim
      rim.color.copy(cur.rimColor)
      // The softbox drifts a little, and swings across Lim while a reply is made. The key's direction feeds
      // the proxies too, so the floor's shadows and Lim's coat highlight follow it.
      const [yaw, pitch] = still ? [0, 0] : drift(t)
      const swing = still ? 0 : sweepYaw(t, cur.sweep)
      at.set(aim.radius, aim.phi + pitch, aim.theta + yaw + swing)
      key.position.setFromSpherical(at)
      proxies.key.value.copy(key.position).normalize()
      proxies.keyColor.value.copy(key.color).multiplyScalar(key.intensity)
      proxies.rimColor.value.copy(rim.color).multiplyScalar(rim.intensity)
      proxies.sky.value.copy(cur.sky).multiplyScalar(scene.environmentIntensity)
      Object.assign(calmIn, input)
      calmIn.cue = 'calm'
      calmIn.pop = 0
      rigTarget(calmIn, calm)
      const pool = proxies.pool.value
      const [a, b] = [stageLight(cur, mix), stageLight(calm, ref)]
      pool.setRGB(clamp(a.r / b.r), clamp(a.g / b.g), clamp(a.b / b.b))
      proxies.back.value.copy(cur.backColor).multiplyScalar(cur.back)
      proxies.rigged.value = cur.off
      return moving || (!still && (cur.sweep > 0.001 || input.pop > 0))
    },
    dispose() {
      gone = true
      scene.remove(lights)
      if (env && scene.environment === env.texture) scene.environment = null
      env?.dispose()
    },
  }
}
