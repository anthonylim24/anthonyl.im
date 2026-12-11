/**
 * The lit look's studio, matched to the Blender renders (`art/studio.py`): Poly Haven's CC0
 * `studio_small_08` for reflections and ambient, one large warm key from the upper left, a broad
 * front light, a cool fill and a rim. Night dims the room and cools it.
 *
 * Nothing renders a shadow map: the key's shadows, the occlusion and the bounce are the analytic
 * proxies' (`proxies.ts`), so every device draws the same floor, the WebGL2 fallback included.
 */
import * as THREE from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import type { Proxies } from './proxies'
import studioUrl from './studio.hdr?url'

export type Lighting = {
  /** The environment has arrived (until then the lights alone light the stage). */
  ready: Promise<void>
  /** 0 by day, 1 by night, anything between while the lights change. */
  update(night: number): void
  dispose(): void
}

// Bright and cartoonish: a strong ambient and fill keep the shadow sides light, as an animated short would.
const DAY = { env: 0.78, key: 1.6, front: 0.55, fill: 0.38, rim: 0.8 }
const NIGHT = { env: 0.34, key: 0.85, front: 0.5, fill: 0.35, rim: 1.4 }

export function createLighting(scene: THREE.Scene, proxies: Proxies, renderer: THREE.Renderer): Lighting {
  const lights = new THREE.Group()
  const light = (hex: string, at: [number, number, number]) => {
    const l = new THREE.DirectionalLight(hex, 1)
    l.position.set(...at)
    lights.add(l, l.target)
    return l
  }
  const key = light('#FFF3E6', [-3.6, 10.4, 4.8])
  // The clear coat mirrors this one's softbox (`Softboxes` in `limLook.ts`).
  key.userData.softbox = true
  const front = light('#FFF4E8', [0.8, 3.2, 8.4])
  const fill = light('#E4ECFF', [7.6, 2.8, 5.2])
  const rim = light('#FFFFFF', [2.4, 6, -7.6])
  proxies.key.value.copy(key.position).normalize()
  proxies.rim.value.copy(rim.position).normalize()
  scene.add(lights)

  const dayKey = new THREE.Color('#FFF3E6')
  // Moonlight: cool, never violet.
  const nightKey = new THREE.Color('#C4D2F2')
  // The studio's environment, averaged over the upper hemisphere: what lights a body's sides.
  const sky = new THREE.Color('#FFF1E8')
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
    update(night) {
      const k = (a: number, b: number) => a + (b - a) * night
      scene.environmentIntensity = k(DAY.env, NIGHT.env)
      key.intensity = k(DAY.key, NIGHT.key)
      key.color.copy(dayKey).lerp(nightKey, night)
      front.intensity = k(DAY.front, NIGHT.front)
      fill.intensity = k(DAY.fill, NIGHT.fill)
      rim.intensity = k(DAY.rim, NIGHT.rim)
      proxies.keyColor.value.copy(key.color).multiplyScalar(key.intensity)
      proxies.rimColor.value.copy(rim.color).multiplyScalar(rim.intensity)
      proxies.sky.value.copy(sky).multiplyScalar(scene.environmentIntensity)
    },
    dispose() {
      gone = true
      scene.remove(lights)
      if (env && scene.environment === env.texture) scene.environment = null
      env?.dispose()
    },
  }
}
