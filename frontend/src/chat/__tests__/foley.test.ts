import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFoley } from '../scene/foley'
import { sound } from '../sound'
import { ITEMS } from '../world/spec'
import { toyVoice } from '../world/toyVoice'

const toy = (key: string) => ({ voice: toyVoice(ITEMS[key].spec) })
let t: number
let foley: ReturnType<typeof createFoley>
const heard = vi.spyOn(sound, 'toy')
const cues = () => heard.mock.calls.map(([cue]) => cue)

beforeEach(() => {
  t = 0
  foley = createFoley(() => t)
  heard.mockClear()
})

describe('foley', () => {
  it('bounces a basketball as a basketball, louder the harder it lands', () => {
    const ball = toy('basketball')
    foley.bounce(ball, 3, 0)
    t = 1
    foley.bounce(ball, 8, 0)
    expect(cues()).toEqual(['basketball', 'basketball'])
    expect(heard.mock.calls[1][1].power).toBeGreaterThan(heard.mock.calls[0][1].power)
  })

  it('is silent for a toy at rest, and for one held against the floor', () => {
    const ball = toy('basketball')
    for (; t < 2; t += 1 / 60) {
      foley.bounce(ball, 0.4, 0)
      foley.bounce(ball, 2, 0, true)
    }
    expect(heard).not.toHaveBeenCalled()
  })

  it("ignores a toy leaning on Lim, and hears one thrown at it", () => {
    const ball = toy('basketball')
    foley.lim(ball, 3, 0)
    expect(heard).not.toHaveBeenCalled()
    foley.lim(ball, 9, 0)
    expect(cues()).toEqual(['basketball'])
  })

  it('counts one landing once, though a soft body meets the floor for several frames', () => {
    const ball = toy('basketball')
    for (const speed of [6, 5, 4, 2]) {
      foley.bounce(ball, speed, 0)
      t += 1 / 60
    }
    expect(heard).toHaveBeenCalledOnce()
  })

  it('keeps a heap of toys from turning to noise', () => {
    for (let i = 0; i < 10; i++) foley.bounce(toy('star'), 6, 0)
    expect(heard.mock.calls.length).toBeLessThanOrEqual(4)
  })

  it('sounds both toys in a knock', () => {
    foley.collide(toy('robot'), toy('teddy'), 6, 0)
    expect(cues()).toEqual(['metal', 'plush'])
  })

  it('plays a tapped drum at once, then a fill that changes', () => {
    const drum = toy('drum')
    foley.tap(drum, 0, 0)
    const first = heard.mock.calls.map(([cue, how]) => [cue, how.delay])
    expect(first[0]).toEqual(['drum', undefined])
    expect(first.length).toBeGreaterThan(3)
    heard.mockClear()
    foley.tap(drum, 0.9, 0)
    expect(cues()[0]).toBe('drumrim')
    expect(heard.mock.calls.map(([cue, how]) => [cue, how.delay])).not.toEqual(first)
  })

  it('loads the rim shots with the drum', () => {
    const expected = vi.spyOn(sound, 'expect')
    foley.meet(toy('drum'))
    expect(expected.mock.calls[0][0]).toContain('drumrim')
  })

  it('crunches a crisp bite, then munches', () => {
    const munch = vi.spyOn(sound, 'munch')
    for (let bite = 0; bite < 4; bite++) foley.chew(toy('apple'), bite)
    expect(cues()).toEqual(['crunch', 'crunch'])
    expect(munch).toHaveBeenCalledTimes(2)
  })
})
