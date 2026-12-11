// Cost of the ball pit's physics (`src/three/swarmHost.ts`, what the page's worker runs), with no browser in the
// way: N balls poured round Lim as the page pours them (N / 2 a second, 300 at least), stepped at 60 Hz in the
// page's pit on a 1280 × 800 desktop stage. Reports ms per step (the step plus writing every ball's instance)
// while they pour, the 2 s after and once settled; when they settle (fewer than 1% awake), counted from the
// pour's end; how many are awake 2 s after; and the heap's shape.
//
//   bun scripts/swarm-bench.ts [--counts 1200,5000,10000] [--seconds 10] [--hz 60] [--sway 1]
//   (--sway: Lim sways through the pit)
import { PitHost, type PitBody, type PitStep } from '../src/three/swarmHost'
import { capsuleCollider, torusCollider } from '../src/three/physics'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []))
const COUNTS = (args.counts ?? '1200,5000,10000').split(',').map(Number)
const SECONDS = Number(args.seconds ?? 10)
const DT = 1 / Number(args.hz ?? 60)
// The page's constants (limScene.ts): PIT_RATE, PIT_POUR_S, PIT_FULL_SIZE, PIT_BACK, PIT_FRONT; reach 4, topY 3.
const REACH = 4
const TOP_Y = 3

const lim: PitBody = { c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0] }
const colliders = [capsuleCollider([3.4, 0, -0.3], [3.4, 2.4, -0.3], 0.05), torusCollider([3, 2.3, 0], 0.3, 0.03)]
const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0)
const stat = (xs: number[]) => ({ median: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2) })
for (const n of COUNTS) {
  const host = new PitHost(Math.max(n, 1), 6)
  const rate = Math.max(300, n / 2)
  const pourS = n / rate
  const size = Math.min(1, Math.cbrt(3000 / n))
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
      lim.c[1] = 0.75 + Math.sin(at * 2.6) * 0.015
      lim.v[1] = Math.cos(at * 2.6) * 0.015 * 2.6
      lim.half[1] = 0.8 + Math.sin(at * 2.6) * 0.012
    }
    const step: PitStep = {
      dt: DT,
      world: { gravity: 16, floor: 0, minX: -(REACH + 0.6), maxX: REACH + 0.6, minZ: -2.6, maxZ: 1.6, top: TOP_Y + 1, lean: 0.6 },
      colliders,
      bodies: [lim],
      drop: { n: due - host.swarm.count, minX: -(REACH - 0.3), maxX: REACH - 0.3, y: TOP_Y + 0.2, minZ: -2.4, maxZ: 1.4, size },
      shocks: [],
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
  // The heap: its top within 1.2 of Lim's middle and further out, how many balls lie in front of Lim, and how many hang in the air.
  let near = 0
  let far = 0
  let front = 0
  for (let i = 0; i < s.count; i++) {
    const x = s.p[i * 3]
    const top = s.p[i * 3 + 1] + s.r[i]
    const z = s.p[i * 3 + 2]
    if (Math.abs(x) < 1.2) near = Math.max(near, top)
    else if (Math.abs(x) > 2.4) far = Math.max(far, top)
    if (z > 0.6 && Math.abs(x) < 0.6) front++
  }
  console.log(JSON.stringify({ n, pourS, pourMs: stat(pouring), settlingMs: stat(settling), settledMs: stat(settled), settleS, awake2s, awakeEnd: s.awake, heap: { nearTop: +near.toFixed(2), farTop: +far.toFixed(2), inFront: front } }))
}
