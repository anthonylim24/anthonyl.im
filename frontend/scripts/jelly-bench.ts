// bun scripts/jelly-bench.ts — compare the same two-second drop, without rendering.
import { Jelly } from '../src/three/jelly'
import { latticeRest } from '../src/chat/body/lattice'

const positions = latticeRest('mochi')
function drop(fixedElastic: boolean, hz: number, record: boolean) {
  const body = new Jelly(positions, {
    stiffness: 0.085, beta: 0.3, damping: 0.9, gravity: [0, -14, 0],
    floor: 0, friction: 0.45, maxStray: 0.34, fixedElastic,
  })
  body.upright = 0.08
  body.translate(0, 2.6, 0)
  body.kick(0.85, -2, 0)
  const heights: number[] = []
  const start = performance.now()
  for (let i = 1; i <= hz * 2; i++) {
    body.step(1 / hz)
    if (record && i % (hz / 30) === 0) {
      let top = -Infinity
      for (let j = 1; j < body.x.length; j += 3) top = Math.max(top, body.x[j])
      heights.push(top)
    }
  }
  return { heights, elapsed: performance.now() - start }
}

const modes = [false, true]
const samples: number[][] = [[], []]
for (let i = 0; i < 18; i++) {
  modes.forEach((fixed, k) => {
    const run = drop(fixed, 60, false)
    if (i >= 3) samples[k].push(run.elapsed)
  })
}
for (const [k, fixed] of modes.entries()) {
  const traces = [30, 60, 120].map((hz) => drop(fixed, hz, true).heights)
  const deviation = traces.map((trace) => Math.max(...trace.map((y, i) => Math.abs(y - traces[1][i]))))
  console.log({ fixed, medianMs: samples[k].sort((a, b) => a - b)[7], deviation })
}
