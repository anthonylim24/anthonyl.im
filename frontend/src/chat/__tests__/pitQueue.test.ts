import { afterEach, describe, expect, it, vi } from 'vitest'
import { startPit, type PitSim } from '../scene/limPit'
import { dropPit, emptyPit, placePit, pushShare, shockPit, takePit, type PitQueue } from '../scene/pitQueue'
import { PitHost, type PitFrame, type PitStep } from '../../three/swarmHost'

/** The ball pit's worker, answering only when the test says the message has come back. */
class FakeWorker {
  static last: FakeWorker | null = null
  onmessage: ((e: MessageEvent<PitFrame>) => void) | null = null
  onerror: (() => void) | null = null
  private host: PitHost | null = null
  private answers: PitFrame[] = []
  constructor() {
    FakeWorker.last = this
  }
  postMessage(data: { cap: number; colours: number } | { reset: true } | PitStep) {
    if ('cap' in data) this.host = new PitHost(data.cap, data.colours)
    else if ('reset' in data) this.host!.swarm.clear()
    else this.answers.push(this.host!.step(data))
  }
  /** Every answer the worker has sent arrives. */
  deliver() {
    for (const data of this.answers.splice(0)) this.onmessage?.({ data } as MessageEvent<PitFrame>)
  }
  terminate() {}
}

const queue = (): PitQueue => ({ pending: 0, rate: 1, droppedAt: 0, drainAt: Infinity, shocks: [], count: 0, awake: 0, dropping: 0, frame: undefined })

/** Pours `n` balls over the next tenth of a second, as the scene's `pour` does. */
const pour = (q: PitQueue, n: number, now: number) => {
  q.pending += n
  q.rate = n * 10
  q.droppedAt = now
  q.drainAt = 45
}

/** One frame of the scene's `stepPit`: take the last answer, then send the next step if one is due. */
const frame = (q: PitQueue, sim: PitSim, now: number, shrink = 1) => {
  takePit(q, sim)
  const n = dropPit(q, sim, now)
  if (n === null) return
  sim.send({
    dt: 1 / 60,
    world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
    colliders: [],
    bodies: [],
    drop: { n, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1 },
    shocks: q.shocks.splice(0),
    shrink,
    frame: q.frame,
  })
  q.frame = undefined
}

/** Runs frames for `seconds` from `now`, the worker (if any) answering each before the next; returns the time reached. */
const run = (q: PitQueue, sim: PitSim, now: number, seconds: number) => {
  for (let f = 0; f < seconds * 60; f++) {
    now += 1 / 60
    frame(q, sim, now)
    FakeWorker.last?.deliver()
  }
  return now
}

afterEach(() => {
  FakeWorker.last = null
  vi.unstubAllGlobals()
})

describe('emptying the ball pit', () => {
  it('takes every ball of a settled pit, so the next pour starts from nothing', () => {
    vi.stubGlobal('Worker', undefined)
    const sim = startPit(400, 6)
    const q = queue()
    pour(q, 200, 0)
    let now = run(q, sim, 0, 4)
    expect(q.count).toBe(200)
    emptyPit(q, sim)
    expect(q).toMatchObject({ count: 0, pending: 0, drainAt: Infinity })
    now = run(q, sim, now, 1)
    expect(q.count).toBe(0)
    pour(q, 5, now)
    run(q, sim, now, 1)
    expect(q.count).toBe(5)
  })

  it('stops a pour midway and drops the answer to the step still in flight', () => {
    vi.stubGlobal('Worker', FakeWorker)
    const sim = startPit(400, 6)
    const q = queue()
    pour(q, 300, 0)
    let now = run(q, sim, 0, 0.05)
    expect(q.count).toBeGreaterThan(0)
    expect(q.pending).toBeGreaterThan(0)
    // A step goes out, and the world is reset before its answer comes back.
    now += 1 / 60
    frame(q, sim, now)
    emptyPit(q, sim)
    FakeWorker.last!.deliver()
    // That answer holds the balls the reset took: nothing of it is shown.
    expect(takePit(q, sim)).toBeNull()
    expect(q.count).toBe(0)
    now = run(q, sim, now, 1)
    expect(q.count).toBe(0)
    expect(q.drainAt).toBe(Infinity)
    pour(q, 5, now)
    run(q, sim, now, 1)
    expect(q.count).toBe(5)
  })
})

describe('a step the pit could not afford', () => {
  it('owes again the balls it could not pour, so no step is ever handed a slab', () => {
    vi.stubGlobal('Worker', undefined)
    const sim = startPit(4000, 6)
    const q = queue()
    // Two seconds of a 600-a-second pour owed, and the whole of it handed to one step.
    q.rate = 600
    q.pending = 1200
    const n = dropPit(q, sim, 2)
    expect(n).toBe(1200)
    expect(q.pending).toBe(0)
    // That step runs on a machine where one small step costs a tenth of a second, so its half-second gap is
    // far over budget and it gets through only part of the pour.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100))
    sim.send({
      dt: 0.5,
      world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
      colliders: [],
      bodies: [],
      drop: { n: n!, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1 },
      shocks: [],
      shrink: 1,
    })
    const got = takePit(q, sim)!
    vi.restoreAllMocks()
    expect(got.poured).toBeGreaterThan(0)
    expect(got.poured).toBeLessThan(n!)
    expect(q.count).toBe(got.poured)
    // The rest is owed again, and due at once: the next step takes it at the pour's own rate, not in a slab.
    const left = n! - got.poured
    expect(q.pending).toBe(left)
    expect(dropPit(q, sim, 2)).toBe(left)
  })
})

describe('the impulse a body takes from the balls', () => {
  it('is the share of it the body\'s own clock covers', () => {
    // A frame and a message of the same length: the body takes the lot.
    expect(pushShare(1 / 60, 1 / 60)).toBe(1)
    // A message covering half a second of simulation, handed to a body that has moved a 24th of a second:
    // a twelfth of it. Handed the lot, the pit threw Lim out of itself on a slow renderer.
    expect(pushShare(0.5, 1 / 24)).toBeCloseTo(1 / 12, 5)
    // Never more than the lot, however long the frame, and nothing at all while the clock is stopped.
    expect(pushShare(1 / 60, 2)).toBe(1)
    expect(pushShare(0.5, 0)).toBe(0)
    // A message that covered no time at all (it could afford no step) has no impulse to share out.
    expect(pushShare(0, 1 / 60)).toBe(1)
  })
})

describe('shocks on the ball pit', () => {
  it('drops a shock while the pit has no ball, so the next pour does not jump', () => {
    vi.stubGlobal('Worker', undefined)
    const q = queue()
    shockPit(q, 0, 0, 7, 3)
    expect(q.shocks).toEqual([])
  })

  it('keeps a shock for balls a step in flight has poured, and sends it with the next step', () => {
    vi.stubGlobal('Worker', FakeWorker)
    const sim = startPit(400, 6)
    const q = queue()
    pour(q, 20, 0)
    frame(q, sim, 0.1)
    shockPit(q, 0, 0, 7, 3)
    expect(q.shocks).toHaveLength(4)
    FakeWorker.last!.deliver()
    frame(q, sim, 0.12)
    expect(q.count).toBe(20)
    expect(q.shocks).toEqual([])
  })

  it('forgets the shocks still queued once the pit reports it has drained', () => {
    vi.stubGlobal('Worker', undefined)
    const sim = startPit(400, 6)
    const q = queue()
    pour(q, 20, 0)
    const now = run(q, sim, 0, 1)
    // The step that drains the pit is answered; a thump lands before the scene takes the answer.
    frame(q, sim, now + 1 / 60, 0)
    shockPit(q, 0, 0, 7, 3)
    takePit(q, sim)
    expect(q.count).toBe(0)
    expect(q.shocks).toEqual([])
  })
})

describe('a still pit (reduced motion)', () => {
  it('places a pour in one step, then sends nothing once it is placed, drained or tidied away', () => {
    vi.stubGlobal('Worker', FakeWorker)
    let answers = 0
    const sim = startPit(200, 6, () => answers++)
    const q = queue()
    q.pending = 120
    expect(placePit(q, sim)).toBe(120)
    sim.send({
      dt: 1 / 60,
      world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
      colliders: [],
      bodies: [],
      drop: { n: 120, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1 },
      shocks: [],
      shrink: 1,
      settle: 12,
    })
    // While the step is in flight, and once its answer is in, there is nothing more to send.
    expect(placePit(q, sim)).toBeNull()
    FakeWorker.last!.deliver()
    takePit(q, sim)
    expect(q.count).toBe(120)
    expect(placePit(q, sim)).toBeNull()
    // Drained: no empty step, which would answer, ask for a render, and send another.
    emptyPit(q, sim)
    expect(placePit(q, sim)).toBeNull()
    expect(answers).toBe(1)
  })
})
