import { expect, it } from 'vitest'
import { KNOTS, YarnThread } from '../yarnThread'

it('keeps the loose end attached, above the paper and bounded during fast throws', () => {
  const s = new YarnThread()
  s.reset(-1, 0.19)
  let stretch = 0
  let lowest = Infinity
  for (let frame = 0; frame < 300; frame++) {
    const x = Math.sin(frame * 0.28) * 1.4
    const y = 0.19 + Math.abs(Math.sin(frame * 0.13)) * 1.8
    s.advance(x, y, 1 / 30)
    expect(s.x[0]).toBeCloseTo(x, 5)
    expect(s.y[0]).toBeCloseTo(y, 5)
    for (let i = 1; i < KNOTS; i++) {
      stretch = Math.max(stretch, Math.hypot(s.x[i] - s.x[i - 1], s.y[i] - s.y[i - 1]))
      lowest = Math.min(lowest, s.y[i])
    }
  }
  expect(lowest).toBeGreaterThanOrEqual(0)
  expect(stretch).toBeLessThan(0.05601)
})

it('follows the same straight pull at 30 and 60 Hz and resets on a still frame', () => {
  function pull(rate: number) {
    const s = new YarnThread()
    s.reset(0, 0.19)
    for (let i = 1; i <= rate; i++) s.advance(0, 0.19 + i / rate, 1 / rate)
    return s
  }
  const a = pull(30)
  const b = pull(60)
  expect(a.y[KNOTS - 1]).toBeCloseTo(b.y[KNOTS - 1], 3)
  a.advance(-1, 0.19, 0)
  b.advance(-1, 0.19, 1)
  expect(a.x).toEqual(b.x)
  expect(a.y).toEqual(b.y)
  expect(a.y[12]).toBeGreaterThan(a.y[8])
})
