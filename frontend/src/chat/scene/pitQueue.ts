/**
 * The scene's side of the ball pit between worker steps: the pour still to drop, the shocks still to send and
 * what the last answer counted. `limScene.ts` reads and writes the fields; these functions keep the rules that
 * tie them to the simulation (`PitSim`), so a reset or a shock cannot leave them disagreeing with it.
 */
import type { PitFrame } from '../../three/swarmHost'
import type { PitSim } from './limPit'

export type PitQueue = {
  /** Balls still to drop, how many a second, and when the last dropped (wall time, so a slow frame rate does
   * not slow the pour). The simulation is handed `rate` as well and meters the pour at it against the
   * simulated time a step covers, so what a step could not afford arrives at the same rate as the rest. */
  pending: number
  rate: number
  droppedAt: number
  /** When the pit drains (its balls shrink away), in scene time. */
  drainAt: number
  /** Floor thumps for the next step, as (x, z, power, radius) runs of four. */
  shocks: number[]
  /** Balls in the last answer, how many of them were awake, and how many the step in flight drops. */
  count: number
  awake: number
  dropping: number
  /** A pour is on: balls have been handed to the simulation and some are still to come. */
  filling: boolean
  /** The last answer finished a pour: every ball asked for is in the pit. A fact of the answer, not of the
   * pit object, so a pit that drained and was poured again says it is here too. */
  arrived: boolean
  /** The buffer the last answer brought, to hand back with the next step. */
  frame: Float32Array | undefined
}

/**
 * The share of the impulse the balls gave a body that the body takes: they gathered it over `simS` seconds of
 * their own simulation, and the body has just moved `dt` of the scene's clock. The two agree at sixty frames a
 * second; where the frames are slow they do not, and handing a body the lot threw Lim out of his own pit.
 */
export const pushShare = (simS: number, dt: number) => (simS > 1e-6 ? Math.min(1, Math.max(0, dt) / simS) : 1)

/**
 * How fast a body went, for the gap the simulation is about to cover: no faster than it is going this instant
 * (`inst`), and no faster than it actually went from `was` to `now` over `gap` seconds. Written into `out`.
 *
 * The simulation holds the velocity it is handed for every substep of that gap, so an instant's reading of
 * Lim's breath caught at the top of its swell read as a body rising steadily for a whole second and shoved
 * the balls sitting on him aside, every message; measured in the page at a second a frame, that woke a few
 * dozen balls a message and a few hundred more through them, and the heap stirred itself back to 240 awake
 * every eight seconds. Over a gap long enough to matter a breath is as much down as up and comes to nothing,
 * while a hop still throws the balls off him. The instant's reading is the other half of it: a body can be
 * set down somewhere else outright (a pop, a merge, a toy going home), and a teleport is not a speed.
 */
export function bodySpeed(now: readonly number[], was: readonly number[] | undefined, inst: readonly number[], gap: number, out: number[]) {
  const mean = was && gap > 1e-4 ? [(now[0] - was[0]) / gap, (now[1] - was[1]) / gap, (now[2] - was[2]) / gap] : null
  const take = mean && Math.hypot(...mean) < Math.hypot(inst[0], inst[1], inst[2]) ? mean : inst
  out[0] = take[0]
  out[1] = take[1]
  out[2] = take[2]
  return out
}

/** Takes the simulation's last answer, if one came, into the queue. */
export function takePit(q: PitQueue, sim: PitSim): PitFrame | null {
  const got = sim.take()
  if (!got) return null
  q.frame = got.frame
  q.count = got.count
  q.awake = got.awake
  // What the step ran out of budget to pour is owed again, as though it had never been handed over, so the
  // next step may ask for the lot. Handed to one step instead, it was a slab of a thousand overlapping balls,
  // and pushing that apart is what made the step after it dearer still; the simulation, holding the pour to
  // `rate` against the time it covers, takes only that much of the debt whatever it is handed.
  const left = Math.max(0, q.dropping - got.poured)
  q.pending += left
  q.droppedAt -= left / q.rate
  q.dropping = 0
  // The answer that finished the pour, whether the pour was two seconds of falling balls or one message that
  // placed them all: the page says the pit is here.
  q.arrived = q.filling && !q.pending && got.count > 0
  if (q.arrived) q.filling = false
  if (!got.count) {
    // Drained: the shocks still queued were for balls that are gone (none were waiting on a step in flight).
    q.shocks.length = 0
    if (!q.pending) q.drainAt = Infinity
  }
  return got
}

/** How many balls the next step drops at `now` (wall time, s), or null when no step is due (one is in flight, or the pit is empty). */
export function dropPit(q: PitQueue, sim: PitSim, now: number): number | null {
  if (sim.busy || (!q.count && !q.pending)) return null
  const n = Math.min(q.pending, Math.floor((now - q.droppedAt) * q.rate))
  q.pending -= n
  q.droppedAt = q.pending ? q.droppedAt + n / q.rate : now
  q.dropping = n
  if (n > 0) q.filling = true
  return n
}

/**
 * How many balls a still stage (reduced motion) places, settled, in its next step, or null when it sends none:
 * one is in flight, or there is no pour waiting. A placed, drained or emptied pit sends nothing, since every
 * answer asks the stage for a render that would otherwise send the next step.
 */
export function placePit(q: PitQueue, sim: PitSim): number | null {
  if (sim.busy || !q.pending) return null
  const n = q.pending
  q.pending = 0
  q.dropping = n
  if (n > 0) q.filling = true
  return n
}

/** A thump at (x, z) for the next step; dropped while the pit has no ball to throw, so it never waits for the next pour. */
export function shockPit(q: PitQueue, x: number, z: number, power: number, radius: number) {
  if (q.count || q.dropping) q.shocks.push(x, z, power, radius)
}

/** Empties the pit at once: every ball, the pour still to come, any shock waiting and the drain. */
export function emptyPit(q: PitQueue, sim: PitSim | null) {
  sim?.reset()
  q.pending = 0
  q.count = 0
  q.awake = 0
  q.dropping = 0
  q.filling = false
  q.arrived = false
  q.shocks.length = 0
  q.drainAt = Infinity
}
