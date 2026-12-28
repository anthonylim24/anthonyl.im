import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { catalogKey } from '../scene/toyMesh'
import { ITEMS, PAINTS, PLACES, SHAPES, TRAITS, cleanItem, cleanName, cleanPlace, soften, type ItemSpec } from '../world/spec'
import { loadMade, loadWorld, saveWorld } from '../world/worldApi'

/** What the next visit reads back: the value as saved, through the same cleaner. */
const reload = <T>(clean: (raw: unknown) => T | null, value: T): T | null => clean(JSON.parse(JSON.stringify(value)))

/** The same sequence on every run. */
function randomFrom(seed: number) {
  let state = seed
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

const hex = (n: number) => `#${Math.max(0, Math.min(0xffffff, Math.floor(n))).toString(16).padStart(6, '0').toUpperCase()}`
const grey = (v: number) => hex(Math.round(v) * 0x010101)

/** Colors the model writes, weighted toward the ones a cleaner has to move: near black, the ink itself, near white, neon. */
function colourFrom(r: () => number): string {
  const pick = r()
  if (pick < 0.15) return grey(r() * 45)
  if (pick < 0.2) return '#2B2140'
  if (pick < 0.3) return grey(235 + r() * 20)
  if (pick < 0.4) return ['#FF0000', '#00FF00', '#0000FF', '#FF00FF', '#00FFFF', '#FFFF00'][Math.floor(r() * 6)]
  return hex(r() * 0x1000000)
}

/** A color a little lighter or darker than `colour`, so the two sit about 0.04 to 0.08 apart in lightness. */
function beside(colour: string, r: () => number): string {
  const n = parseInt(colour.slice(1), 16)
  const shift = Math.round((10 + r() * 10) * (r() < 0.5 ? -1 : 1))
  const channel = (c: number) => Math.max(0, Math.min(255, c + shift))
  return hex((channel(n >> 16) << 16) | (channel((n >> 8) & 255) << 8) | channel(n & 255))
}

function itemFrom(r: () => number) {
  const tiny = r() < 0.2
  return {
    name: r() < 0.1 ? 'abcdefghij abcdefghij abcde fgh' : `thing ${Math.floor(r() * 100)}`,
    size: r() * 3,
    traits: TRAITS.filter(() => r() < 0.2),
    face: Math.floor(r() * 8) - 1,
    parts: Array.from({ length: 1 + Math.floor(r() * 6) }, () => ({
      shape: SHAPES[Math.floor(r() * SHAPES.length)],
      color: colourFrom(r),
      at: [r() * 8 - 4, r() * 8 - 4, r() * 8 - 4],
      scale: tiny ? [0.08, 0.08, 0.08] : [r() * 3, r() * 3, r() * 3],
      tilt: r() * 400 - 200,
      paint: r() < 0.4 ? PAINTS[Math.floor(r() * PAINTS.length)] : undefined,
      ink: colourFrom(r),
    })),
  }
}

function placeFrom(r: () => number) {
  const floor = colourFrom(r)
  const bottom = colourFrom(r)
  return {
    name: `place ${Math.floor(r() * 100)}`,
    sky: [colourFrom(r), bottom],
    floor,
    dots: r() < 0.5 ? beside(floor, r) : colourFrom(r),
    rug: r() < 0.5 ? beside(floor, r) : colourFrom(r),
    horizonColor: r() < 0.5 ? beside(bottom, r) : colourFrom(r),
    horizon: 'hills',
  }
}

/** Half-way across the item, in body radii, along x or y. */
const reach = (item: ItemSpec) => Math.max(...item.parts.flatMap((p) => [Math.abs(p.at[0]) + p.scale[0], Math.abs(p.at[1]) + p.scale[1]]))

describe('a cleaned spec is clean', () => {
  it('every catalog item and place comes back unchanged from a second clean', () => {
    for (const [key, { spec }] of Object.entries(ITEMS)) {
      const once = reload(cleanItem, spec)!
      expect(reload(cleanItem, once), key).toEqual(once)
    }
    for (const [key, { spec }] of Object.entries(PLACES)) {
      const once = reload(cleanPlace, spec)!
      expect(reload(cleanPlace, once), key).toEqual(once)
    }
  })

  it('an item the model wrote comes back unchanged, about one body radius across and inside every bound', () => {
    const r = randomFrom(42)
    const broken: string[] = []
    for (let i = 0; i < 4000; i++) {
      const raw = itemFrom(r)
      const once = cleanItem(raw)!
      const rules = {
        'cleans to itself': JSON.stringify(reload(cleanItem, once)) === JSON.stringify(once),
        'about one body radius across': reach(once) >= 0.95 && reach(once) <= 2.3,
        'parts placed near the body': once.parts.every((p) => Math.abs(p.at[0]) <= 1.8 && Math.abs(p.at[1]) <= 1.8 && Math.abs(p.at[2]) <= 1.2),
        'parts sized in bounds': once.parts.every((p) => p.scale.every((v) => v >= 0.08 && v <= 1.6) && p.scale[2] <= 1.4),
        'a body, not a sliver': once.parts[0].scale.every((v) => v >= 0.3),
      }
      for (const [rule, kept] of Object.entries(rules)) if (!kept) broken.push(`${rule}: ${JSON.stringify(raw)}`)
    }
    expect(broken).toEqual([])
  })

  it('a place the model wrote comes back unchanged, however close its colors sit', () => {
    const r = randomFrom(7)
    for (let i = 0; i < 4000; i++) {
      const raw = placeFrom(r)
      const once = cleanPlace(raw)!
      expect(reload(cleanPlace, once), JSON.stringify(raw)).toEqual(once)
    }
  })

  it('the ink stays the ink, and nothing else moves twice', () => {
    expect(soften('#000000')).toBe('#2B2140')
    expect(soften('#2B2140')).toBe('#2B2140')
    const r = randomFrom(3)
    for (let i = 0; i < 20000; i++) {
      const once = soften(colourFrom(r))
      expect(soften(once)).toBe(once)
    }
  })

  it('a name cut at its limit keeps no trailing space', () => {
    const name = cleanName('abcdefghij abcdefghij abcde fgh')
    expect(name).toBe('abcdefghij abcdefghij abcde')
    expect(cleanName(name)).toBe(name)
    expect(cleanName(cleanName('İSTANBUL Ünicorn'))).toBe(cleanName('İSTANBUL Ünicorn'))
  })
})

/** Catalog entries as a world saved before December 2026 holds them: cleaned on every load, colors drifting. */
const SAVED_BEFORE = {
  gumball: { name: 'gumball', parts: [{ shape: 'ball', color: '#A6D2F8', at: [0, 0, 0], scale: [1.35, 1.35, 1.35], tilt: 0 }], size: 1, traits: ['bouncy'], face: -1 },
  sunglasses: {
    name: 'sunglasses', size: 1.25, traits: ['glasses'], face: -1,
    parts: [
      { shape: 'box', color: '#5F498D', at: [0, 0, 0], scale: [0.3, 0.3, 0.3], tilt: 0 },
      { shape: 'box', color: '#5F498D', at: [-0.74, -0.06, 0], scale: [0.56, 0.42, 0.14], tilt: 0 },
      { shape: 'box', color: '#5F498D', at: [0.74, -0.06, 0], scale: [0.56, 0.42, 0.14], tilt: 0 },
    ],
  },
  soccerBall: { name: 'soccer ball', parts: [{ shape: 'ball', color: '#EBEBEB', at: [0, 0, 0], scale: [1, 1, 1], tilt: 0, paint: 'patches', ink: '#5F498D' }], size: 1.1, traits: ['bouncy'], face: -1 },
  haunted: {
    name: 'haunted', sky: ['#17132B', '#3B2E5C'], floor: '#4A4470', dots: '#5F589A', rug: '#6CC08B', pattern: 'stripes', horizon: 'trees', horizonColor: '#120E22',
    scenery: ['deadtrees', 'graves', 'mist'], orb: 'moon', orbColor: '#F3EDFF', stars: true, weather: 'fireflies', weatherColor: '#C8FF9E', gravity: 1, slippery: false, dark: true, mood: 'spooky',
  },
}

describe('a saved world', () => {
  beforeEach(() => localStorage.clear())

  it('tests against the old save exactly as it was written', () => {
    // SAVED_BEFORE is what real visitors' storage holds. When a new field
    // makes the test below fail, teach the loader to fill it in; editing the
    // fixture only stops the test from covering old saves.
    expect(createHash('sha256').update(JSON.stringify(SAVED_BEFORE)).digest('hex')).toBe('4dda85e83b37548cc19b8ae73ac83823ffb9c16d83de44ad5a0c095ca55a2145')
  })

  it('reads its catalog toys and places back as the catalog has them', () => {
    saveWorld({ items: [ITEMS.gumball.spec, ITEMS.sunglasses.spec, ITEMS.hoop.spec], place: PLACES.beach.spec })
    const world = loadWorld()!
    expect(world.items).toEqual([ITEMS.gumball.spec, ITEMS.sunglasses.spec, ITEMS.hoop.spec])
    expect(world.place).toEqual(PLACES.beach.spec)
  })

  it('still finds the catalog in a world saved before cleaning was stable, stage models and all', () => {
    localStorage.setItem('lim-world-v1', JSON.stringify({ items: [SAVED_BEFORE.gumball, SAVED_BEFORE.sunglasses, SAVED_BEFORE.soccerBall], place: SAVED_BEFORE.haunted }))
    const world = loadWorld()!
    expect(world.items).toEqual([ITEMS.gumball.spec, ITEMS.sunglasses.spec, ITEMS['soccer ball'].spec])
    expect(world.items.map(catalogKey)).toEqual(['gumball', 'sunglasses', 'soccer ball'])
    expect(world.place).toEqual(PLACES.haunted.spec)
  })

  it('keeps a catalog toy or place the model recolored or reshaped as it was made', () => {
    const gumball = ITEMS.gumball.spec
    const red = cleanItem({ ...gumball, parts: [{ ...gumball.parts[0], color: '#E8505B' }] })!
    const big = cleanItem({ ...gumball, size: 1.6 })!
    const lilac = cleanItem({ ...ITEMS.sunglasses.spec, parts: ITEMS.sunglasses.spec.parts.map((p) => ({ ...p, color: '#5F498D' })), size: 1.3 })!
    const night = cleanPlace({ ...PLACES.beach.spec, sky: ['#101830', '#203060'] })!
    saveWorld({ items: [red, big, lilac], place: night })
    expect(loadWorld()).toMatchObject({ items: [red, big, lilac], place: night })
  })

  it('remembers exactly which things Lim has on, though two share a name', () => {
    const shades = ITEMS.sunglasses.spec
    const lilac = cleanItem({ ...shades, parts: shades.parts.map((p) => ({ ...p, color: '#B79CFF' })) })!
    saveWorld({ items: [shades, ITEMS.crown.spec, lilac], place: null, wornAt: [1, 2] })
    const world = loadWorld()!
    expect(world.wornAt!.map((i) => world.items[i])).toEqual([ITEMS.crown.spec, lilac])
    expect(lilac.name).toBe(shades.name)
  })

  it('wears nothing that is not there to wear, and still finds the rest when a toy is unreadable', () => {
    const items = [null, ITEMS.gumball.spec, ITEMS.crown.spec]
    localStorage.setItem('lim-world-v1', JSON.stringify({ items, wornAt: [0, 1, 2, 9, '2', null] }))
    const world = loadWorld()!
    expect(world.wornAt!.map((i) => world.items[i])).toEqual([ITEMS.crown.spec])
    localStorage.setItem('lim-world-v1', JSON.stringify({ items, wornAt: 'crown' }))
    expect(loadWorld()!.wornAt).toEqual([])
  })

  it('dresses Lim from a world saved with only the names, one thing to a slot', () => {
    const items = [ITEMS.sunglasses.spec, ITEMS.sunglasses.spec, ITEMS.crown.spec]
    const worn = [ITEMS.sunglasses.spec.name, ITEMS.crown.spec.name]
    localStorage.setItem('lim-world-v1', JSON.stringify({ items, worn }))
    expect(loadWorld()!.wornAt).toEqual([2, 0])
    // Saved as wearing nothing: the names don't bring it back.
    localStorage.setItem('lim-world-v1', JSON.stringify({ items, worn, wornAt: [] }))
    expect(loadWorld()!.wornAt).toEqual([])
  })

  it('looks the same on every visit', () => {
    const made = cleanItem({ name: 'snail', parts: [{ shape: 'bean', color: '#B9E59B', scale: [0.2, 0.1, 0.1] }, { shape: 'ball', color: '#111111', at: [0.3, 0.2, 0], scale: [0.1, 0.1, 0.1] }] })!
    const place = cleanPlace({ name: 'candy land', sky: ['#FFC7E3', '#FFF3C4'], floor: '#FFE0F0', dots: '#FFD6EA' })!
    saveWorld({ items: [ITEMS.teddy.spec, ITEMS.drum.spec, made], place })
    const first = loadWorld()!
    for (let visit = 0; visit < 3; visit++) {
      saveWorld(loadWorld()!)
      expect(loadWorld()).toEqual(first)
    }
  })

  it('reads made things back the same way', () => {
    const snail = cleanItem({ name: 'snail', parts: [{ shape: 'bean', color: '#B9E59B' }] })!
    localStorage.setItem('lim-made-v1', JSON.stringify({ items: [snail, SAVED_BEFORE.gumball], places: [SAVED_BEFORE.haunted] }))
    expect(loadMade()).toEqual({ items: [snail, ITEMS.gumball.spec], places: [PLACES.haunted.spec] })
  })
})
