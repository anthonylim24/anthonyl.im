// Cost of the ball pit's physics (`src/three/swarmHost.ts`, what the page's worker runs), with no browser in the
// way: N balls poured round Lim as the page pours them (N / 2 a second, between 300 and 2,500), stepped at 60 Hz in the
// page's pit on a 1280 × 800 desktop stage, where the chat panel leaves the stage 2.08 units of reach either
// side of Lim. Reports ms per step (the step plus writing every ball's instance) while they pour, the 2 s after
// and once settled; when they settle (fewer than 1% awake), counted from the pour's end; how many are awake 2 s
// after; and the heap, as a height map over the pit floor: its peak, its 90th percentile, and how many balls
// end up over Lim's crown, which is what buries him.
//
//   bun scripts/swarm-bench.ts [--counts 1200,5000,10000] [--seconds 10] [--hz 60] [--sway 1] [--reach 2.08]
//   (--sway: Lim sways through the pit. --interactive 1 --hz 30 exercises recovery between display frames.)
import { PitHost, type PitBody, type PitStep } from '../src/three/swarmHost'
import { pitBallSize, pitFill } from '../src/three/pitLayout'
import { capsuleCollider, torusCollider } from '../src/three/physics'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []))
const COUNTS = (args.counts ?? '1200,5000,10000').split(',').map(Number)
const SECONDS = Number(args.seconds ?? 10)
const DT = 1 / Number(args.hz ?? 60)
// The page's constants (limScene.ts): PIT_RATE, PIT_POUR_S, PIT_BACK, PIT_FRONT; reach and topY as
// `layout` works them out at 1280 × 800. Lim's crown stands at 1.61.
const REACH = Number(args.reach ?? 2.08)
const TOP_Y = 3.885
const LIM_TOP = 1.61

const lim: PitBody = { c: [0, 0.81, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0] }
const colliders = [capsuleCollider([3.4, 0, -0.3], [3.4, 2.4, -0.3], 0.05), torusCollider([3, 2.3, 0], 0.3, 0.03)]
const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0)
const stat = (xs: number[]) => ({ median: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2) })
for (const n of COUNTS) {
  // Replay the same pour across revisions. The benchmark runs in its own process.
  let seed = Number(args.seed ?? 42)
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const host = new PitHost(Math.max(n, 1), 6)
  const rate = Math.max(300, Math.min(2500, n / 2))
  const pourS = n / rate
  // The pit floor is the ellipse the walls frame, which is what the page sizes a pour to fill.
  const size = pitBallSize(n, (Math.PI * 2 * (REACH + 0.6) * 4.2) / 4, pitFill(n, 12000))
  const pouring: number[] = []
  const settling: number[] = []
  const settled: number[] = []
  let awake2s = -1
  let settleS = -1
  let frame: Float32Array | undefined
  const frames = Math.round(SECONDS / DT)
  for (let f = 0; f < frames; f++) {
    const at = f * DT
    const due = Math.min(n, Math.round(rate * (f + 1) * DT))
    if (args.sway) {
      lim.c[0] = Math.sin(f / 40) * 1.6
      lim.v[0] = (Math.cos(f / 40) * 1.6 * 60) / 40
    } else {
      // A breath: Lim's middle rises and falls a few hundredths of a unit.
      lim.c[1] = 0.81 + Math.sin(at * 2.6) * 0.015
      lim.v[1] = Math.cos(at * 2.6) * 0.015 * 2.6
      lim.half[1] = 0.8 + Math.sin(at * 2.6) * 0.012
    }
    const step: PitStep = {
      dt: DT,
      interactive: args.interactive === '1',
      world: { gravity: 16, floor: 0, minX: -(REACH + 0.6), maxX: REACH + 0.6, minZ: -2.6, maxZ: 1.6, top: TOP_Y + 1, lean: 0.4 },
      colliders,
      bodies: [lim],
      drop: { n: due - host.swarm.count, rate, keep: n, minX: -(REACH - 0.3), maxX: REACH - 0.3, y: TOP_Y + 0.2, minZ: -2.4, maxZ: 0.85, size },
      shocks: [],
      eye: [0, 1.6, 7],
      shrink: 1,
      frame,
    }
    const out = host.step(step)
    frame = out.frame
    if (at < pourS) pouring.push(out.ms)
    else if (at < pourS + 2) settling.push(out.ms)
    else settled.push(out.ms)
    if (awake2s < 0 && at >= pourS + 2) awake2s = out.awake
    if (settleS < 0 && at >= pourS && out.awake < n * 0.01) settleS = +(at - pourS).toFixed(2)
  }
  const s = host.swarm
  if (SECONDS >= pourS + DT && s.count !== n) throw new Error(`Expected ${n} balls, got ${s.count}`)
  // The heap as a height map over the pit floor, in cells a tenth of a unit across.
  const cell = 0.1
  const nz = Math.ceil(4.2 / cell) + 1
  const top = new Float32Array((Math.ceil((2 * (REACH + 0.6)) / cell) + 1) * nz)
  let overLim = 0
  for (let i = 0; i < s.count; i++) {
    const x = s.p[i * 3]
    const y = s.p[i * 3 + 1] + s.r[i]
    const z = s.p[i * 3 + 2]
    const at = Math.max(0, Math.floor((x + REACH + 0.6) / cell)) * nz + Math.max(0, Math.floor((z + 2.6) / cell))
    if (at < top.length && y > top[at]) top[at] = y
    if (Math.abs(x) < 0.62 && Math.abs(z) < 0.57 && y > LIM_TOP) overLim++
  }
  // Independent of the solver's own grid, after the timed section.
  // Sliding along x limits how many pairs need a full distance check.
  const ids = Array.from({ length: s.count }, (_, i) => i).sort((a, b) => s.p[a * 3] - s.p[b * 3])
  const biggest = s.r.reduce((a, b) => Math.max(a, b), 0)
  const overlaps = []
  for (let a = 0; a < ids.length; a++) {
    const i = ids[a]
    for (let b = a + 1; b < ids.length; b++) {
      const j = ids[b]
      const dx = s.p[j * 3] - s.p[i * 3]
      if (dx > s.r[i] + biggest) break
      const dy = s.p[j * 3 + 1] - s.p[i * 3 + 1]
      const dz = s.p[j * 3 + 2] - s.p[i * 3 + 2]
      const penetration = s.r[i] + s.r[j] - Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (penetration > 0) overlaps.push(penetration / Math.min(s.r[i], s.r[j]))
    }
  }
  const contacts = {
    pairs: overlaps.length,
    mean: +(overlaps.reduce((a, b) => a + b, 0) / Math.max(1, overlaps.length)).toFixed(4),
    p95: +pct(overlaps, 0.95).toFixed(4),
    deep: overlaps.filter(x => x > 0.25).length,
  }
  const used = [...top].filter((h) => h > 0)
  const heap = { peak: +pct(used, 1).toFixed(2), p90: +pct(used, 0.9).toFixed(2), median: +pct(used, 0.5).toFixed(2), overLim }
  console.log(JSON.stringify({ n, pourS, size: +size.toFixed(3), pourMs: stat(pouring), settlingMs: stat(settling), settledMs: stat(settled), settleS, awake2s, awakeEnd: s.awake, heap, contacts }))
}
