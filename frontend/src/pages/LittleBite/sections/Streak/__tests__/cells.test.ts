import { describe, expect, it } from 'vitest'
import { STICKERS, STREAK_IDS } from '../../../foundation/stickers'
import { cellGeometry } from '../cells'

describe('cellGeometry', () => {
  const set = STREAK_IDS.map((id) => STICKERS[id])

  it('stands every sticker of the set at one height, the widest filling its cell', () => {
    const cells = set.map((die) => cellGeometry(die, set))
    expect(Math.max(...cells.map((cell) => cell.width))).toBe(1)
    // height = width / aspect is the same for all six.
    const heights = cells.map((cell, index) => cell.width / (set[index].w / set[index].h))
    for (const height of heights) expect(height).toBeCloseTo(heights[0], 3)
    for (const cell of cells) expect(cell.width).toBeGreaterThan(0.5)
  })

  it('gives the outline path its own box', () => {
    expect(cellGeometry({ w: 300, h: 400 }, [{ w: 300, h: 400 }])).toEqual({ width: 1, aspect: '300 / 400', viewHeight: 400 / 300 })
  })
})
