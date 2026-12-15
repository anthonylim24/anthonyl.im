import { describe, expect, it } from 'vitest'
import { STICKERS } from '../../../foundation/stickers'
import {
  LARGEST_UNIT,
  LAST_BITE,
  TODAY_MEDIUM,
  WEEK_CLEAR,
  WEEK_INSET,
  WEEK_SIDE,
  appTilt,
  dieWidth,
  largest,
  monthName,
  placeSizes,
  placeStyle,
  todayPair,
  weekLetters,
  weekSide,
  weekStyle,
} from '../places'

describe('appTilt', () => {
  it('is the app’s PlateSticker.tilt: the same for a food every time, within six degrees', () => {
    // Worked by hand from the Swift: reduce(5381) { ($0 &* 33) ^ scalar } % 13 - 6.
    expect(appTilt('Croissant')).toBe(5)
    expect(appTilt('Latte')).toBe(-2)
    for (const name of ['Pancake', 'Rice', 'Cupcake', 'Beef noodle soup', '', '김치']) {
      const tilt = appTilt(name)
      expect(Number.isInteger(tilt)).toBe(true)
      expect(Math.abs(tilt)).toBeLessThanOrEqual(6)
      expect(appTilt(name)).toBe(tilt)
    }
  })
})

describe('placing a sticker in a widget', () => {
  it('gives the longer edge the place’s share of the height', () => {
    // The croissant is wider than tall; the cupcake is taller than wide.
    expect(dieWidth('croissant', 0.58)).toBe(0.58)
    const cupcake = STICKERS.cupcake
    expect(dieWidth('cupcake', 0.5)).toBeCloseTo((0.5 * cupcake.w) / cupcake.h, 6)
    expect(dieWidth('cupcake', 0.5)).toBeLessThan(0.5)
  })

  it('writes the center in percent and the width in shares of --u', () => {
    expect(placeStyle('croissant', TODAY_MEDIUM[0])).toEqual({ left: '74%', top: '32%', width: 'calc(var(--u) * 0.7)' })
  })

  it('keeps every day’s sticker inside its own column, clear of its neighbors, at any widget size', () => {
    for (const unit of [140, 167, 205, 236, 300]) {
      // A medium widget is two units and a gap wide; the days share it less a margin each side.
      const column = (unit * 2 + 20 - 2 * unit * (8 / 158)) / 7
      const side = weekSide(column, unit)
      // Neighbors are a column apart, center to center: at least WEEK_CLEAR px of field between them.
      expect(column - side).toBeGreaterThanOrEqual(WEEK_CLEAR)
      // Today's tab is the column less the inset on each hand: its sticker stays on the tab.
      expect(side).toBeLessThanOrEqual(column - 2 * WEEK_INSET * unit)
      // Never taller than the room between the letter and the numeral, and never a speck.
      expect(side).toBeLessThanOrEqual(WEEK_SIDE * unit)
      expect(side).toBeGreaterThan(column / 2)
    }
  })

  it('sizes a day’s sticker by its longer edge, centered in the room under the day’s letter', () => {
    const croissant = weekStyle('croissant')
    const cupcake = weekStyle('cupcake')
    expect(croissant).toMatchObject({ left: '50%', top: '47%' })
    // The croissant is wider than tall: its width is the side. The cupcake is taller: its width is less.
    expect(croissant.width).toMatch(/\* 1\)$/)
    const share = Number(/\* ([\d.]+)\)$/.exec(String(cupcake.width))?.[1])
    expect(share).toBeCloseTo(dieWidth('cupcake', 1), 3)
    expect(share).toBeLessThan(1)
  })

  it('asks for a file as wide as the padded sticker where the widgets are drawn largest', () => {
    const px = Number.parseInt(placeSizes('latte', LAST_BITE.side), 10)
    const die = dieWidth('latte', LAST_BITE.side) * LARGEST_UNIT
    // The die-cut at the largest unit, plus the file's padding on both sides.
    expect(px).toBeGreaterThan(die)
    expect(px).toBeLessThan(die * 1.4)
    expect(placeSizes('latte', LAST_BITE.side)).toMatch(/^\d+px$/)
  })
})

describe('the visitor’s day in the widgets', () => {
  it('shows the latest two foods, the larger first', () => {
    expect(todayPair(['croissant', 'latte'])).toEqual(['croissant', 'latte'])
    // Pancake (243) and then scrambled eggs (105) were stuck on last.
    expect(todayPair(['croissant', 'latte', 'pancake', 'scrambled-eggs'])).toEqual(['pancake', 'scrambled-eggs'])
    expect(todayPair(['latte', 'rice'])).toEqual(['rice', 'latte'])
    expect(todayPair(['cupcake'])).toEqual(['cupcake'])
    expect(todayPair([])).toEqual([])
  })

  it('stands a day on its largest food, and on nothing when it is empty', () => {
    expect(largest(['latte', 'croissant', 'rice'])).toBe('croissant')
    expect(largest(['latte', 'cupcake'])).toBe('cupcake')
    expect(largest([])).toBeUndefined()
  })
})

describe('the widget’s calendar', () => {
  it('prints the seven days ending on today, oldest first', () => {
    // Wednesday, December 9, 2026.
    expect(weekLetters(new Date(2026, 11, 9, 12))).toEqual(['T', 'F', 'S', 'S', 'M', 'T', 'W'])
  })

  it('names the visitor’s month', () => {
    expect(monthName(new Date(2026, 11, 9, 12))).toBe('December')
    expect(monthName(new Date(2027, 0, 1, 12))).toBe('January')
  })
})
