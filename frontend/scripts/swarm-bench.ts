// Main-thread cost of the ball pit's physics (`src/three/swarm.ts`), with no browser in the way:
// N balls poured over the stage, stepped at 60 Hz; ms per step while they fall and pile up, and once settled.
//
//   bun scripts/swarm-bench.ts [--counts 50,200,500,1000,2000] [--seconds 6] [--calm 1]  (--calm: Lim stands still)
import { Swarm, type Mover, type SwarmWorld } from '../src/three/swarm'
import { capsuleCollider, torusCollider } from '../src/three/physics'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []))
const COUNTS = (args.counts ?? '50,200,500,1000,2000').split(',').map(Number)
const SECONDS = Number(args.seconds ?? 6)

const lim: Mover = { c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0], push: [0, 0, 0], hit: false }
const world: SwarmWorld = {
  gravity: 16, floor: 0, minX: -3.2, maxX: 3.2, minZ: -0.6, maxZ: 0.55, top: 4,
  colliders: [capsuleCollider([2.6, 0, -0.3], [2.6, 2.4, -0.3], 0.05), torusCollider([2.2, 2.3, 0], 0.3, 0.03)],
  movers: [lim],
}
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
for (const n of COUNTS) {
  const s = new Swarm(Math.max(n, 1))
  const falling: number[] = []
  const settled: number[] = []
  const frames = Math.round(SECONDS * 60)
  for (let f = 0; f < frames; f++) {
    // Poured over the first second and a half, as the ball pit does.
    const due = Math.min(n, Math.round((n * (f + 1)) / 90))
    while (s.count < due) s.add((Math.random() - 0.5) * 5, 3.6 + Math.random() * 0.4, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 2, -2, 0, 0.09 + Math.random() * 0.03)
    // Lim sways through the pit the whole time.
    if (!args.calm) lim.c[0] = Math.sin(f / 40) * 1.6
    if (!args.calm) lim.v[0] = (Math.cos(f / 40) * 1.6 * 60) / 40
    const t0 = performance.now()
    s.step(1 / 60, world)
    const ms = performance.now() - t0
    ;(f < frames / 2 ? falling : settled).push(ms)
  }
  console.log(JSON.stringify({ n, fallingMs: { median: +pct(falling, 0.5).toFixed(2), p95: +pct(falling, 0.95).toFixed(2) }, settledMs: { median: +pct(settled, 0.5).toFixed(2), p95: +pct(settled, 0.95).toFixed(2) }, awakeAtEnd: s.awake }))
}
