import { describe, expect, it } from 'vitest'
import { ITEMS, PAINTS, PLACES, SHAPES, TRAITS, cleanItem, cleanName, cleanPlace, soften, type ItemSpec } from '../world/spec'

/** What the next visit reads back: the value as saved, through the same cleaner. */
const reload = <T>(clean: (raw: unknown) => T | null, value: T): T | null => clean(JSON.parse(JSON.stringify(value)))

/** The same sequence on every run. */
function randomFrom(seed: number) {
  let state = seed
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

const hex = (n: number) => `#${Math.max(0, Math.min(0xffffff, Math.floor(n))).toString(16).padStart(6, '0').toUpperCase()}`
const grey = (v: number) => hex(Math.round(v) * 0x010101)

/** Colours the model writes, weighted toward the ones a cleaner has to move: near black, the ink itself, near white, neon. */
function colourFrom(r: () => number): string {
  const pick = r()
  if (pick < 0.15) return grey(r() * 45)
  if (pick < 0.2) return '#2B2140'
  if (pick < 0.3) return grey(235 + r() * 20)
  if (pick < 0.4) return ['#FF0000', '#00FF00', '#0000FF', '#FF00FF', '#00FFFF', '#FFFF00'][Math.floor(r() * 6)]
  return hex(r() * 0x1000000)
}

/** A colour a little lighter or darker than `colour`, so the two sit about 0.04 to 0.08 apart in lightness. */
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
    for (let i = 0; i < 4000; i++) {
      const raw = itemFrom(r)
      const once = cleanItem(raw)!
      expect(reload(cleanItem, once), JSON.stringify(raw)).toEqual(once)
      expect(reach(once)).toBeGreaterThanOrEqual(0.95)
      expect(reach(once)).toBeLessThanOrEqual(2.3)
      for (const part of once.parts) {
        for (const v of part.at.slice(0, 2)) expect(Math.abs(v)).toBeLessThanOrEqual(1.8)
        expect(Math.abs(part.at[2])).toBeLessThanOrEqual(1.2)
        for (const v of part.scale) {
          expect(v).toBeGreaterThanOrEqual(0.08)
          expect(v).toBeLessThanOrEqual(1.6)
        }
        expect(part.scale[2]).toBeLessThanOrEqual(1.4)
      }
      for (const v of once.parts[0].scale) expect(v).toBeGreaterThanOrEqual(0.3)
    }
  })

  it('a place the model wrote comes back unchanged, however close its colours sit', () => {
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
