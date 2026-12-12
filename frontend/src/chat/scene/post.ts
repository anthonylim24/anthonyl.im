/**
 * The lit look's screen-space passes, one rung at a time (see `quality.ts`):
 *
 *   lit  the scene with 4× MSAA
 *   ao   + ground-truth ambient occlusion, resolved with TRAA
 *   ssr  + screen-space reflections (the studio floor and glossy toys)
 *
 * The bounce of colour between bodies and the floor is no screen-space pass: the analytic proxies
 * (`proxies.ts`) give it on every rung, off screen too, without noise.
 *
 * Without motion (reduced motion renders on demand) nothing temporal runs: the scene keeps MSAA.
 */
import * as THREE from 'three/webgpu'
import {
  float,
  Fn,
  If,
  metalness,
  mix,
  mrt,
  normalView,
  output,
  packNormalToRGB,
  pass,
  perspectiveDepthToViewZ,
  reference,
  sample,
  textureSize,
  unpackRGBToNormal,
  uv,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl'
import type { Node, NodeBuilder, TextureNode } from 'three/webgpu'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { ssr } from 'three/addons/tsl/display/SSRNode.js'
import { traa } from 'three/addons/tsl/display/TRAANode.js'
import type { Rung } from './quality'

export type Post = {
  readonly rung: Rung
  setRung(rung: Rung): void
  /**
   * Builds the shaders of the scene (or of `object` in it) for the pass's own targets, its MRT and
   * samples, yielding to the page as it goes, so the frame that first draws them does not.
   */
  compile(object?: THREE.Object3D): Promise<void>
  /**
   * Draws a frame. `reuse` keeps the occlusion and the reflection from the last frame that worked them
   * out: the stage asks for it on settled frames (`settled` in `limScene.ts`), where a breath moves Lim's
   * outline under 1 px a frame.
   */
  render(reuse?: boolean): void
  dispose(): void
}

type Disposable = { dispose(): void }

/** A pass that works its texture out in `updateBefore` once a frame (GTAO, SSR), made to skip that while `skip()` holds. */
function skippable<T extends { updateBefore(frame: never): unknown }>(node: T, skip: () => boolean): T {
  const update = node.updateBefore.bind(node)
  node.updateBefore = ((frame: never) => (skip() ? undefined : update(frame))) as T['updateBefore']
  return node
}

/** The fraction of the screen SSR traces at. */
const GLASS_SCALE = 0.5

/**
 * A screen-space input only surfaces write. Mist, light beams, weather and blob shadows draw over
 * the stage without writing depth; under their material's blending a zero leaves the surface
 * behind them in the normals, the colours and the motion.
 */
const solid = (node: Node<'vec4'>) =>
  Fn(({ material }: NodeBuilder) => (material.transparent && !material.depthWrite ? vec4(0) : node))() as unknown as Node<'vec4'>

/**
 * How much SSR reflects at a surface (a). A see-through surface (`userData.seeThrough`, Lim's jelly)
 * blends over what lies behind it, which leaves the floor's reflectivity under it in `a`; it marks
 * itself in `r` instead, which no reflection crosses.
 */
const reflectivity = Fn(({ material }: NodeBuilder) => vec4(material.userData.seeThrough === true ? 1 : 0, 0, 0, metalness))() as unknown as Node<'vec4'>

/** Where SSR may reflect, from the `material` target: the surface's reflectivity, nothing on a see-through body. */
const shine = (marks: TextureNode) => marks.a.mul(marks.r.oneMinus())

/** Four bilinear taps, three quarters of an SSR texel out on both axes: together a tent over about three by three texels. */
const TAPS = [
  [-0.75, -0.75],
  [0.75, -0.75],
  [-0.75, 0.75],
  [0.75, 0.75],
] as const

/** How many SSR texels wider the blur grows per unit a reflected ray travels, and the widest it gets. */
const BLUR_PER_UNIT = 2.5
const BLUR_MAX = 6

/**
 * SSR's reflection, traced at a fraction of the screen (`scale`), brought up to it. Raw, its texels
 * show as blocks on the toys' reflections, and a texel that straddles Lim's silhouette bleeds the
 * floor's reflection over the jelly's edge, which ragged it mid-hop. Each tap counts only where it
 * lands on a reflective surface at the pixel's depth, so the blur never reaches across a silhouette,
 * and the reflection fades out over the taps that miss instead of stopping at a hard edge. As on a
 * glossy floor, the blur widens with how far the ray went (SSR's alpha): a toy's reflection is crisp
 * at its foot and soft further up, where its thin bright parts had shown as soft squares. The wider
 * taps read SSR's blurred mips, which it builds anyway, so a wide tap is an average and not a point.
 * The distance is read from a blurred mip too: read at the pixel, a miss next to a hit kept one
 * texel's width and left the reflection a hard, stepped rim.
 */
function upsample(glass: TextureNode, marks: TextureNode, depth: TextureNode, camera: THREE.PerspectiveCamera, scale: number) {
  return Fn(() => {
    const at = uv()
    const near = reference('near', 'float', camera)
    const far = reference('far', 'float', camera)
    const z = (p: Node<'vec2'>) => perspectiveDepthToViewZ(depth.sample(p).level(float(0)).r, near, far)
    // Most pixels (sky, jelly, matte toys) cannot reflect. Skip all
    // fourteen dependent reads there. Explicit mip levels inside the
    // branch avoid implicit derivatives across a silhouette.
    const reflection = vec3(0).toVar()
    If(shine(marks).greaterThan(0), () => {
      const spread = glass.sample(at).level(float(2)).a.mul(BLUR_PER_UNIT).add(1).min(BLUR_MAX).toVar()
      const lod = spread.log2().toVar()
      const step = vec2(spread).div(vec2(textureSize(depth) as unknown as Node<'uvec2'>).mul(scale))
      const here = z(at).toVar()
      const sum = vec3(0).toVar()
      const weight = float(0).toVar()
      for (const [x, y] of TAPS) {
        const p = at.add(step.mul(vec2(x, y))).toVar()
        const reflects = shine(marks.sample(p).level(float(0))).greaterThan(0).select(float(1), float(0))
        const flush = float(1).sub(z(p).sub(here).abs().div(here.abs().mul(spread.mul(0.04)))).clamp(0, 1)
        const w = reflects.mul(flush).toVar()
        sum.addAssign(glass.sample(p).level(lod).rgb.mul(w))
        weight.addAssign(w)
      }
      reflection.assign(sum.div(weight.max(1e-4)).mul(weight.mul(0.25).smoothstep(0.25, 1)))
    })
    return reflection
  })() as unknown as Node<'vec3'>
}

/**
 * The motion a surface moved by, and in its third channel whether occlusion keeps off it. Light
 * scatters through Lim's jelly, so no occlusion darkens it: at full weight GTAO turned its coral
 * muddy. Nor does it darken an ink hull (`userData.ink`, the scenery's outline): a line a pixel or two
 * wide against the sky took GTAO's half-size texels as dashes.
 */
const motion = Fn(({ material }: NodeBuilder) =>
  vec4(velocity as unknown as Node<'vec2'>, material.userData.seeThrough === true || material.userData.ink === true ? 1 : 0, 1),
)() as unknown as Node<'vec4'>

export function createPost(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  { rung: first, temporal, mobile }: { rung: Rung; temporal: boolean; mobile: boolean },
): Post {
  const pipeline = new THREE.RenderPipeline(renderer)
  let owned: Disposable[] = []
  let rung = first
  let reusing = false
  const skipping = () => reusing

  let scenePass: ReturnType<typeof pass>
  const build = (r: Rung): Node<'vec4'> => {
    for (const n of owned) n.dispose()
    owned = []
    const screen = r !== 'lit'
    scenePass = pass(scene, camera, { samples: screen && temporal ? 0 : 4 })
    owned.push(scenePass)
    const color = scenePass.getTextureNode('output')
    let out: Node<'vec4'> = color
    if (screen) {
      // WebGPU allows 32 bytes of colour targets per pixel, and every target here costs 8.
      const surface = r === 'ssr'
      const targets = mrt({
        output,
        normal: solid(vec4(packNormalToRGB(normalView), 1)),
        ...(temporal ? { velocity: solid(motion) } : null),
        ...(surface ? { material: solid(reflectivity) } : null),
      })
      for (const name of ['normal', 'velocity', 'material']) {
        targets.setBlendMode(name, new THREE.BlendMode(THREE.MaterialBlending))
        targets.setClearColor(name, new THREE.Color(0, 0, 0), 0)
      }
      scenePass.setMRT(targets)
      scenePass.getTexture('normal').type = THREE.UnsignedByteType
      if (surface) scenePass.getTexture('material').type = THREE.UnsignedByteType
      const depth = scenePass.getTextureNode('depth')
      const normalTex = scenePass.getTextureNode('normal')
      const normal = sample((uv) => unpackRGBToNormal(normalTex.sample(uv)))
      const occlusion = skippable(ao(depth, normal, camera), skipping)
      occlusion.resolutionScale = 0.5
      occlusion.radius.value = 0.45
      occlusion.samples.value = mobile ? 8 : 12
      occlusion.useTemporalFiltering = temporal
      owned.push(occlusion)
      // At full strength GTAO dims whole curved bodies, not just their contact; the renders keep the colours bright.
      const clear = temporal ? scenePass.getTextureNode('velocity').b : float(0)
      out = vec4(color.rgb.mul(mix(float(1), occlusion.getTextureNode().r, float(0.3).mul(float(1).sub(clear)))), color.a)
      if (surface) {
        const marks = scenePass.getTextureNode('material')
        // Refined hits: unrefined, rays grazing Lim's base hit and missed row by row, hatching the floor under it.
        const reflect = skippable(ssr(color, depth, normal, { metalnessNode: shine(marks), roughnessNode: float(0.06), binaryRefine: true, camera }), skipping)
        reflect.resolutionScale = GLASS_SCALE
        reflect.maxDistance.value = 6
        // A ray from the floor just below Lim meets the underside of its base, which the camera never sees: it
        // passes behind the front of the jelly that hides it. Thinner, a surface let some of those rays through
        // and caught others, by where their steps fell, which hatched the reflection's top edge even refined.
        reflect.thickness.value = 0.12
        owned.push(reflect)
        // The reflection arrives already weighted by reflectivity, distance and angle (its alpha is the hit distance).
        // It is screened on, not added: the floor is already near white in display colours, and an added
        // reflection clips every channel there, leaving a white ghost instead of a tint.
        const glass = upsample(reflect.getTextureNode(), marks, depth, camera, GLASS_SCALE)
        out = vec4(out.rgb.add(glass.mul(vec3(out.a).sub(out.rgb).max(0))), out.a)
      }
    }
    if (screen && temporal) {
      const resolved = traa(out, scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera)
      // History gives way to the new frame by how far a pixel moved, and its clamp tightens with it. At three's
      // 128 pixels a hop barely moved the needle, and the jelly's thin line trailed a second copy of itself
      // down Lim's side at a laptop's density; at 24 a hop's frame is mostly its own, and a still one is not.
      resolved.maxVelocityLength = 24
      owned.push(resolved)
      // TRAA writes an opaque alpha, so the frame's own goes back on (the canvas is clear where the scene isn't).
      // Its colour is averaged over jittered frames and can outrun that alpha where the floor fades out; a
      // premultiplied pixel brighter than its alpha is invalid, and WebKit smears it along the row.
      out = vec4((resolved as unknown as Node<'vec4'>).rgb.min(vec3(color.a)), color.a)
    }
    return out
  }

  pipeline.outputNode = build(rung)
  return {
    get rung() {
      return rung
    },
    setRung(next) {
      if (next === rung) return
      rung = next
      pipeline.outputNode = build(next)
      pipeline.needsUpdate = true
    },
    async compile(object) {
      if (!object) return scenePass.compileAsync(renderer)
      const target = renderer.getRenderTarget()
      const targets = renderer.getMRT()
      renderer.setRenderTarget(scenePass.renderTarget)
      renderer.setMRT(scenePass.getMRT())
      try {
        await renderer.compileAsync(object, camera, scene)
      } finally {
        renderer.setRenderTarget(target)
        renderer.setMRT(targets)
      }
    },
    render(reuse = false) {
      reusing = reuse
      // A compile under way keeps the pass's target set on the renderer while it yields; the frame draws to the canvas.
      const target = renderer.getRenderTarget()
      const targets = renderer.getMRT()
      renderer.setRenderTarget(null)
      renderer.setMRT(null)
      pipeline.render()
      renderer.setRenderTarget(target)
      renderer.setMRT(targets)
    },
    dispose() {
      for (const n of owned) n.dispose()
      owned = []
      pipeline.dispose()
    },
  }
}
