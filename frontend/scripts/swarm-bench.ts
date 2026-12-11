// Main-thread cost of the ball pit's physics (`src/three/swarm.ts`), with no browser in the way: N balls poured
// round Lim as the page's pit pours them, stepped at 60 Hz. Reports ms per step while they pour, while they
// settle, and once settled (Lim only breathing), how many are awake 2 s after the pour, and the heap's shape.
//
//   bun scripts/swarm-bench.ts [--counts 200,500,1000,1200,2000] [--seconds 9] [--pour 4] [--hz 60] [--sway 1]
//   (--pour: seconds the pour lasts, 4 is the page's 300 a second for 1,200; --hz: steps a second; --sway: Lim sways through the pit)
import { Swarm, type Mover, type SwarmWorld } from '../src/three/swarm'
import { capsuleCollider, torusCollider } from '../src/three/physics'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []))
const COUNTS = (args.counts ?? '200,500,1000,1200,2000').split(',').map(Number)
const SECONDS = Number(args.seconds ?? 9)
const POUR_S = Number(args.pour ?? 4)
const DT = 1 / Number(args.hz ?? 60)

const lim: Mover = { c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0], push: [0, 0, 0], hit: false }
// The page's `pitWorld` on a 1280 × 800 desktop stage.
const world: SwarmWorld = {
  gravity: 16, floor: 0, minX: -4, maxX: 4, minZ: -1.6, maxZ: 1.6, top: 4, lean: 0.6,
  colliders: [capsuleCollider([3.4, 0, -0.3], [3.4, 2.4, -0.3], 0.05), torusCollider([3, 2.3, 0], 0.3, 0.03)],
  movers: [lim],
}
const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0)
const stat = (xs: number[]) => ({ median: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2) })
for (const n of COUNTS) {
  const s = new Swarm(Math.max(n, 1))
  const pouring: number[] = []
  const settling: number[] = []
  const settled: number[] = []
  let awake2s = -1
  const frames = Math.round(SECONDS / DT)
  for (let f = 0; f < frames; f++) {
    const at = f * DT
    const due = Math.min(n, Math.round((n * (f + 1) * DT) / POUR_S))
    while (s.count < due) s.add((Math.random() - 0.5) * 3.6, 3.6 + Math.random() * 0.4, -0.8 + Math.random() * 2, (Math.random() - 0.5) * 1.5, -2, 0, 0.085 + Math.random() * 0.03)
    if (args.sway) {
      lim.c[0] = Math.sin(f / 40) * 1.6
      lim.v[0] = (Math.cos(f / 40) * 1.6 * 60) / 40
    } else {
      // A breath: Lim's middle rises and falls a few hundredths of a unit.
      lim.c[1] = 0.75 + Math.sin(at * 2.6) * 0.015
      lim.v[1] = Math.cos(at * 2.6) * 0.015 * 2.6
      lim.half[1] = 0.8 + Math.sin(at * 2.6) * 0.012
    }
    const t0 = performance.now()
    s.step(DT, world)
    const ms = performance.now() - t0
    if (at < POUR_S) pouring.push(ms)
    else if (at < POUR_S + 2) settling.push(ms)
    else settled.push(ms)
    if (awake2s < 0 && at >= POUR_S + 2) awake2s = s.awake
  }
  // The heap: its top within 1.2 of Lim's middle and further out, and how many balls lie in front of Lim.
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
  console.log(JSON.stringify({ n, pourMs: stat(pouring), settlingMs: stat(settling), settledMs: stat(settled), awake2s, awakeEnd: s.awake, heap: { nearTop: +near.toFixed(2), farTop: +far.toFixed(2), inFront: front } }))
}
