import { afterEach, describe, expect, it, vi } from 'vitest'
import { startPit, type PitSim } from '../scene/limPit'
import { bodySpeed, dropPit, emptyPit, placePit, pushShare, shockPit, takePit, type PitQueue } from '../scene/pitQueue'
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

const queue = (): PitQueue => ({ pending: 0, rate: 1, droppedAt: 0, drainAt: Infinity, shocks: [], count: 0, awake: 0, dropping: 0, filling: false, arrived: false, frame: undefined })

/** Pours `n` balls over the next tenth of a second, as the scene's `pour` does. */
const pour = (q: PitQueue, n: number, now: number) => {
  q.pending += n
  q.rate = n * 10
  q.droppedAt = now
  q.drainAt = 45
}

/** A step for `n` balls of the queue's pour, as the scene's `stepPit` builds it. */
const stepFor = (q: PitQueue, n: number, dt: number, over: Partial<PitStep> = {}): PitStep => ({
  dt,
  world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
  colliders: [],
  bodies: [],
  drop: { n, rate: q.rate, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1, keep: 10000 },
  shocks: q.shocks.splice(0),
  shrink: 1,
  frame: q.frame,
  ...over,
})

/** When the last step went out, so a step covers the wall time since it, as the scene's `p.sentAt` does. */
let sentAt = 0

/** One frame of the scene's `stepPit`: take the last answer, then send the next step if one is due. */
const frame = (q: PitQueue, sim: PitSim, now: number, shrink = 1) => {
  takePit(q, sim)
  const n = dropPit(q, sim, now)
  if (n === null) return
  sim.send(stepFor(q, n, Math.max(0, now - sentAt), { shrink }))
  q.frame = undefined
  sentAt = now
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
  sentAt = 0
  vi.restoreAllMocks()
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
    sim.send(stepFor(q, n!, 0.5))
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

  it('keeps the pour at its own rate a simulated second, however much of it the last answer owed', () => {
    vi.stubGlobal('Worker', undefined)
    const sim = startPit(1200, 6)
    const q = queue()
    // A thousand balls at 250 a second, on a renderer handing the pit half-second gaps and a machine where
    // one small step costs 200 ms: every answer runs out of budget and owes most of its quota back, so every
    // quota after the first holds a debt.
    q.rate = 250
    q.pending = 1000
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 200))
    const rates: number[] = []
    let now = 0
    let messages = 0
    while (q.pending && messages++ < 100) {
      now += 0.5
      const n = dropPit(q, sim, now)!
      // The quota grows with the debt: half a second's 125 balls, then 225, then 325.
      if (messages <= 3) expect(n).toBeGreaterThan(messages === 1 ? 120 : 220)
      sim.send(stepFor(q, n, 0.5))
      const got = takePit(q, sim)!
      if (q.pending) rates.push(got.poured / got.simS)
    }
    // Every message of the pour dropped balls at the rate the pour was set to. Metered against the share of
    // its gap a message covered, the debt in the quota poured inside that message's own simulated time and
    // the pour accelerated as the debt grew: 250, then 450, then 610 balls a simulated second.
    for (const rate of rates) {
      expect(rate).toBeGreaterThan(250 * 0.95)
      expect(rate).toBeLessThan(250 * 1.05)
    }
    expect(rates.length).toBeGreaterThan(30)
    // And the whole pour arrives: the metering holds balls back, it never drops them.
    expect(q.pending).toBe(0)
    expect(q.count).toBe(1000)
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
    sim.send(stepFor(q, 120, 1 / 60, { settle: 12 }))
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

  it('reports a pour over several steps as arriving when the last of its balls is in, not when the first lands', () => {
    // The page says "The ball pit is here." on this. The first balls of a 300-ball pour land a frame after it
    // starts, with the other 290 still in the air, and that is not the pit being here.
    vi.stubGlobal('Worker', FakeWorker)
    const sim = startPit(400, 6)
    const q = queue()
    let now = 0
    pour(q, 300, now)
    const said: number[] = []
    for (let f = 0; f < 40; f++) {
      now += 1 / 60
      frame(q, sim, now)
      FakeWorker.last?.deliver()
      takePit(q, sim)
      if (q.arrived) said.push(q.count)
    }
    // Said once, on the answer that brought the three hundredth ball.
    expect(said).toEqual([300])
    sim.dispose()
  })

  it('reports the balls arriving on every placement, so a pit poured after a drain says it is here too', () => {
    vi.stubGlobal('Worker', undefined)
    const sim = startPit(200, 6)
    const q = queue()
    const place = (n: number) => {
      q.pending = n
      expect(placePit(q, sim)).toBe(n)
      sim.send(stepFor(q, n, 1 / 60, { settle: 2 }))
      takePit(q, sim)
    }
    place(60)
    expect(q.count).toBe(60)
    expect(q.arrived).toBe(true)
    // The pit already stands: a later answer about the same balls is not news.
    sim.send(stepFor(q, 0, 1 / 60, { settle: 2 }))
    takePit(q, sim)
    expect(q.count).toBe(60)
    expect(q.arrived).toBe(false)
    // Tidied away (or drained), then poured again: the page is told the balls are here a second time. Held
    // against the life of the pit object instead, every pour after the first was filled in silence.
    emptyPit(q, sim)
    expect(q.arrived).toBe(false)
    place(40)
    expect(q.count).toBe(40)
    expect(q.arrived).toBe(true)
  })
})

describe("how fast a body went, for the gap the balls are about to cover", () => {
  const speed = (now: number[], was: number[] | undefined, inst: number[], gap: number) => bodySpeed(now, was, inst, gap, [0, 0, 0])

  it('reads a breath caught at the top of its swell as the nothing it came to over the gap', () => {
    // Lim breathing: 1.5 cm of swell at 2.6 rad/s, so up to 4 cm a second this instant, and back where he
    // started a second later. Handed the instant's reading, the simulation holds it for every substep of
    // that second: a body climbing 4 cm a second for a second shoves the balls sitting on him aside.
    expect(speed([0, 0.81, 0], [0, 0.81, 0], [0, 0.039, 0], 1)).toEqual([0, 0, 0])
    // Half a breath on: still slow, because he has hardly gone anywhere.
    expect(Math.abs(speed([0, 0.818, 0], [0, 0.81, 0], [0, 0.039, 0], 1)[1])).toBeLessThan(0.01)
  })

  it('still throws the balls off a body that really went somewhere', () => {
    // A hop: a metre up over the gap, and going up when it was read.
    expect(speed([0, 1.8, 0], [0, 0.8, 0], [0, 5, 0], 1)[1]).toBeCloseTo(1, 5)
    // A short gap: the two readings agree, which is every machine that keeps its frame rate.
    expect(speed([0, 0.9, 0], [0, 0.8, 0], [0, 6, 0], 1 / 60)[1]).toBeCloseTo(6, 5)
  })

  it('is not fooled by a body set down somewhere else outright', () => {
    // A pop, a merge, a toy going home: `place` moves a body two units in one frame, and that is not a speed.
    expect(speed([2, 0.8, 0], [0, 0.8, 0], [0, 0, 0], 1 / 60)).toEqual([0, 0, 0])
  })

  it('has only the instant to go on for a body the pit has not seen before', () => {
    expect(speed([0, 0.81, 0], undefined, [0, 0.039, 0], 1)).toEqual([0, 0.039, 0])
    expect(speed([0, 0.81, 0], [0, 0.4, 0], [0, 0.039, 0], 0)).toEqual([0, 0.039, 0])
  })
})
