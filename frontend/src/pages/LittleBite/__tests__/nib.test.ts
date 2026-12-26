import { describe, expect, it } from 'vitest'
import { tipped } from '../nib/wear'
import { ACTS, FACES, type ActName, type Pose } from '../nib/acts'
import { facing, form, layHairs, OLD_PLEATS, PLEATS, TIPS } from '../nib/body'
import { Coat, pigment, wears, type Morsel } from '../nib/coat'
import { lightAt } from '../nib/light'
import { apply, Spring, type Vec3 } from '../nib/math'
import { AGES, gather, Nib, PART } from '../nib/nib'
import { spanOf } from '../nib/world'

const food = (id: string, coat: string, kcal = 200): Morsel => ({ id, coat, fur: 'silk', kcal })
const run = (nib: Nib, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) nib.step(1 / 60)
}

describe('the coat', () => {
  it('is its own until something is eaten, then takes the food’s color', () => {
    const coat = new Coat()
    const own = coat.pigments
    expect(coat.on(0)).toBeNull()
    coat.wear([food('a', '#5C9444')], true)
    for (let pleat = 0; pleat < PLEATS; pleat++) expect(coat.on(pleat)?.id).toBe('a')
    const [r, g, b] = coat.pigments[1]
    expect(g).toBeGreaterThan(Math.max(r, b) + 20)
    coat.wear([], false)
    expect(coat.pigments).toEqual(own)
  })

  it('gives an elder fourteen pleats, each with one food all the way round, in the order the dozen had', () => {
    for (let foods = 1; foods <= OLD_PLEATS; foods++) {
      const worn = Array.from({ length: OLD_PLEATS }, (_, pleat) => wears(pleat, foods, OLD_PLEATS))
      expect(new Set(worn).size).toBe(foods)
      expect(wears(-3, foods, OLD_PLEATS)).toBe(worn[OLD_PLEATS - 3])
      expect(wears(7, foods, OLD_PLEATS)).toBe(wears(-7, foods, OLD_PLEATS))
      if (foods <= PLEATS / 2) for (const pleat of [-2, -1, 0, 1, 2]) expect(wears(pleat, foods, OLD_PLEATS)).toBe(wears(pleat, foods))
    }
  })

  it('gives every food in a dozen a pleat of its own, and never takes one from a newer food', () => {
    for (let foods = 1; foods <= PLEATS; foods++) {
      const worn = Array.from({ length: PLEATS }, (_, pleat) => wears(pleat, foods))
      expect(new Set(worn).size).toBe(foods)
      worn.forEach((food, pleat) => expect([food, foods]).toContain(wears(pleat, foods + 1)))
    }
    expect(wears(-1, 5)).toBe(wears(PLEATS - 1, 5))
  })

  it('keeps a food’s color and serial while others join it', () => {
    const coat = new Coat()
    const a = food('a', '#E5484A')
    coat.wear([a], true)
    const [before] = coat.dyes
    coat.wear([a, food('b', '#5B73BE')], true)
    expect(coat.dyes[0]).toEqual(before)
    expect(coat.dyes[1].serial).not.toBe(before.serial)
    expect(coat.version).toBe(2)
  })

  it('softens every food into the range fur has', () => {
    for (const hex of ['#FF0000', '#00FF00', '#FFFFFF', '#000000', '#E5484A']) {
      const c = pigment(hex)
      expect(Math.max(...c)).toBeLessThanOrEqual(243)
      expect(Math.max(...c)).toBeGreaterThanOrEqual(60)
      expect(c.every(Number.isFinite)).toBe(true)
    }
  })
})

describe('the body', () => {
  it('is widest below the middle, narrows to the tie, and folds only at the top', () => {
    const wide = (y: number, around = Math.PI / 2) => {
      const q = Math.sqrt(1 - y * y)
      const at = form([Math.sin(around) * q, y, Math.cos(around) * q])
      return Math.hypot(at[0], at[2] / 0.88)
    }
    expect(wide(-0.2)).toBeGreaterThan(wide(0.4))
    expect(wide(0.99)).toBeLessThan(0.2)
    const swing = (y: number) => {
      const around = Array.from({ length: 90 }, (_, i) => wide(y, Math.PI / 2 + (i / 90) * Math.PI))
      return Math.max(...around) - Math.min(...around)
    }
    expect(swing(0.7)).toBeGreaterThan(0.06)
    expect(swing(-0.6)).toBeLessThan(0.001)
  })

  it('roots every hair somewhere real', () => {
    const { at, n, comb } = layHairs(4000)
    for (const list of [at, n, comb]) expect(list.every(Number.isFinite)).toBe(true)
    for (let i = 0; i < 4000; i++) expect(Math.hypot(n[i * 4], n[i * 4 + 1], n[i * 4 + 2])).toBeCloseTo(1, 3)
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
      const knot = nib.M[PART.knot]
      const foot = nib.M[PART.footL]
      expect(foot[13]).toBeGreaterThan(-1.25)
      expect(foot[13]).toBeLessThan(-0.7)
      return knot[13] - foot[13]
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
    const [x, y, z] = nib.topknot()
    expect(nib.touch((x * 7) / (7 - z), (y * 7) / (7 - z))?.knot).toBe(true)
    expect(nib.touch(0, 0)?.knot).toBe(false)
  })

  it('leans its glasses back with its face in sleep, at every age, and holds them level awake', () => {
    const nib = new Nib(true)
    for (const age of [0, 1, 2, 3, 4]) {
      nib.p.age.v = nib.p.age.to = age
      nib.p.melt.v = nib.p.melt.to = 0
      expect(Math.abs(tipped(nib))).toBeLessThan(0.05)
      nib.p.melt.v = nib.p.melt.to = 1
      expect(tipped(nib)).toBeLessThan(-0.2)
    }
  })

  it('feels a touch all over the rope an elder has for a topknot, bareheaded and in a hat', () => {
    const nib = new Nib(true)
    const touch = (middle: Vec3) => {
      const [x, y, z] = apply(nib.M[PART.tie], ...middle)
      return nib.touch((x * 7) / (7 - z), (y * 7) / (7 - z))
    }
    const { at, n, count } = layHairs(6000)
    const rope = Array.from({ length: count }, (_, i) => i).filter((i) => Math.floor(at[i * 4 + 3]) === PART.rope)
    nib.still()
    expect(touch([0, 0.52, 0])).toBeNull()
    nib.p.age.v = nib.p.age.to = 4
    nib.pose()
    for (const hatted of [false, true]) {
      nib.hatted = hatted
      for (const i of rope) {
        const [x, y, z, part] = at.subarray(i * 4, i * 4 + 4)
        const lift = part - PART.rope
        const root: Vec3 = hatted && lift ? gather([x, y, z], lift) : [x, y, z]
        const tip = root.map((v, k) => v + n[i * 4 + k] * 0.03) as Vec3
        if (tip[2] > 0) expect(touch(tip)?.knot, `${tip}`).toBe(true)
      }
    }
    for (const hatted of [false, true]) {
      nib.hatted = hatted
      for (const x of [-0.4, -0.2, 0, 0.2, 0.4]) {
        for (const y of [0, 0.4, 0.7, 0.8]) {
          const [px, py, pz] = apply(nib.M[PART.body], ...nib.seat(form(facing(x, y))))
          expect(nib.touch((px * 7) / (7 - pz), (py * 7) / (7 - pz))?.knot, `forehead ${x}, ${y}`).toBe(false)
        }
      }
    }
  })

  it('has an elder\'s pleats laid beside the others: deeper, fourteen of them, and none on the belly', () => {
    const { at, n, old, count } = layHairs(20000)
    let [deepest, creases] = [1, 0]
    for (let i = 0; i < count; i++) {
      if (at[i * 4 + 3] !== PART.body) continue
      const fold = Math.floor(old[i * 4 + 3]) / 63
      const swell = (old[i * 4 + 3] % 1) * 2
      expect(Math.hypot(...old.subarray(i * 4, i * 4 + 3))).toBeCloseTo(1, 4)
      expect(fold).toBeGreaterThanOrEqual(0)
      expect(fold).toBeLessThanOrEqual(1)
      expect(swell).toBeGreaterThan(0.7)
      expect(swell).toBeLessThan(1.35)
      if (at[i * 4 + 1] < -0.4) expect([swell, fold]).toEqual([expect.closeTo(1, 3), expect.closeTo(n[i * 4 + 3], 1)])
      deepest = Math.min(deepest, fold)
      if (fold < 0.5) creases++
    }
    expect(deepest).toBeLessThan(0.1)
    expect(creases).toBeGreaterThan(200)
    const nib = new Nib(true)
    expect(nib.pleats).toBe(PLEATS)
    nib.p.age.v = nib.p.age.to = 4
    nib.pose()
    expect([nib.pleats, nib.old]).toEqual([OLD_PLEATS, 1])
  })

  it('swaps its first topknot for the rope as it becomes an elder', () => {
    const nib = new Nib(true)
    const size = (part: number) => Math.hypot(...nib.M[part].slice(4, 7))
    for (const [age, first, rope] of [[3, true, false], [4, false, true]] as const) {
      nib.p.age.v = nib.p.age.to = age
      nib.pose()
      expect(size(PART.knot) > 0.5).toBe(first)
      expect(size(PART.rope) > 0.5).toBe(rope)
    }
  })

  it('gathers the loose ends of the rope inside the crown of a hat, clear of its rim', () => {
    for (const { at, lift } of TIPS) {
      const [x, y, z] = gather(at, lift)
      expect(Math.hypot(x, z)).toBeLessThan(0.32)
      expect(y).toBeGreaterThan(0.2)
    }
  })

  it('feels a touch from its toes to its crown at every age', () => {
    AGES.forEach((_, age) => {
      const nib = new Nib(true)
      nib.p.age.v = nib.p.age.to = age
      nib.still()
      for (const up of [-1, 0, 1]) {
        const [x, y, z] = apply(nib.M[PART.body], ...nib.seat([0, up, 0]))
        expect(nib.touch((x * 7) / (7 - z), (y * 7) / (7 - z)), `age ${age}, ${up}`).not.toBeNull()
      }
      for (const part of [PART.footL, PART.footR]) {
        const [x, y, z] = apply(nib.M[part], 0, -nib.R[part][1] * 0.8, 0)
        expect(nib.touch((x * 7) / (7 - z), (y * 7) / (7 - z)), `age ${age}, foot`).not.toBeNull()
      }
      const [, y, z] = apply(nib.M[PART.body], 0, -1.1, 0)
      expect(nib.touch(0, (y * 7) / (7 - z)), `age ${age}, fringe`).not.toBeNull()
      expect(nib.touch(0, -1.4), `age ${age}, grass`).toBeNull()
    })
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
