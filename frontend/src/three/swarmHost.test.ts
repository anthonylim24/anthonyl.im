import { afterEach, describe, expect, it, vi } from 'vitest'
import { pitCountOf, pitLayout } from './pitLayout'
import { PitHost, type PitBody, type PitStep } from './swarmHost'

const lim = (): PitBody => ({ c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0] })
const step = (over: Partial<PitStep> = {}): PitStep => ({
  dt: 1 / 60,
  world: { gravity: 16, floor: 0, minX: -4.6, maxX: 4.6, minZ: -2.6, maxZ: 1.6, top: 4, lean: 0.6 },
  colliders: [],
  bodies: [lim()],
  // 2,500 a second is a 5,000-ball pour over the two seconds the scene gives one (`PIT_POUR_S`).
  drop: { n: 0, rate: 2500, minX: -3.7, maxX: 3.7, y: 3.2, minZ: -2.4, maxZ: 1.4, size: 1, keep: 10000 },
  shocks: [],
  shrink: 1,
  ...over,
})

/** A fixed pour: the same scatter every run. Over 30 pours every one went fully to sleep within 11.4 s and none
 * had over 1.2% awake at 6 s, so the bounds below hold for any pour, not just this one. */
function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('PitHost', () => {
  afterEach(() => vi.restoreAllMocks())

  // Fifteen simulated seconds of 3,000 balls: about 3 s locally, over 5 s on a shared CI runner.
  it('pours a big pit over the stage in two seconds, has it mostly asleep within four more, and all of it soon after', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(1))
    const n = 3000
    const host = new PitHost(n, 6)
    let frame: Float32Array | undefined
    let out = host.step(step())
    const run = (seconds: number) => {
      for (let f = 0; f < 60 * seconds; f++) {
        const s = step({ frame })
        s.drop.n = Math.min(n - host.swarm.count, 25)
        out = host.step(s)
        frame = out.frame
      }
    }
    run(6)
    expect(out.count).toBe(n)
    expect(out.awake).toBeLessThan(n * 0.02)
    // No ball left jittering for good, so a settled pit stops sending frames.
    run(9)
    expect(out.awake).toBe(0)
    expect(out.fresh).toBe(false)
  }, 30_000)

  it('writes each ball where its colour mesh draws it, sized and shaded', () => {
    const host = new PitHost(12, 3)
    const s = step({ bodies: [] })
    s.drop.n = 7
    const out = host.step(s)
    const at = pitLayout(12, 3)
    expect([0, 1, 2].map((c) => pitCountOf(out.count, 3, c))).toEqual([3, 2, 2])
    for (let i = 0; i < 7; i++) {
      const c = i % 3
      const o = at.matrices(c) + ((i - c) / 3) * 16
      expect(out.frame[o]).toBeCloseTo(host.swarm.r[i])
      expect(out.frame[o + 12]).toBeCloseTo(host.swarm.p[i * 3])
      expect(out.frame[o + 13]).toBeCloseTo(host.swarm.p[i * 3 + 1])
      expect(out.frame[at.tints(c) + ((i - c) / 3) * 3]).toBe(1)
      expect(out.frame[at.shadows + i * 16 + 12]).toBeCloseTo(host.swarm.p[i * 3])
    }
  })

  it('points the curved shell at the eye with a right-handed, uniformly scaled basis', () => {
    const host = new PitHost(1, 1)
    host.swarm.add(0, 1, 0, 0, 0, 0, 0.1)
    for (const eye of [[2, 4, 6], [0, 5, 0], [-2, 1, -6]] as const) {
      const { frame: m } = host.step(step({ bodies: [], dt: 0, eye: [...eye] }))
      const distance = Math.hypot(eye[0], eye[1] - 1, eye[2])
      for (let k = 0; k < 3; k++) {
        expect(Math.hypot(m[4 * k], m[4 * k + 1], m[4 * k + 2])).toBeCloseTo(0.1, 6)
        expect(m[8 + k]).toBeCloseTo((eye[k] - m[12 + k]) * 0.1 / distance, 6)
        const a = (k + 1) % 3
        const b = (k + 2) % 3
        expect(m[a] * m[4 + b] - m[b] * m[4 + a]).toBeCloseTo(m[8 + k] * 0.1, 6)
      }
    }
  })

  it('uses three swept ticks to recover a dense bed over two refreshes', () => {
    const host = new PitHost(3000, 1)
    for (let i = 0; i < 2600; i++) {
      host.swarm.add((i % 65) * 0.1 - 3, 2, Math.floor(i / 65) * 0.1 - 2.5, 0, 0, 0, 0.04)
    }
    const s = step({ bodies: [], interactive: true })
    host.step(s)
    const tick = vi.spyOn(host.swarm, 'step')
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 8))
    const reply = host.step({ ...s, dt: 2 / 60 })
    expect(reply.simS).toBeCloseTo(2 / 60, 6)
    expect(tick).toHaveBeenCalledTimes(3)
    for (const [dt, , hz] of tick.mock.calls) {
      expect(dt).toBeCloseTo(1 / 90, 6)
      expect(hz).toBe(90)
    }
    // Two 10 ms ticks exceed the recovery budget and leave a third unpaid.
    vi.mocked(performance.now).mockImplementation(() => (clock += 10))
    expect(host.step({ ...s, dt: 2 / 60 }).simS).toBeCloseTo(2 / 90, 6)
    tick.mockClear()
    vi.mocked(performance.now).mockImplementation(() => (clock += 6))
    expect(host.step({ ...s, dt: 2 / 60 }).simS).toBeCloseTo(2 / 60 + 1 / 90, 6)
    expect(tick.mock.calls.map(call => call[2])).toEqual([60, 60, 60])
  })

  it('can recover one missed refresh without stopping after a 12 ms tick', () => {
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 12))
    const host = new PitHost(100, 1)
    const s = step({ dt: 2 / 60, interactive: true })
    s.drop.n = 80
    expect(host.step(s).simS).toBeCloseTo(2 / 60, 6)
  })

  it('pours at the rate it was given, however much of its gap it covers', () => {
    // A machine where a small step costs a tenth of a second, handed a long gap: it covers a seventh of the
    // gap, so it pours a seventh of the 1.4 s of balls that gap owed at its rate. Metered against its
    // coverage instead, the whole of a 1.4 s pour landed inside the half second it could afford.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100))
    const host = new PitHost(6000, 6)
    const s = step({ bodies: [], dt: 1.4 })
    s.drop.n = 3500
    const out = host.step(s)
    // Six steps of 1/30 s is 0.2 s of a 1.4 s gap: a seventh of it, so a seventh of the pour.
    expect(out.poured).toBeGreaterThan(3500 / 14)
    expect(out.poured).toBeLessThan(3500 / 4)
  })

  it('lets a few of a pour miss the drop box and come down anywhere on the stage', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(5))
    const host = new PitHost(2000, 6)
    // Every ball in this one step: where they land is the point here, not when.
    const s = step({ bodies: [], drop: { n: 2000, rate: 2000 * 60, minX: -1, maxX: 1, y: 3.2, minZ: -1, maxZ: 1, size: 1, keep: 10000 } })
    host.step(s)
    expect(host.swarm.count).toBe(2000)
    let out = 0
    for (let i = 0; i < host.swarm.count; i++) if (Math.abs(host.swarm.p[i * 3]) > 1.2 || Math.abs(host.swarm.p[i * 3 + 2]) > 1.2) out++
    // A handful, not a spray: a bed whose every ball is inside one box reads as moulded.
    expect(out).toBeGreaterThan(5)
    expect(out).toBeLessThan(2000 * 0.06)
    // And none of them past the stage's own walls.
    for (let i = 0; i < host.swarm.count; i++) {
      expect(host.swarm.p[i * 3]).toBeGreaterThanOrEqual(s.world.minX)
      expect(host.swarm.p[i * 3]).toBeLessThanOrEqual(s.world.maxX)
    }
  })

  it('leaves out the balls that a wall of balls in front of them covers, and draws the rest', () => {
    const host = new PitHost(1000, 1)
    const eye = [0, 0, 10] as const
    // Two walls of touching balls facing the eye, one a unit behind the other, and one ball off to the side
    // with nothing in its way.
    const wall = (z: number) => {
      for (let a = -10; a <= 10; a++) for (let b = -10; b <= 10; b++) host.swarm.add(a * 0.14, b * 0.14, z, 0, 0, 0, 0.1)
    }
    wall(1)
    wall(0)
    const alone = host.swarm.add(1.9, 0, 1, 0, 0, 0, 0.1)
    const total = host.swarm.count
    const at = pitLayout(1000, 1)
    const run = (over: Partial<PitStep>) => {
      const out = host.step(step({ bodies: [], dt: 0, ...over }))
      const drawn = out.counts[0]
      return { out, drawn, has: (x: number, y: number, z: number) => Array.from({ length: drawn }, (_, i) => at.matrices(0) + i * 16).some((o) => out.frame[o + 12] === x && out.frame[o + 13] === y && out.frame[o + 14] === z) }
    }
    expect(run({}).drawn).toBe(total)
    const { out, drawn, has } = run({ eye })
    expect(drawn).toBeLessThan(total * 0.7)
    expect(out.counts[1]).toBe(drawn)
    // The front wall and the ball with its own view of the eye are drawn; the back wall's middle is not.
    expect(has(0, 0, 1)).toBe(true)
    expect(has(host.swarm.p[alone * 3], 0, 1)).toBe(true)
    expect(has(0, 0, 0)).toBe(false)
  })

  it('pours and settles a whole pit inside one step, for a stage that is not allowed to move', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(3))
    const n = 1500
    const host = new PitHost(n, 6)
    const out = host.step(step({ settle: 12, drop: { ...step().drop, n, size: 0.9 } }))
    expect(out.count).toBe(n)
    expect(out.awake).toBe(0)
    expect(out.fresh).toBe(true)
    // On the floor and inside the walls, as a settled pit is: nothing left in mid-air.
    const tops: number[] = []
    for (let i = 0; i < n; i++) {
      expect(host.swarm.p[i * 3 + 1]).toBeGreaterThan(0)
      expect(Math.abs(host.swarm.p[i * 3])).toBeLessThan(4.6)
      tops.push(host.swarm.p[i * 3 + 1] + host.swarm.r[i])
    }
    expect(Math.max(...tops)).toBeLessThan(1.6)
  }, 30_000)

  it('hands back a placed pit at rest, whatever is still rolling when its settle runs out', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(7))
    const n = 400
    const host = new PitHost(n, 6)
    // Half a second of settling for a pour that falls for longer than that: plenty is still in the air.
    const out = host.step(step({ settle: 0.5, drop: { ...step().drop, n, size: 0.9 } }))
    expect(out.count).toBe(n)
    // No ball left moving, so the stage that placed it can go to its calm path and stay there: a handful of
    // strays held awake kept the whole scene off it for as long as the pit stood.
    expect(out.awake).toBe(0)
    const was = Array.from(host.swarm.p.subarray(0, n * 3))
    host.step(step({ frame: out.frame, drop: { ...step().drop, n: 0 } }))
    expect(out.awake).toBe(0)
    expect(Array.from(host.swarm.p.subarray(0, n * 3))).toEqual(was)
  })

  it('draws a settled pour into a full pit, which swaps balls without changing the count', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(3))
    const n = 300
    const host = new PitHost(n, 6)
    const first = host.step(step({ settle: 12, drop: { ...step().drop, n, size: 0.9 } }))
    expect(first.count).toBe(n)
    const second = host.step(step({ frame: first.frame, settle: 12, drop: { ...step().drop, n: n / 2, size: 0.9 } }))
    expect(second.count).toBe(n)
    expect(second.awake).toBe(0)
    expect(second.fresh).toBe(true)
  }, 30_000)

  it('hands back the pushes a body took, and empties the pit when it has drained', () => {
    const host = new PitHost(400, 6)
    const body = lim()
    const s = step({ bodies: [body] })
    for (let i = 0; i < 40; i++) host.swarm.add(-0.1 + (i % 4) * 0.07, 2 + i * 0.05, 0, 0, -6, 0, 0.1)
    let pushed = 0
    for (let f = 0; f < 30; f++) {
      const out = host.step(s)
      pushed += Math.abs(out.push[1]) * out.hit[0]
    }
    expect(pushed).toBeGreaterThan(0)
    expect(host.step(step({ shrink: 0 })).count).toBe(0)
  })

  it('returns intermediate positions on a fast display and only bills balls actually poured', () => {
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 12))
    const host = new PitHost(500, 6)
    const s = step({ dt: 0.1, interactive: true })
    s.drop.n = 250
    const reply = host.step(s)
    expect(reply.simS).toBeCloseTo(1 / 60)
    expect(reply.poured).toBe(42)
    expect(reply.count).toBe(reply.poured)
    // Small timestamp jitter on a regular display must still fit one step.
    expect(host.step(step({ dt: 0.017, interactive: true })).simS).toBeCloseTo(0.017, 6)
  })

  it('recovers short worker stalls gradually without carrying debt into an empty bed', () => {
    let clock = 0
    let cost = 12
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += cost))
    const host = new PitHost(128, 3)
    const s = step({ interactive: true })
    s.drop.n = 1
    host.step(s)
    s.drop.n = 0
    expect(host.step({ ...s, dt: 3 / 60 }).simS).toBeCloseTo(1 / 60, 5)
    cost = 1
    expect(host.step(s).simS).toBeCloseTo(2 / 60, 5)
    expect(host.step({ ...s, shrink: 0 }).simS).toBeCloseTo(1 / 60, 5)
    expect(host.step(s).simS).toBeCloseTo(1 / 60, 5)
  })

  it('keeps a long gap on the wall clock as far as it can afford, so a slow machine lags instead of crawling', () => {
    // One ball in free fall, nothing in its way: its speed is the gravity times the simulated time it was
    // given, so it reads out exactly how much of its gap each message covered.
    // Nothing to land on or bump into, and a gentle gravity so the ball never reaches the swarm's top speed.
    const open = { ...step().world, floor: -1e4, top: 1e4, gravity: 4 }
    const fell = () => {
      const host = new PitHost(4, 1)
      host.swarm.add(0, 0, 0, 0, 0, 0, 0.1)
      for (let m = 0; m < 4; m++) host.step(step({ bodies: [], dt: 0.5, world: open }))
      return -host.swarm.v[1]
    }
    const quick = fell()
    // A machine on which one small step takes a tenth of a second: far over the budget for a half-second gap.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100))
    const slow = fell()
    // Two seconds of gap at gravity 4, less the swarm's drag: a ball falling at about 6.3.
    expect(quick).toBeGreaterThan(6)
    // Over budget the pit falls behind, but it keeps most of a second of every two: it used to keep a
    // seventh, which is slow motion, and a pour that slow never came to rest.
    expect(slow).toBeLessThan(quick * 0.9)
    expect(slow).toBeGreaterThan(quick / 3)
  })

  it('covers a whole second of a page that stalled for one, where the machine can afford it', () => {
    // A page under a slow renderer hands the pit second-long gaps. Covering half of each left the pour, the
    // sleep timers and the pit's twenty-second life all drifting apart from the wall clock, and a pit of
    // 10,000 on second-long gaps never came to rest at all. The budget was never the cap that did it:
    // measured at 10,000 balls, raising the budget to 1,000 ms moved the coverage from 0.496 to 0.500, and
    // raising this cap moved it to 0.958.
    const open = { ...step().world, floor: -1e4, top: 1e4, gravity: 4 }
    const host = new PitHost(4, 1)
    host.swarm.add(0, 0, 0, 0, 0, 0, 0.1)
    expect(host.step(step({ bodies: [], dt: 1, world: open })).simS).toBeCloseTo(1, 2)
    // And no further: a gap longer than that is a stalled tab, which picks up where it was instead of jumping.
    expect(host.step(step({ bodies: [], dt: 9, world: open })).simS).toBeCloseTo(1, 2)
  })

  it('spends its budget on the message in hand, however dear the last one was', () => {
    // One contended message, where the renderer and the worker shared the cores, measured 750 ms a small step
    // -- eight times the next one's. A budget predicted from what the last steps cost then held the pit to two
    // steps a message while the estimate came down, which is a pit running at a tenth of real time and a pour
    // that never comes to rest. The clock here does that: one message of 750 ms steps, then 1 ms steps.
    let perStep = 750
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += perStep))
    const host = new PitHost(4, 1)
    host.swarm.add(0, 0, 0, 0, 0, 0, 0.1)
    const open = { ...step().world, floor: -1e4, top: 1e4 }
    const dear = host.step(step({ bodies: [], dt: 0.5, world: open }))
    expect(dear.simS).toBeLessThan(0.1)
    perStep = 1
    // The machine is free again, so the next message covers the whole half second it was handed.
    expect(host.step(step({ bodies: [], dt: 0.5, world: open })).simS).toBeCloseTo(0.5, 2)
  })

  it('pours the share of its gap it could afford and hands the rest back, never a slab in one step', () => {
    // The same machine as above: a tenth of a second a small step, so a half-second gap is well over budget.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100))
    const host = new PitHost(4000, 6)
    const s = step({ bodies: [], dt: 0.5 })
    s.drop.n = 1250
    const out = host.step(s)
    // Part of the pour, in proportion to the time the message got: it used to drop all 1,250 into the last
    // 1/30 s step, a slab of overlapping balls that cost seconds to push apart.
    expect(out.poured).toBeGreaterThan(0)
    expect(out.poured).toBeLessThan(900)
    expect(out.count).toBe(out.poured)
    // The balls are spread through the drop's own height, not stacked in one layer by one step.
    const ys: number[] = []
    for (let i = 0; i < out.count; i++) ys.push(host.swarm.p[i * 3 + 1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.5)
  })

  it('throws the balls already down with a shock, not the ones the same step pours', () => {
    const host = new PitHost(400, 6)
    for (let i = 0; i < 10; i++) host.swarm.add(-1 + i * 0.22, 0.1, 0, 0, 0, 0, 0.1)
    // A hard thump wide enough to reach anywhere the pour lands; one ball poured, so it meets no other on the way down.
    const s = step({ bodies: [], shocks: [0, 0, 14, 20] })
    s.drop.n = 1
    host.step(s)
    const vy = (i: number) => host.swarm.v[i * 3 + 1]
    for (let i = 0; i < 10; i++) expect(vy(i)).toBeGreaterThan(0)
    expect(vy(10)).toBeLessThan(0)
  })
})
