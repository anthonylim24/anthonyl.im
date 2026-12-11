/** The ball pit's worker: each `PitStep` in is stepped and answered with a `PitFrame`, its buffer moved, not copied; a `reset` empties the pit. */
import { PitHost, type PitStep } from './swarmHost'

let host: PitHost | null = null
self.onmessage = (e: MessageEvent<{ cap: number; colours: number } | { reset: true } | PitStep>) => {
  if ('cap' in e.data) {
    host = new PitHost(e.data.cap, e.data.colours)
    return
  }
  if ('reset' in e.data) {
    host?.swarm.clear()
    return
  }
  if (!host) return
  const out = host.step(e.data)
  ;(self as unknown as Worker).postMessage(out, [out.frame.buffer, out.push.buffer, out.hit.buffer, out.colliderHit.buffer])
}
