import { expect, it } from 'vitest'
import { BUBBLES, GelAir } from '../scene/gel'

const upright = [1, 0, 0, 0, 1, 0, 0, 0, 1]
const inverted = [-1, 0, 0, 0, -1, 0, 0, 0, 1]

function toss(fps: number, speed: number, rotation = upright, duration = 0.2) {
  const gel = new GelAir()
  const positions = BUBBLES.map(() => [0, 0, 0, 0])
  const bubbles = positions.map((p) => ({
    value: {
      set(x: number, y: number, z: number, w: number) {
        p[0] = x
        p[1] = y
        p[2] = z
        p[3] = w
      },
    },
  }))
  gel.step(bubbles, 0, 1 / fps, [0, 0, 0], rotation)
  for (let i = 1; i <= fps * duration; i++) gel.step(bubbles, i / fps, 1 / fps, [0, speed, 0], rotation)
  return positions
}

it('keeps the same physical response at idle and full frame rates', () => {
  const fast = toss(60, 9)
  const slow = toss(15, 9)
  fast.forEach((p, i) => {
    expect(p[1]).toBeCloseTo(slow[i][1], 10)
    expect(p[3]).toBeGreaterThan(0)
  })
})

it('moves air toward the acceleration even upside down, limits throws and settles', () => {
  const rest = toss(60, 0)[0][1]
  expect(toss(60, 10)[0][1]).toBeGreaterThan(rest)
  expect(toss(60, 10, inverted)[0][1]).toBeLessThan(rest)
  expect(toss(60, 1000)[0][1] - rest).toBeLessThan(0.13)
  expect(toss(60, 10, upright, 2)[0][1]).toBeCloseTo(toss(60, 0, upright, 2)[0][1], 6)
})
