/**
 * The scene's side of the ball pit between worker steps: the pour still to drop, the shocks still to send and
 * what the last answer counted. `limScene.ts` reads and writes the fields; these functions keep the rules that
 * tie them to the simulation (`PitSim`), so a reset or a shock cannot leave them disagreeing with it.
 */
import type { PitFrame } from '../../three/swarmHost'
import type { PitSim } from './limPit'

export type PitQueue = {
  /** Balls still to drop, how many a second (wall time, so a slow frame rate does not slow the pour), and when the last dropped. */
  pending: number
  rate: number
  droppedAt: number
  /** When the pit drains (its balls shrink away), in scene time. */
  drainAt: number
  /** Floor thumps for the next step, as (x, z, power, radius) runs of four. */
  shocks: number[]
  /** Balls in the last answer, and how many of them were awake. */
  count: number
  awake: number
  /** The buffer the last answer brought, to hand back with the next step. */
  frame: Float32Array | undefined
}

/** Takes the simulation's last answer, if one came, into the queue. */
export function takePit(q: PitQueue, sim: PitSim): PitFrame | null {
  const got = sim.take()
  if (!got) return null
  q.frame = got.frame
  q.count = got.count
  q.awake = got.awake
  if (!got.count && !q.pending) q.drainAt = Infinity
  return got
}

/** How many balls the next step drops at `now` (wall time, s), or null when no step is due (one is in flight, or the pit is empty). */
export function dropPit(q: PitQueue, sim: PitSim, now: number): number | null {
  if (sim.busy || (!q.count && !q.pending)) return null
  const n = Math.min(q.pending, Math.floor((now - q.droppedAt) * q.rate))
  q.pending -= n
  q.droppedAt = q.pending ? q.droppedAt + n / q.rate : now
  return n
}

/** Empties the pit at once: every ball, the pour still to come, any shock waiting and the drain. */
export function emptyPit(q: PitQueue, sim: PitSim | null) {
  sim?.reset()
  q.pending = 0
  q.count = 0
  q.awake = 0
  q.shocks.length = 0
  q.drainAt = Infinity
}
