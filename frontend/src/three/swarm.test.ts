import { describe, expect, it } from 'vitest'
import { capsuleCollider } from './physics'
import { Swarm, type Mover, type SwarmWorld } from './swarm'

const world = (over: Partial<SwarmWorld> = {}): SwarmWorld => ({
  gravity: 16, floor: 0, minX: -3, maxX: 3, minZ: -1, maxZ: 1, top: 6, colliders: [], movers: [], ...over,
})
const run = (s: Swarm, seconds: number, w: SwarmWorld) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) s.step(1 / 60, w)
}
/** n balls dropped in a loose column over the middle of the stage. */
const pour = (s: Swarm, n: number, r = 0.1) => {
  for (let i = 0; i < n; i++) s.add(Math.sin(i * 2.4) * 1.5, 0.5 + i * 0.02, Math.cos(i * 1.7) * 0.6, 0, 0, 0, r)
}
const lowest = (s: Swarm) => Math.min(...Array.from({ length: s.count }, (_, i) => s.p[i * 3 + 1] - s.r[i]))

describe('Swarm', () => {
  it('wakes a sleeper when a swept hit launches a stationary neighbour into it', () => {
    const s = new Swarm(3)
    s.add(0.081, 0.02, -0.022, 0, 0, 0, 0.02)
    s.rest()
    s.add(0, 0.02, 0, 13, 0, 0, 0.02)
    s.add(0.045, 0.02, 0.001, 0, 0, 0, 0.02)
    s.step(1 / 120, world({ gravity: 0 }))
    expect(s.asleep[0]).toBe(0)
    expect(s.v[0]).toBeGreaterThan(0)
    expect(s.v[2]).toBeLessThan(0)
  })

  it('deflects a swept graze without waking the heavier ball under it', () => {
    const s = new Swarm(2)
    s.add(0, 0.061, 0, 0, 0, 0, 0.061)
    s.rest()
    s.add(-0.019, 0.1644, 0, 4.55, 0, 0, 0.043)
    s.step(1 / 120, world({ gravity: 0 }))
    expect(s.v[4]).toBeGreaterThan(0.1)
    expect(s.asleep[0]).toBe(1)
    expect(s.p[0]).toBe(0)
    expect(s.p[1]).toBeCloseTo(0.061, 6)
  })

  it('deflects a glancing pair even when each travels less than one radius', () => {
    const s = new Swarm(12000)
    s.add(-0.022, 2, 0, 5.5, 0, 0, 0.05)
    s.add(0.022, 2.091, 0, -5.5, 0, 0, 0.05)
    for (let i = 2; i < s.cap; i++) {
      s.add(-2.8 + 0.11 * (i % 50), 3 + 0.11 * (Math.floor(i / 50) % 20), 0.11 * (Math.floor(i / 1000) - 6), 0, 0, 0, 0.05)
    }
    s.step(1 / 120, world({ gravity: 0 }))
    expect(s.v[1]).toBeLessThan(-0.1)
    expect(s.v[4]).toBeGreaterThan(0.1)
    expect(s.v[1] + s.v[4]).toBeCloseTo(0, 3)
    expect(Math.hypot(s.p[3] - s.p[0], s.p[4] - s.p[1])).toBeGreaterThanOrEqual(0.0999)
  })

  it('releases compression between sleepers without pushing one into a post', () => {
    const s = new Swarm(6)
    const post = capsuleCollider([0, 0, 0], [0, 1, 0], 0.1)
    s.add(0.2, 0.1, 0, 0, 0, 0, 0.1)
    s.add(0.36, 0.1, 0, 0, 0, 0, 0.1)
    s.add(0.51, 0.1, 0, 0, 0, 0, 0.1)
    s.add(-1, 0.1, 0, 0, 0, 0, 0.1)
    s.add(-2, 0.1, 0, 0, 0, 0, 0.1)
    s.rest()
    s.add(2, 2, 0, 0, 0, 0, 0.1)
    s.step(1 / 120, world({ colliders: [post] }))
    expect(s.p[0]).toBeGreaterThanOrEqual(0.19999)
    expect(s.v[0]).toBe(0)
    s.step(1 / 60, world({ colliders: [post] }))
    expect(s.p[6]).toBeGreaterThan(0.51)
  })

  it('keeps a midair cluster away from the heap constraint', () => {
    const s = new Swarm(4)
    for (const x of [1.4, 1.59]) for (const z of [0, 0.19]) s.add(x, 4, z, 0, -1, 0, 0.1)
    s.step(1 / 120, world({ lean: 0.6 }))
    for (let i = 0; i < 4; i++) expect(s.p[i * 3]).toBeGreaterThan(1.35)
  })

  it('scales the impulse into a stationary body with ball volume', () => {
    const impulse = (radius: number) => {
      const s = new Swarm(1)
      const m: Mover = { c: [0, 1, 0], half: [0.5, 0.5, 0.5], v: [0, 0, 0], push: [0, 0, 0], hit: false }
      s.add(-0.5 - radius - 0.01, 1, 0, 3, 0, 0, radius)
      s.step(1 / 120, world({ movers: [m], gravity: 0 }))
      return m.push[0]
    }
    expect(impulse(0.1)).toBeGreaterThan(0)
    expect(impulse(0.1) / impulse(0.05)).toBeCloseTo(8, 4)
  })

  it('separates identical spawns and prevents a fast head-on swap', () => {
    for (const speed of [0, 14]) {
      const s = new Swarm(5000)
      const start = speed ? 0.08 : 0
      s.add(-start, 2, 0, speed, 0, 0, 0.05)
      s.add(start, 2, 0, -speed, 0, 0, 0.05)
      for (let i = 2; i < 5000; i++) {
        s.add(-2.8 + 0.11 * (i % 50), 3 + 0.11 * (Math.floor(i / 50) % 20), 0.11 * Math.floor(i / 1000), 0, 0, 0, 0.05)
      }
      for (let i = 0; i < 4; i++) {
        s.step(1 / 60, world({ gravity: 0 }))
        expect(s.p[3] - s.p[0]).toBeGreaterThanOrEqual(0.095)
        if (speed === 0) {
          expect(s.p[3] - s.p[0]).toBeCloseTo(0.1, 5)
          expect(Math.abs(s.v[0]) + Math.abs(s.v[3])).toBeLessThan(1e-4)
        }
      }
    }
  })

  it('recycles in arrival order even when a partly filled bed grows, wraps and resets', () => {
    const s = new Swarm(10_000)
    const insert = (keep: number) => s.add(0, 1, 0, 0, 0, 0, 0.1, 0, keep)
    expect([insert(2), insert(2), insert(2), insert(3), insert(3)]).toEqual([0, 1, 0, 2, 1])
    s.clear()
    let wrong = 0
    for (let i = 0; i < 1_000_000; i++) if (insert(10_000) !== i % 10_000) wrong++
    expect(wrong).toBe(0)
    expect(s.count).toBe(10_000)
  })

  it('handles a compressed cluster larger than the neighbour buffer without losing balls', () => {
    const s = new Swarm(128)
    // Several dozen neighbours per ball, even after the first projections.
    for (let i = 0; i < s.cap; i++) s.add((i % 8) * 0.002, 1 + Math.floor(i / 8) * 0.002, 0, 0, 0, 0, 0.07)
    run(s, 1, world())
    expect(s.count).toBe(128)
    expect(s.p.every(Number.isFinite)).toBe(true)
    expect(lowest(s)).toBeGreaterThan(-0.001)
    expect(s.p.some((x, k) => k % 3 === 0 && Math.abs(x) > 0.25)).toBe(true)
  })

  it('takes two even steps across a 16.7 ms display interval', () => {
    const falling = (n: number) => {
      const s = new Swarm(1)
      s.add(0, 1, 0, 0, 0, 0, 0.1)
      for (let i = 0; i < n; i++) s.step(0.0167 / n, world())
      return s.p[1]
    }
    expect(falling(1)).toBe(falling(2))
  })

  it('drops a ball onto the floor, where it comes to rest and sleeps', () => {
    const s = new Swarm(8)
    s.add(0, 2, 0, 0, 0, 0, 0.1)
    run(s, 4, world())
    expect(s.p[1]).toBeCloseTo(0.1, 2)
    expect(s.asleep[0]).toBe(1)
    expect(s.awake).toBe(0)
  })

  it('piles balls up without any passing through another or the floor', () => {
    const s = new Swarm(400)
    pour(s, 400)
    run(s, 6, world())
    expect(lowest(s)).toBeGreaterThan(-0.01)
    let worst = 0
    for (let i = 0; i < s.count; i++) {
      for (let j = i + 1; j < s.count; j++) {
        const d = Math.hypot(s.p[i * 3] - s.p[j * 3], s.p[i * 3 + 1] - s.p[j * 3 + 1], s.p[i * 3 + 2] - s.p[j * 3 + 2])
        worst = Math.max(worst, s.r[i] + s.r[j] - d)
      }
    }
    // A loose pile: overlaps stay a small share of a radius.
    expect(worst).toBeLessThan(0.05)
    // Some of the pile stands on other balls, not on the floor.
    expect(Math.max(...Array.from({ length: s.count }, (_, i) => s.p[i * 3 + 1]))).toBeGreaterThan(0.25)
    expect(s.awake).toBeLessThan(s.count * 0.1)
  })

  it('leaves no two balls of a settled heap sharing much of a volume', () => {
    // A ball pit's whole read is lots of solid round things touching, so a pair sharing a volume is the one
    // thing that cannot happen; under the lit shader the intersection shows as a hard flat seam.
    const s = new Swarm(1200)
    pour(s, 1200)
    run(s, 8, world())
    expect(s.awake).toBe(0)
    let pairs = 0
    let sum = 0
    let worst = 0
    let deep = 0
    for (let i = 0; i < s.count; i++) {
      for (let j = i + 1; j < s.count; j++) {
        const d = Math.hypot(s.p[i * 3] - s.p[j * 3], s.p[i * 3 + 1] - s.p[j * 3 + 1], s.p[i * 3 + 2] - s.p[j * 3 + 2])
        const over = (s.r[i] + s.r[j] - d) / Math.min(s.r[i], s.r[j])
        if (over <= 0) continue
        pairs++
        sum += over
        worst = Math.max(worst, over)
        if (over > 0.1) deep++
      }
    }
    expect(pairs).toBeGreaterThan(1000)
    // Two passes alone left this heap a mean 5.25% of a radius interpenetrated, 16.8% of its touching pairs
    // over a tenth of a radius deep, and a worst pair 113% in -- a ball all but inside another.
    expect(sum / pairs).toBeLessThan(0.035)
    expect(deep / pairs).toBeLessThan(0.08)
    expect(worst).toBeLessThan(0.5)
  })

  it('keeps every ball inside the walls', () => {
    const s = new Swarm(50)
    for (let i = 0; i < 50; i++) s.add(0, 1, 0, (i % 2 ? 1 : -1) * 20, 0, (i % 3) - 1, 0.1)
    run(s, 2, world())
    for (let i = 0; i < s.count; i++) {
      expect(Math.abs(s.p[i * 3])).toBeLessThanOrEqual(3 - 0.1 + 1e-4)
      expect(Math.abs(s.p[i * 3 + 2])).toBeLessThanOrEqual(1 - 0.1 + 1e-4)
    }
  })

  it('keeps a ball a body squeezes out of the pit in the pit', () => {
    // A body wider than the gap under it pushes the balls beneath it out along its own surface, and that
    // surface runs below the floor: the walls have already had their turn by then, so nothing put the ball
    // back. Lim's breath walked the balls under his seat down through the mat this way, and one that got out
    // sideways kept going, taking the contact grid with it.
    // The seat's underside is below the floor, as Lim's is, and the ball is under its middle, where its
    // surface pushes the ball straight down and the weight of a pit would hold it there.
    const seat: Mover = { c: [0, 0.4, 0], half: [0.6, 0.5, 0.5], v: [0, 0, 0], push: [0, 0, 0], hit: false }
    const s = new Swarm(40)
    s.add(0, 0.07, 0, 0, 0, 0, 0.07)
    const w = world({ movers: [seat] })
    for (let f = 0; f < 240; f++) {
      // Breathing, as Lim does: the seat's surface moves over the balls under it.
      const t = f / 60
      seat.half[1] = 0.5 + Math.sin(t * 2.6) * 0.012
      seat.c[1] = 0.4 + Math.sin(t * 2.6) * 0.015
      seat.v[1] = Math.cos(t * 2.6) * 0.015 * 2.6
      s.step(1 / 60, w)
    }
    // On the mat, not under it, and still asleep: the pen puts it back without handing it the correction as
    // speed, so a ball the body leans on rests there instead of trading pushes with it.
    expect(lowest(s)).toBeGreaterThan(-0.01)
    expect(s.awake).toBe(0)
  })

  it('steps a pit one of whose balls is far outside it, and brings that ball back', () => {
    // The grid is laid over where the balls are, so one ball a long way out used to size it over its whole
    // flight: 30,000 cells became more than a browser will allocate, and the step threw instead of running.
    const s = new Swarm(40)
    pour(s, 20)
    run(s, 1, world())
    s.add(1e5, 1e5, 1e5, 0, 0, 0, 0.1)
    expect(() => run(s, 0.5, world())).not.toThrow()
    for (let i = 0; i < s.count; i++) {
      expect(Math.abs(s.p[i * 3])).toBeLessThanOrEqual(3 - s.r[i] + 1e-4)
      expect(s.p[i * 3 + 1]).toBeLessThanOrEqual(6 - s.r[i] + 1e-4)
    }
    expect(lowest(s)).toBeGreaterThan(-0.01)
  })

  it('leaves a ball lying alone outside the heap a heap would slope away from', () => {
    // The leaning walls are the slope of a heap, not a cage round the pit: one ball resting by itself well
    // outside them stays where it fell, which is what tells a poured pit from a moulded one. Clamped to the
    // slope instead, it crept in towards the middle for as long as the pit stood.
    const w = world({ lean: 0.6 })
    const s = new Swarm(8)
    s.add(2.6, 0.1, 0.8, 0, 0, 0, 0.1)
    run(s, 4, w)
    expect(s.p[0]).toBeCloseTo(2.6, 2)
    expect(s.p[2]).toBeCloseTo(0.8, 2)
    // A heap's own balls are still held to its slope: a column of them comes out narrower at the top.
    const heap = new Swarm(600)
    for (let i = 0; i < 600; i++) heap.add(Math.sin(i * 2.4) * 2.6, 0.5 + i * 0.03, Math.cos(i * 1.7) * 0.9, 0, 0, 0, 0.1)
    run(heap, 8, w)
    const spread = (above: number) => {
      const xs = Array.from({ length: heap.count }, (_, i) => i).filter((i) => heap.p[i * 3 + 1] > above)
      return xs.length ? Math.max(...xs.map((i) => Math.abs(heap.p[i * 3]))) : 0
    }
    expect(spread(0.5)).toBeLessThan(spread(0.05))
  })

  it('bounces a ball off a static collider', () => {
    const s = new Swarm(4)
    const bar = capsuleCollider([-1, 1, 0], [1, 1, 0], 0.05)
    s.add(0, 2, 0, 0, -6, 0, 0.1)
    let above = true
    for (let i = 0; i < 30; i++) {
      s.step(1 / 60, world({ colliders: [bar], gravity: 0 }))
      if (s.p[1] < 1) above = false
    }
    expect(above).toBe(true)
    expect(s.v[1]).toBeGreaterThan(0)
    expect(bar.hit).toBeGreaterThan(5)
  })

  it('a moving body shoves balls aside and feels the push back', () => {
    const s = new Swarm(200)
    pour(s, 200)
    run(s, 4, world())
    expect(s.awake).toBeLessThan(20)
    const lim: Mover = { c: [-2.5, 0.6, 0], half: [0.6, 0.6, 0.6], v: [3, 0, 0], push: [0, 0, 0], hit: false }
    let pushed = 0
    for (let i = 0; i < 90; i++) {
      lim.c[0] += 3 / 60
      s.step(1 / 60, world({ movers: [lim] }))
      pushed += lim.push[0]
    }
    // Nothing is left inside it.
    for (let i = 0; i < s.count; i++) {
      const d = Math.hypot(s.p[i * 3] - lim.c[0], s.p[i * 3 + 1] - lim.c[1], s.p[i * 3 + 2] - lim.c[2])
      expect(d).toBeGreaterThan(0.6 + s.r[i] - 0.05)
    }
    // The balls push back against the way it moves.
    expect(pushed).toBeLessThan(0)
  })

  it('takes the oldest ball when full', () => {
    const s = new Swarm(3)
    for (let i = 0; i < 4; i++) s.add(i, 1, 0, 0, 0, 0, 0.1)
    expect(s.count).toBe(3)
    expect(Array.from({ length: 3 }, (_, i) => s.p[i * 3]).sort()).toEqual([1, 2, 3])
  })

  it('wakes a sleeping ball hit hard, and leaves it be when touched gently', () => {
    const s = new Swarm(4)
    s.add(0, 0.1, 0, 0, 0, 0, 0.1)
    run(s, 1, world())
    expect(s.asleep[0]).toBe(1)
    s.add(0, 0.6, 0, 0, -0.2, 0, 0.1)
    run(s, 1, world({ gravity: 0 }))
    expect(s.asleep[0]).toBe(1)
    s.add(-1, 0.1, 0, 12, 0, 0, 0.1)
    s.step(1 / 60, world())
    for (let i = 0; i < 10; i++) s.step(1 / 60, world())
    expect(s.asleep[0]).toBe(0)
  })

  it('heaps a pour round a breathing body, then sleeps almost all of it', () => {
    const s = new Swarm(1200)
    const lim: Mover = { c: [0, 0.75, 0], half: [0.62, 0.8, 0.57], v: [0, 0, 0], push: [0, 0, 0], hit: false }
    const w = world({ minX: -4, maxX: 4, minZ: -1.6, maxZ: 1.6, top: 4, lean: 0.6, movers: [lim] })
    // Poured at the page's 300 a second, then 2 s more.
    for (let f = 0; f < 60 * 6; f++) {
      const due = Math.min(1200, Math.round((300 * (f + 1)) / 60))
      while (s.count < due) s.add(Math.sin(s.count * 2.4) * 1.8, 3.6 + (s.count % 7) * 0.05, 0.2 + Math.cos(s.count * 1.7), 0, -2, 0, 0.1)
      // A breath.
      lim.c[1] = 0.75 + Math.sin(f / 23) * 0.015
      lim.v[1] = Math.cos(f / 23) * 0.015 * (60 / 23)
      s.step(1 / 60, w)
    }
    expect(s.awake).toBeLessThan(s.count * 0.05)
    // Taller by the body than out at the sides, and with balls in front of it.
    const top = (inside: (x: number) => boolean) => Math.max(...Array.from({ length: s.count }, (_, i) => (inside(s.p[i * 3]) ? s.p[i * 3 + 1] : 0)))
    expect(top((x) => Math.abs(x) < 1.2)).toBeGreaterThan(top((x) => Math.abs(x) > 2.6) + 0.1)
    expect(Array.from({ length: s.count }, (_, i) => i).filter((i) => s.p[i * 3 + 2] > 0.7 && Math.abs(s.p[i * 3]) < 0.6).length).toBeGreaterThan(10)
    // A ball the heap holds keeps to the heap's slope, give or take how softly it is applied; a ball that
    // rolled clear of the heap keeps where it came to rest, outside it, which is what a pit looks like.
    let outside = 0
    for (let i = 0; i < s.count; i++) {
      if (!s.asleep[i]) continue
      const shrink = 0.6 * Math.max(0, s.p[i * 3 + 1] - s.r[i]) + s.r[i]
      const rho = Math.hypot(s.p[i * 3] / (4 - shrink), s.p[i * 3 + 2] / (1.6 - shrink))
      if (rho > 1 + 1e-3) outside++
      if (s.crowd[i] >= 4) expect(rho).toBeLessThan(1.3)
    }
    expect(outside).toBeGreaterThan(0)
  })

  it('lets balls asleep on a body fall once the body has gone, leaving none in mid-air', () => {
    const s = new Swarm(300)
    const body: Mover = { c: [0, 0.3, 0], half: [4, 0.3, 3], v: [0, 0, 0], push: [0, 0, 0], hit: false }
    const w = world({ movers: [body] })
    for (let i = 0; i < 300; i++) s.add(Math.sin(i * 2.4) * 0.5, 2 + i * 0.01, Math.cos(i * 1.7) * 0.4, 0, 0, 0, 0.1)
    run(s, 5, w)
    const onTop = Array.from({ length: s.count }, (_, i) => i).filter((i) => s.p[i * 3 + 1] > 0.5)
    expect(onTop.length).toBeGreaterThan(5)
    // The body steps off sideways, quicker than a breath, out of the pit.
    w.movers = []
    run(s, 4, w)
    expect(s.awake).toBe(0)
    // Every ball is on the floor or on another ball below it.
    for (let i = 0; i < s.count; i++) {
      const y = s.p[i * 3 + 1]
      if (y - s.r[i] < 0.02) continue
      const under = Array.from({ length: s.count }, (_, j) => j).some(
        (j) => j !== i && s.p[j * 3 + 1] < y && Math.hypot(s.p[i * 3] - s.p[j * 3], y - s.p[j * 3 + 1], s.p[i * 3 + 2] - s.p[j * 3 + 2]) < (s.r[i] + s.r[j]) * 1.05,
      )
      expect(under).toBe(true)
    }
  })

  it('drops a ball that slept wedged once the balls gripping it have gone', () => {
    const s = new Swarm(8)
    s.add(0, 1, 0, 0, 0, 0, 0.1)
    run(s, 0.05, world())
    // As the pile leaves it: asleep in mid-air, marked wedged by an earlier wake that did not drop it, and
    // its neighbours since moved off (here, never there).
    s.asleep[0] = 1
    ;(s as unknown as { hung: Uint8Array }).hung[0] = 2
    run(s, 2, world())
    expect(s.p[1]).toBeCloseTo(0.1, 2)
  })

  it('attenuates a floor impact through the bed and leaves distant sleepers alone', () => {
    const s = new Swarm(4)
    for (const x of [0, 0.95, 1]) s.add(x, 2.1, 0, 0, 0, 0, 0.1)
    s.rest()
    s.add(0, 3.2, 0, 0, -1, 0, 0.1)
    s.shock(0, 0, 5, 1, 2)
    expect(s.v[1]).toBeGreaterThan(3)
    expect(s.asleep[1]).toBe(1)
    expect(s.asleep[2]).toBe(1)
    expect(s.v[10]).toBe(-1)
  })

  it('a shock throws the balls near it up and leaves the far ones asleep', () => {
    const s = new Swarm(400)
    pour(s, 400)
    run(s, 5, world())
    const asleepBefore = s.awake
    expect(asleepBefore).toBeLessThan(40)
    s.shock(-2, 0, 6, 1)
    s.step(1 / 60, world())
    let thrown = 0
    for (let i = 0; i < s.count; i++) {
      const near = Math.abs(s.p[i * 3] + 2) < 0.5
      const far = s.p[i * 3] > 0
      if (near && s.v[i * 3 + 1] > 1) thrown++
      if (far) expect(s.v[i * 3 + 1]).toBeLessThan(1)
    }
    expect(thrown).toBeGreaterThan(5)
  })

  it('counts a buried ball as more crowded than a lone one', () => {
    const lone = new Swarm(1)
    lone.add(0, 0.5, 0, 0, 0, 0, 0.1)
    run(lone, 1, world())
    expect(lone.crowd[0]).toBe(0)
    const s = new Swarm(400)
    pour(s, 400)
    run(s, 2, world())
    expect(Math.max(...s.crowd.subarray(0, s.count))).toBeGreaterThanOrEqual(6)
  })

  it('steps a ball that has just come into a settled pit as finely as any other moving ball', () => {
    // One ball laid down and put to sleep, so the pit counts nothing awake; then a fresh one dropped in.
    const fresh = () => {
      const s = new Swarm(8)
      s.add(2, 0.1, 0, 0, 0, 0, 0.1)
      run(s, 4, world())
      s.add(-2, 3, 0, 0, 0, 0, 0.1)
      return s
    }
    const coarse = fresh()
    coarse.step(1 / 30, world())
    const fine = fresh()
    for (let k = 0; k < 4; k++) fine.step(1 / 120, world())
    expect(coarse.p[4]).toBeCloseTo(fine.p[4], 4)
  })

  it('renews the oldest balls once it holds as many as it is told to keep', () => {
    const s = new Swarm(100)
    pour(s, 30)
    for (let i = 0; i < 10; i++) s.add(0, 3, 0, 0, 0, 0, 0.1, 0, 30)
    expect(s.count).toBe(30)
    // The first ten poured are the ones gone: their slots now hold balls dropped from y = 3.
    for (let i = 0; i < 10; i++) expect(s.p[i * 3 + 1]).toBe(3)
  })
})
