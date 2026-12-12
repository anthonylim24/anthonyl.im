/**
 * The breath bloom as wet paint: a small simulation on the GPU (WebGPU
 * compute; 256² half-float cells over the main bloom, three ping-ponged
 * textures per side).
 *
 * Each cell holds water and the pigment suspended in it, and the pigment
 * already dried into the paper. The wet area itself is not simulated: it is
 * the bloom's analytic edge at the current breath (the same function the
 * composite draws), so the bloom spreads and settles exactly with the engine.
 * Inside it:
 *
 * - Water rises toward a dome where the breath brushes it in and evaporates
 *   from the edge inward as the breath settles.
 * - Pigment rides a flow: outward with the spreading front, outward toward the
 *   drying edge (the capillary flow that makes a coffee ring), and round a
 *   slow divergence-free swirl (a stream function sampled at cell corners)
 *   that feathers it without bunching it into lines. Transport is upwind and
 *   conservative: what leaves one cell lands in its neighbour.
 * - A face between two cells closes when either side is dry or outside the
 *   wet area, so pigment carried to the edge stops there and piles up (edge
 *   pinning, the dark drying rim).
 * - Suspended pigment settles into the paper, fast where the water is thin
 *   and all at once where it dries. Re-wetting lifts a little back out, which
 *   the next breath carries to its new edge (back-runs).
 * - Pigment is dropped into the wet middle while the breath comes in
 *   (wet-in-wet). The paper keeps the bloom's resting stain, as far as an
 *   exhale settles; what a breath adds or lifts evens out within that
 *   breath, and what it carried past the resting stain dries lighter, so the
 *   painted area fills and empties with the breath and never builds up.
 * - The grid is coarser than a crisp edge, so each cell also keeps its
 *   reach: the least edge distance it has been wet at lately (the edge
 *   distance is smooth, so its contour can be read between cells). The
 *   composite draws the stain's outer edge and its tide line from that
 *   contour at full resolution, not from the cells.
 *
 * WebGL2 and reduced motion keep the analytic bloom; this module is only built
 * on WebGPU.
 */
import * as THREE from 'three/webgpu'
import { Fn, clamp, exp, float, floor, instanceIndex, int, ivec2, length, max, min, mix, smoothstep, step, texture, textureLoad, textureStore, uint, uniform, vec2, vec4 } from 'three/tsl'
import type { Node } from 'three/webgpu'

type F = Node<'float'>
type V2 = Node<'vec2'>
type V4 = Node<'vec4'>

/** Cells per side. */
export const SIM_N = 256
/** The grid spans ±K bloom radii around the bloom's centre (the widest breath's wobbliest edge reaches about 1.51). */
export const SIM_K = 1.56

export type BloomSimSpec = {
  /** A point in bloom units (1 = the bloom's resting radius) to the scene's screen space. */
  toScreen: (q: V2) => V2
  /** The bloom's edge distance at a screen point (below 1 inside). */
  edge: (p: V2) => F
  /** A stream function at a screen point (about 0…1): the water swirls along its contours. */
  swirl: (p: V2) => F
  /** The fine height of the sheet, from cotton valleys (0) to peaks (1). */
  tooth: (p: V2) => F
  /** The resting stain's pigment at a screen point (mass, glaze), to start the paper from. */
  seed: (p: V2) => V2
  /** The resting stain's edge distance at a screen point (below 1 inside). */
  restEdge: (p: V2) => F
  /** The bloom's current radius over its resting one (follows the breath). */
  spread: F
  /** The bloom's current centre on the grid (bloom units; it rises off the grid's centre as a tall bloom grows). */
  centre: V2
}

export type BloomDrive = {
  /** Seconds since the last step. */
  dt: number
  /** How fast the bloom is spreading (its radius's relative growth per second, 0 when not). */
  grow: number
  /** 0…1: how wet the wash is (high while the breath comes in, falling as it settles). */
  wet: number
  /** Pigment dropped in this step. */
  inject: number
}

export type BloomSim = {
  /** The wet layer at a point in bloom units: water, suspended mass, suspended glaze. */
  wet: (q: V2) => V4
  /** The dried layer: mass, glaze, and the resting stain's mass and glaze (read smooth, so a line a cell wide doesn't step along the cells). */
  dry: (q: V2) => V4
  /** The dried layer averaged over a few cells round a point. */
  dryAround: (q: V2) => V4
  /** The least edge distance the paper here has been wet at lately (below about 0.985 it has been wet; smooth between cells). */
  reach: (q: V2) => F
  /** One cell, in bloom units. */
  cell: number
  step(drive: BloomDrive): void
  /** Start over from the analytic bloom. */
  reset(): void
  dispose(): void
}

const N = SIM_N
const CELL = (2 * SIM_K) / N
/** Stream-function scale: swirls of about 0.07 bloom radii a second. */
const SWIRL = 0.02
/** Pigment the brushed-in water carries, per unit of water. */
const CARRY = 0.34
/** How fast re-wetting lifts dried pigment back into the water (per second, fully wet). */
const LIFT = 0.2
/** Seconds for a breath's stain to even out toward the resting one: most of it is gone before the next breath. */
const REST_S = 2.2
/** The stain's outer edge draws back to the resting one a little slower, so the paint there fades before its edge moves. */
const REACH_S = 2.6
/** Paint carried past the resting stain dries this much lighter. */
const THIN = 0.35
/** Longest step the transport takes (slower devices run the paint in slow motion). */
const MAX_DT = 1 / 30
/**
 * Where successive breaths drop their mass and glaze (bloom units, y down):
 * beside the cat, where the wash shows, and never behind its head.
 */
const DROPS: [number, number, number, number][] = [
  [-0.72, -0.1, 0.7, -0.28],
  [0.72, 0.06, -0.66, -0.3],
  [-0.68, 0.22, 0.64, 0.24],
  [0.62, -0.36, -0.72, 0.02],
  [0.7, 0.26, -0.62, 0.3],
]

const field = () => {
  const t = new THREE.StorageTexture(N, N)
  t.type = THREE.HalfFloatType
  t.format = THREE.RGBAFormat
  t.colorSpace = THREE.NoColorSpace
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.generateMipmaps = false
  return t
}

export function createBloomSim(renderer: THREE.WebGPURenderer, spec: BloomSimSpec): BloomSim {
  // Two sides, each a wet layer (water, mass, glaze, wet-area mask), a dried
  // one (mass, glaze, resting mass, resting glaze) and the reach (reach, the
  // resting stain's edge distance).
  const sides = [
    { wet: field(), dry: field(), reach: field() },
    { wet: field(), dry: field(), reach: field() },
  ]
  const uDt = uniform(0)
  const uGrow = uniform(0)
  const uWet = uniform(1)
  const uInject = uniform(0)
  /** Where this breath's pigment drops in (bloom units): mass core xy, glaze core zw. */
  const uCores = uniform(new THREE.Vector4(-0.2, -0.1, 0.25, 0.2))

  const cellQ = (x: F, y: F) => vec2(x, y).add(0.5).mul(CELL).sub(SIM_K)
  /** The wet area, from the bloom's edge distance: 1 inside. */
  const inside = (e: F) => float(1).sub(smoothstep(0.97, 1.0, e))
  /** Water the breath brushes in: a dome, deepest in the middle, scaled by how wet the wash is. */
  const dome = (e: F, m: F) => {
    const r = e.min(1)
    return m.mul(uWet).mul(float(1).sub(r.mul(r)).mul(0.75).add(0.25))
  }

  const coords = () => {
    const x = int(instanceIndex.mod(uint(N)))
    const y = int(instanceIndex.div(uint(N)))
    return { x, y }
  }

  const seedKernel = (side: (typeof sides)[number]) =>
    Fn(() => {
      const { x, y } = coords()
      const p = spec.toScreen(cellQ(float(x), float(y)))
      const e = spec.edge(p)
      const rest = spec.restEdge(p)
      const m = inside(e)
      const s = spec.seed(p)
      textureStore(side.wet, ivec2(x, y), vec4(dome(e, m), 0, 0, m)).toWriteOnly()
      textureStore(side.dry, ivec2(x, y), vec4(s.x, s.y, s.x, s.y)).toWriteOnly()
      textureStore(side.reach, ivec2(x, y), vec4(min(e, rest), rest, 0, 0)).toWriteOnly()
    })().compute(N * N)

  /** Outward velocity at a point in bloom units (bloom units per second). */
  const outward = (q0: V2): V2 => {
    const q = q0.sub(spec.centre)
    const r = length(q)
    const rel = r.div(spec.spread)
    // The front carries the paint with it; the drying edge pulls water (and
    // pigment) outward to replace what evaporates there, harder as it dries
    // and hardest near the edge. (Speed rising evenly from the middle thins
    // the wash evenly: a ramp that started partway out would leave a pale
    // ring where it began.)
    const capillary = rel.min(1).mul(0.04).add(smoothstep(0.8, 1.0, rel).mul(0.16)).mul(float(1).sub(uWet).add(0.4))
    return q.div(max(r, 1e-3)).mul(uGrow.mul(r).add(capillary)) as V2
  }
  /** The swirl's stream function at a point in bloom units (its curl is the velocity). */
  const psi = (q: V2) => spec.swirl(spec.toScreen(q)).mul(SWIRL)

  const stepKernel = (src: (typeof sides)[number], dst: (typeof sides)[number]) =>
    Fn(() => {
      const { x, y } = coords()
      const at = (dx: number, dy: number) => ivec2(int(clamp(float(x).add(dx), 0, N - 1)), int(clamp(float(y).add(dy), 0, N - 1)))
      const s = textureLoad(src.wet, at(0, 0)).toVar()
      const d = textureLoad(src.dry, at(0, 0)).toVar()
      const q = cellQ(float(x), float(y))
      const p = spec.toScreen(q)
      const dt = uDt

      // Transport across the four faces. Both cells of a face compute the same
      // flux from the same inputs (last step's masks and water), so pigment
      // is conserved.
      // Diffuse .05 per 60 Hz tick in deep water. Scale with elapsed
      // time even at 90 Hz and on longer steps (dt <= 1/30).
      const diff = dt.mul(3)
      // Leave room for diffusion in the quarter-cell export budget.
      const limit = min(float(0.2), float(0.25).sub(diff))
      let outM: F = float(0)
      let outG: F = float(0)
      // The stream function at the cell's corners gives each face its swirl
      // flux exactly (what leaves through one face's corners enters the next).
      const h2 = CELL * 0.5
      const corner = {
        pp: psi(q.add(vec2(h2, h2))),
        pm: psi(q.add(vec2(h2, -h2))),
        mp: psi(q.add(vec2(-h2, h2))),
        mm: psi(q.add(vec2(-h2, -h2))),
      }
      const faces: [number, number, F][] = [
        [1, 0, corner.pp.sub(corner.pm)],
        [-1, 0, corner.mm.sub(corner.mp)],
        [0, 1, corner.mp.sub(corner.pp)],
        [0, -1, corner.pm.sub(corner.mm)],
      ]
      for (const [dx, dy, swirl] of faces) {
        const n = textureLoad(src.wet, at(dx, dy))
        const v = outward(q.add(vec2(dx * h2, dy * h2)))
        const un = (dx !== 0 ? v.x.mul(dx) : v.y.mul(dy)).add(swirl.div(CELL)).mul(dt).div(CELL)
        const open = step(0.5, min(s.w, n.w)).mul(step(0.02, min(s.x, n.x)))
        const u = clamp(un, limit.negate(), limit).mul(open)
        const k = diff.mul(open).mul(min(s.x, n.x).mul(2).clamp(0, 1))
        const leaving = max(u, 0).add(k)
        const entering = min(u, 0).sub(k)
        outM = outM.add(leaving.mul(s.y).add(entering.mul(n.y)))
        outG = outG.add(leaving.mul(s.z).add(entering.mul(n.z)))
      }
      const e = spec.edge(p)
      const mask = inside(e)
      let m: F = s.y.sub(outM)
      let g: F = s.z.sub(outG)

      // Water: brushed in fast, carrying a little pigment with it, and
      // evaporating slowly (thin edges first).
      const target = dome(e, mask)
      const rate = mix(float(0.7), float(6), step(s.x, target))
      const h = s.x.add(target.sub(s.x).mul(float(1).sub(exp(rate.negate().mul(dt)))))
      m = m.add(h.sub(s.x).max(0).mul(CARRY))

      // Pigment dropped into the wet wash while the breath comes in.
      const core = (c: V2, r: number) => {
        const offset = q.sub(spec.centre).sub(c)
        return exp(offset.dot(offset).div(-r * r))
      }
      m = m.add(uInject.mul(core(uCores.xy, 0.2)).mul(mask))
      g = g.add(uInject.mul(0.7).mul(core(uCores.zw, 0.17)).mul(mask))

      // Settling into the paper, and lifting back out where it is re-wetted.
      const wetness = clamp(h.div(0.5), 0, 1)
      const dried = step(h, 0.02)
      const settle = max(float(1).sub(exp(float(0.15).add(float(1).sub(wetness).pow(2).mul(1.5)).negate().mul(dt))), dried)
      const lift = float(1).sub(exp(wetness.mul(LIFT).negate().mul(dt))).mul(step(0.2, h))
      // Heavy pigment catches in the actual paper valleys. The lighter
      // glaze travels farther. Both layers fully deposit as the cell dries.
      const valley = float(1).sub(spec.tooth(p))
      const depM = m.mul(settle.mul(valley.mul(1.5).add(0.5)).min(1).max(dried))
      const depG = g.mul(settle)
      const upM = d.x.mul(lift).mul(float(1).sub(valley.mul(0.45)))
      const upG = d.y.mul(lift)
      m = m.sub(depM).add(upM).max(0)
      g = g.sub(depG).add(upG).max(0)
      // The paper keeps its resting stain (z, w); what a breath adds above
      // it, or lifts below it, evens out within the breath. Past the resting
      // stain the water ran thin, so the paint dries lighter there.
      const r = textureLoad(src.reach, at(0, 0))
      const thin = float(1).sub(smoothstep(0.97, 1.1, r.y).mul(THIN))
      const relax = exp(dt.div(-REST_S))
      const dm = mix(d.z, d.x.add(depM.mul(thin)).sub(upM), relax).max(0)
      const dg = mix(d.w, d.y.add(depG.mul(thin)).sub(upG), relax).max(0)
      // The reach draws back to the resting stain's edge.
      const reach = min(e, mix(r.y, r.x, exp(dt.div(-REACH_S))))

      // The outermost cells stay clean: the composite clamps to them past the grid.
      const keep = step(1, float(x)).mul(step(float(x), N - 2)).mul(step(1, float(y))).mul(step(float(y), N - 2))
      textureStore(dst.wet, ivec2(x, y), vec4(h, m.mul(keep), g.mul(keep), mask)).toWriteOnly()
      textureStore(dst.dry, ivec2(x, y), vec4(dm.mul(keep), dg.mul(keep), d.z, d.w)).toWriteOnly()
      textureStore(dst.reach, ivec2(x, y), vec4(reach, r.y, 0, 0)).toWriteOnly()
    })().compute(N * N)

  const seeds = [seedKernel(sides[0])]
  const steps = [stepKernel(sides[0], sides[1]), stepKernel(sides[1], sides[0])]
  // The composite reads whichever side was written last.
  const wetTex = texture(sides[0].wet)
  const dryTex = texture(sides[0].dry)
  const reachTex = texture(sides[0].reach)
  let current = 0
  let breaths = 0
  let growing = false
  const show = () => {
    wetTex.value = sides[current].wet
    dryTex.value = sides[current].dry
    reachTex.value = sides[current].reach
  }
  const toUV = (q: V2) => q.div(2 * SIM_K).add(0.5)
  /**
   * A cubic B-spline read of a field from four bilinear taps (GPU Gems 2,
   * ch. 20): smooth across cells, where a bilinear read creases along them.
   */
  const smooth = (tex: typeof dryTex, q: V2): V4 => {
    const t = toUV(q).mul(N).sub(0.5)
    const i = floor(t)
    const f = t.sub(i)
    const g = f.oneMinus()
    const w0 = g.mul(g).mul(g).div(6)
    const w1 = f.mul(f).mul(f.mul(3).sub(6)).add(4).div(6)
    const w2 = g.mul(g).mul(g.mul(3).sub(6)).add(4).div(6)
    const w3 = f.mul(f).mul(f).div(6)
    const s0 = w0.add(w1)
    const s1 = w2.add(w3)
    const t0 = i.sub(0.5).add(w1.div(s0)).div(N)
    const t1 = i.add(1.5).add(w3.div(s1)).div(N)
    const at = (u: V2) => tex.sample(u) as unknown as V4
    return at(t0).mul(s0.x.mul(s0.y))
      .add(at(vec2(t1.x, t0.y)).mul(s1.x.mul(s0.y)))
      .add(at(vec2(t0.x, t1.y)).mul(s0.x.mul(s1.y)))
      .add(at(t1).mul(s1.x.mul(s1.y))) as V4
  }
  const o = CELL * 2.5

  return {
    wet: (q) => wetTex.sample(toUV(q)) as unknown as V4,
    dry: (q) => smooth(dryTex, q),
    dryAround: (q) =>
      dryTex.sample(toUV(q.add(vec2(o, o)))).add(dryTex.sample(toUV(q.add(vec2(o, -o))))).add(dryTex.sample(toUV(q.add(vec2(-o, o))))).add(dryTex.sample(toUV(q.add(vec2(-o, -o))))).mul(0.25) as unknown as V4,
    reach: (q) => reachTex.sample(toUV(q)).x as unknown as F,
    cell: CELL,
    step({ dt, grow, wet, inject }) {
      // Each new breath drops its pigment somewhere a little different, in
      // the ring that shows round the cat (never straight below it).
      if (inject > 0 && !growing) {
        breaths++
        uCores.value.set(...DROPS[breaths % DROPS.length])
      }
      growing = inject > 0
      const n = Math.max(1, Math.round(dt * 60))
      uDt.value = Math.min(MAX_DT, dt / n)
      uGrow.value = grow
      uWet.value = wet
      uInject.value = inject / n
      for (let i = 0; i < n; i++) {
        renderer.compute(steps[current])
        current = 1 - current
      }
      show()
    },
    reset() {
      renderer.compute(seeds[0])
      current = 0
      show()
    },
    dispose() {
      for (const k of [...seeds, ...steps]) k.dispose()
      for (const s of sides) for (const t of Object.values(s)) t.dispose()
    },
  }
}
