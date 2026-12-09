import { describe, expect, it } from 'vitest'
import { STICKERS } from '../../../foundation/stickers'
import { LAST_BITE, TODAY_SMALL, appTilt, dieWidth, monthName, placeSizes, placeStyle, weekLetters } from '../places'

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
    // The croissant is wider than tall; rice is taller than wide.
    expect(dieWidth('croissant', 0.58)).toBe(0.58)
    const rice = STICKERS.rice
    expect(dieWidth('rice', 0.5)).toBeCloseTo((0.5 * rice.w) / rice.h, 6)
    expect(dieWidth('rice', 0.5)).toBeLessThan(0.5)
  })

  it('writes the centre in percent and the width in shares of --u', () => {
    expect(placeStyle('croissant', TODAY_SMALL[0])).toEqual({ left: '26%', top: '97%', width: 'calc(var(--u) * 0.58)' })
  })

  it('asks for a file as wide as the padded sticker at full size', () => {
    const px = Number.parseInt(placeSizes('latte', LAST_BITE.side), 10)
    // 0.98 of 158px, plus the file's padding on both sides.
    expect(px).toBeGreaterThan(155)
    expect(px).toBeLessThan(200)
    expect(placeSizes('latte', LAST_BITE.side)).toMatch(/^\d+px$/)
  })
})

describe('the widget’s calendar', () => {
  it('prints the seven days ending on today, oldest first', () => {
    // Wednesday 9 December 2026.
    expect(weekLetters(new Date(2026, 11, 9, 12))).toEqual(['T', 'F', 'S', 'S', 'M', 'T', 'W'])
  })

  it('names the visitor’s month', () => {
    expect(monthName(new Date(2026, 11, 9, 12))).toBe('December')
    expect(monthName(new Date(2027, 0, 1, 12))).toBe('January')
  })
})
