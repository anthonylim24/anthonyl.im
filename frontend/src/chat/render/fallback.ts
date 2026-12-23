/**
 * Lim's stage on WebGL2, for a browser without WebGPU: the same meshes, light and body in one forward pass
 * with a sun shadow (`fallback.glsl`). The jelly is a skin of triangles bent by its soft body.
 */
import * as THREE from 'three'
import type { Vec3 } from '../../three/jelly'
import type { CharacterId } from '../body/shapes'
import { skinMesh } from '../body/mesh'
import { BASE } from '../body/lattice'
import { AT, FLOATS, FrameData, type Frame } from './frame'
import glsl from './fallback.glsl?raw'
import { QUALITY, type Painter } from './painter'
import { WORLDS } from './shaders'
import { KIND, isSurface, type Surface } from './surface'

const SHADE = 1024
const FACE = ['FACE_C', 'EYE', 'MOUTH', 'CHEEK', 'EYE_D', 'EYE_L', 'CHEEK_COL', 'GEL_COL'] as const

/** `#define`s that name the uniform block's fields, and the character's face as its own shader has it. */
function preamble(id: CharacterId) {
  const lines = [`#define BLOCK ${FLOATS / 4}`]
  for (const [k, at] of Object.entries(AT)) lines.push(`#define U_${k} U[${at / 4}]`)
  for (let i = 1; i < 4; i++) lines.push(`#define U_sunView${i} U[${AT.sunView / 4 + i}]`)
  for (const k of FACE) {
    const found = new RegExp(`const ${k} = (vec[34])f(\\([^)]*\\))`).exec(WORLDS[id])
    if (!found) throw new Error(`${id}.wgsl has no ${k}`)
    lines.push(`#define ${k === 'GEL_COL' ? 'GEL' : k} ${found[1]}${found[2]}`)
  }
  return lines.join('\n')
}

type Uniforms = Record<string, THREE.IUniform>
type Dressed = { mat: THREE.ShaderMaterial; from: Surface | null }

export async function createFallback(canvas: HTMLCanvasElement, id: CharacterId): Promise<Painter> {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
  gl.outputColorSpace = THREE.LinearSRGBColorSpace
  gl.autoClear = false
  const lead = preamble(id)
  const frame = new FrameData()
  const shade = new THREE.WebGLRenderTarget(SHADE, SHADE, { depthTexture: new THREE.DepthTexture(SHADE, SHADE, THREE.UnsignedIntType) })
  const block: THREE.IUniform = { value: frame.data }
  const shared: Uniforms = { U: block, shade: { value: shade.depthTexture } }

  const shader = (stage: string, defines: string[], own: Uniforms, more: THREE.ShaderMaterialParameters = {}) => {
    const code = (half: string) => [lead, `#define ${stage}`, `#define ${half}`, ...defines.map((d) => `#define ${d}`), glsl].join('\n')
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: { ...shared, front: { value: 0 }, ...own }, vertexShader: code('VERT'), fragmentShader: code('FRAG'), ...more,
    })
  }
  const v4 = (): THREE.IUniform<THREE.Vector4> => ({ value: new THREE.Vector4() })
  const cast = shader('S_CAST', [], { shade: { value: null } }, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 })

  /** One shader per surface, and another where the mesh it is on needs its own. */
  const dressed = new WeakMap<Surface, Map<string, Dressed>>()
  const made: THREE.ShaderMaterial[] = []
  function dress(s: Surface, mesh: THREE.Mesh) {
    const a = mesh.geometry.attributes
    const front = Boolean(mesh.userData.onTop)
    const key = `${front}|${'rest' in a}|${'iBase' in a}`
    let of = dressed.get(s)
    if (!of) dressed.set(s, (of = new Map()))
    let d = of.get(key)
    if (!d) {
      const kind = KIND[s.kind]
      const more = { side: s.side, transparent: s.transparent, depthWrite: !s.transparent, blending: s.adds ? THREE.AdditiveBlending : THREE.NormalBlending }
      const own = { base: v4(), second: v4(), made: v4(), kind: v4(), more: { value: s.more }, wind: v4() }
      const mat = s.kind === 'mini' ? shader('S_GEL', ['MINI', ...body], {})
        : s.transparent ? shader('S_CLEAR', [`KIND ${kind}`, ...('iBase' in a ? ['PLANTED'] : [])], own, more)
          : 'aCol' in a ? shader('S_SCENE', [], own, more)
            : shader('S_THING', [...('rest' in a ? ['HAS_REST'] : []), ...(s.kind === 'net' ? ['NET'] : [])], own, more)
      mat.uniforms.front.value = front ? 1 : 0
      of.set(key, (d = { mat, from: s }))
      made.push(mat)
      s.addEventListener('dispose', () => mat.dispose())
    }
    const u = d.mat.uniforms
    if (u.base) {
      const { color: c, second: e, wind } = s
      ;(u.base.value as THREE.Vector4).set(c.r, c.g, c.b, s.alpha.value)
      ;(u.second.value as THREE.Vector4).set(e.r, e.g, e.b, s.rough)
      ;(u.made.value as THREE.Vector4).set(s.gloss, s.wrap, s.gummy, s.glow)
      ;(u.kind.value as THREE.Vector4).set(0, 0, s.paint, s.lamp)
      if (wind) (u.wind.value as THREE.Vector4).set(wind.k.value, wind.out.value, wind.time.value, wind.look)
      else (u.wind.value as THREE.Vector4).set(0, 0, (block.value as Float32Array)[AT.jitter + 2], 0)
    }
    return d.mat
  }

  // Lim: every point of its skin at rest, and where the soft body has it now.
  const body = id === 'flan' ? ['CAP'] : id === 'moon' ? ['GLOWS'] : []
  const skin = skinMesh(id, 0.07)
  const count = skin.positions.length / 3
  const rest = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) rest.set([skin.positions[i * 3], skin.positions[i * 3 + 1] - BASE, skin.positions[i * 3 + 2], 0], i * 4)
  const geo = new THREE.BufferGeometry()
  const at = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', at)
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(skin.normals), 3).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('rest', new THREE.BufferAttribute(rest, 4))
  geo.setIndex(new THREE.BufferAttribute(skin.index, 1))
  const gel = shader('S_GEL', body, {})
  const lim = new THREE.Mesh(geo, gel)
  const back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader('S_BACK', [], {}, { depthWrite: false, depthTest: false }))
  back.renderOrder = -1e6
  lim.frustumCulled = back.frustumCulled = false
  const extra = new THREE.Group()
  extra.add(back, lim)

  const p: Vec3 = [0, 0, 0]
  const q: Vec3 = [0, 0, 0]
  function bend(f: Frame) {
    lim.visible = !f.hidden
    if (f.hidden) return
    const from = skin.positions
    const to = at.array as Float32Array
    for (let i = 0; i < to.length; i += 3) {
      p[0] = from[i]
      p[1] = from[i + 1]
      p[2] = from[i + 2]
      f.body.attach(p, q)
      to[i] = q[0]
      to[i + 1] = q[1]
      to[i + 2] = q[2]
    }
    at.needsUpdate = true
    geo.computeVertexNormals()
  }

  type Worn = { mesh: THREE.Mesh; was: THREE.Material | THREE.Material[]; casts: boolean }
  const worn: Worn[] = []
  /** Put the shaders on every mesh, run `fn`, and give the meshes their surfaces back. */
  function wearing(scene: THREE.Object3D, fn: () => void) {
    worn.length = 0
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const mesh = o as THREE.Mesh
      const was = mesh.material
      const list = Array.isArray(was) ? was : [was]
      if (!list.every(isSurface)) return
      worn.push({ mesh, was, casts: mesh.visible && list.some((s) => s.casts && s.kind !== 'scene') })
      mesh.frustumCulled = false
      mesh.material = Array.isArray(was) ? list.map((s) => dress(s, mesh)) : dress(list[0], mesh)
    })
    scene.add(extra)
    try {
      fn()
    } finally {
      scene.remove(extra)
      for (const w of worn) w.mesh.material = w.was
    }
  }

  const losers: ((reason: string) => void)[] = []
  let lost: string | null = null
  let gone = false
  const onLost = (e: Event) => {
    e.preventDefault()
    if (gone) return
    lost = 'webgl2: context lost'
    for (const fn of losers.splice(0)) fn(lost)
  }
  canvas.addEventListener('webglcontextlost', onLost)
  const eye = new THREE.PerspectiveCamera()

  return {
    kind: 'webgl',
    quality: QUALITY.mid,
    gpuMs: 0,
    async compile(scene) {
      wearing(scene, () => gl.compile(scene, eye))
    },
    async warm(group) {
      const scene = group instanceof THREE.Scene ? group : null
      if (scene) wearing(scene, () => gl.compile(scene, eye))
    },
    render(f) {
      if (gone || lost !== null) return
      const { x: w, y: h } = gl.getDrawingBufferSize(new THREE.Vector2())
      frame.write(f, { w, h, outW: w, outH: h }, [0, 0], 0, 0, 0)
      bend(f)
      f.scene.updateMatrixWorld()
      wearing(f.scene, () => {
        const seen: THREE.Mesh[] = []
        for (const { mesh, casts } of worn) {
          if (!casts && mesh.visible) {
            // Only its own draw is off: what hangs from it may still cast.
            mesh.layers.disable(0)
            seen.push(mesh)
          }
        }
        back.visible = false
        f.scene.overrideMaterial = cast
        gl.setRenderTarget(shade)
        gl.clear()
        gl.render(f.scene, f.camera)
        f.scene.overrideMaterial = null
        gl.setRenderTarget(null)
        for (const mesh of seen) mesh.layers.enable(0)
        back.visible = true
        gl.clear()
        gl.render(f.scene, f.camera)
      })
    },
    resize(w, h, scale) {
      gl.setPixelRatio(1)
      gl.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), false)
    },
    cut() {},
    idle: () => Promise.resolve(),
    onLost(fn) {
      if (lost !== null) fn(lost)
      else losers.push(fn)
    },
    dispose() {
      gone = true
      canvas.removeEventListener('webglcontextlost', onLost)
      for (const m of [...made, cast, gel, back.material as THREE.Material]) m.dispose()
      geo.dispose()
      back.geometry.dispose()
      shade.dispose()
      gl.dispose()
      gl.forceContextLoss()
    },
  }
}
