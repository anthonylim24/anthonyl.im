import { describe, expect, it } from 'vitest'
import { ACTS, FACES, type ActName, type Pose } from '../nib/acts'
import { Coat, pigment, type Morsel } from '../nib/coat'
import { lightAt } from '../nib/light'
import { Spring } from '../nib/math'
import { AGES, Nib, PART } from '../nib/nib'
import { spanOf } from '../nib/world'

const food = (id: string, coat: string, kcal = 200): Morsel => ({ id, coat, fur: 'silk', kcal })
const run = (nib: Nib, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) nib.step(1 / 60)
}

describe('the coat', () => {
  it('is bare until something is eaten, then takes the food’s color', () => {
    const coat = new Coat()
    expect(coat.near([0.3, 0.9, 0.1])[0]).toBeNull()
    coat.wear([food('a', '#E5484A')], true)
    expect(coat.near([0.25, 0.95, 0.1])[0]?.id).toBe('a')
    const [r, g, b] = coat.pigments[0]
    expect(r).toBeGreaterThan(g + 60)
    expect(r).toBeGreaterThan(b + 60)
  })

  it('is the same on both sides', () => {
    const coat = new Coat()
    coat.wear(['#E5484A', '#5B73BE', '#F7B733', '#5C9444'].map((c, i) => food(`${i}`, c)), false)
    for (const d of [[0.6, 0.5, 0.6], [0.9, -0.3, 0.1], [0.3, 0.1, -0.9]]) {
      expect(coat.near(d)[0]?.id).toBe(coat.near([-d[0], d[1], d[2]])[0]?.id)
    }
  })

  it('keeps a food’s place and serial while others join it', () => {
    const coat = new Coat()
    const a = food('a', '#E5484A')
    coat.wear([a], true)
    const before = coat.patch('a')
    coat.wear([a, food('b', '#5B73BE')], true)
    expect(coat.patch('a')).toMatchObject({ d: before?.d, serial: before?.serial })
    expect(coat.patch('b')?.serial).not.toBe(before?.serial)
    expect(coat.version).toBe(2)
  })

  it('softens every food into the range fur has', () => {
    for (const hex of ['#FF0000', '#00FF00', '#FFFFFF', '#000000', '#E5484A']) {
      const c = pigment(hex)
      expect(Math.max(...c)).toBeLessThanOrEqual(230)
      expect(Math.max(...c)).toBeGreaterThanOrEqual(60)
      expect(c.every(Number.isFinite)).toBe(true)
    }
  })
})

describe('the creature', () => {
  it('stays finite through every act and mood', () => {
    const nib = new Nib()
    for (const name of Object.keys(ACTS) as ActName[]) {
      nib.do(name, 1)
      run(nib, 1.2)
    }
    for (const mood of Object.keys(FACES) as (keyof typeof FACES)[]) {
      nib.mood = mood
      run(nib, 0.5)
    }
    expect(nib.M.flat().every(Number.isFinite)).toBe(true)
    expect(nib.act).toBeNull()
  })

  it('grows with each age and keeps its feet on the ground', () => {
    const heights = AGES.map((_, i) => {
      const nib = new Nib(true)
      nib.p.age.to = i
      nib.still()
      const ear = nib.M[PART.earL]
      const foot = nib.M[PART.footL]
      expect(foot[13]).toBeGreaterThan(-1.25)
      expect(foot[13]).toBeLessThan(-0.7)
      return ear[13] - foot[13]
    })
    expect([...heights].sort((a, b) => a - b)).toEqual(heights)
  })

  it('comes to rest facing front after a spin', () => {
    const nib = new Nib()
    nib.spinSpeed = 14
    run(nib, 4)
    expect(nib.spin).toBe(0)
    expect(nib.spinSpeed).toBe(0)
  })

  it('holds perfectly still when calm', () => {
    const nib = new Nib(true)
    nib.still()
    const before = nib.M.flat()
    run(nib, 6)
    expect(nib.M.flat()).toEqual(before)
  })

  it('finds a touch on its body and none beside it', () => {
    const nib = new Nib(true)
    nib.still()
    expect(nib.touch(0, 0)?.d[2]).toBeGreaterThan(0.7)
    expect(nib.touch(3, 0)).toBeNull()
  })

  it('only writes finite numbers into a pose', () => {
    const nib = new Nib()
    for (const act of Object.values(ACTS)) {
      for (const u of [0, 0.3, 0.6, 1]) {
        const o: Pose = {}
        act(o, u * 2, u, nib)
        expect(Object.values(o).every(Number.isFinite)).toBe(true)
      }
    }
  })
})

describe('the light and the land', () => {
  it('has no jump anywhere in the day', () => {
    let last = lightAt(0)
    for (let hour = 0.05; hour <= 24; hour += 0.05) {
      const now = lightAt(hour)
      for (const k of ['key', 'sky', 'haze', 'top', 'low'] as const) {
        now[k].forEach((v, i) => expect(Math.abs(v - last[k][i])).toBeLessThan(0.16))
      }
      last = now
    }
    expect(lightAt(-1.5).stars).toBe(lightAt(22.5).stars)
  })

  it('reaches past the edges of every place the creature stands', () => {
    const span = spanOf([{ x: 900, y: 500, R: 200, w: 1400, h: 900 }, { x: 400, y: 600, R: 100, w: 1400, h: 900 }])
    expect(span).toMatchObject({ left: 4.5, right: 10, up: 6, down: 3, R: 200 })
  })

  it('brings a spring to rest where it was sent', () => {
    const s = new Spring(0, 60, 14)
    s.to = 3
    for (let i = 0; i < 300; i++) s.step(1 / 60)
    expect(s.v).toBeCloseTo(3, 3)
  })
})
