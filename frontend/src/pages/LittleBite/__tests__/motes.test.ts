import { describe, expect, it, vi } from 'vitest'
import { placeFor } from '../chapters'
import type { GL, Program } from '../nib/gl'
import { Motes } from '../nib/motes'

const gl = new Proxy({}, { get: () => () => ({}) }) as unknown as GL

describe('the butterfly', () => {
  it.each([
    ['desktop', { width: 1440, height: 900 }, { left: 72, top: 150, width: 620, height: 680 }],
    ['small window', { width: 960, height: 600 }, { left: 48, top: 120, width: 413, height: 440 }],
    ['phone', { width: 390, height: 844 }, { left: 16, top: 80, width: 358, height: 250 }],
  ])('keeps clear of the opening words on a %s', (_, size, panel) => {
    const screen = { ...size, canvas: size.height }
    const { x, y, R, air } = placeFor({ id: 'hero', panel }, screen)
    const view = { x, y, R, w: size.width, h: size.height }
    let seen = 0
    for (let i = 0; i < 40; i++) {
      const luck = vi.spyOn(Math, 'random').mockReturnValue(i / 40)
      const motes = new Motes(gl, {} as Program)
      for (let t = 0; t < 30; t += 1 / 60) {
        motes.visit(1 / 60, true, view, air ?? null)
        const fly = motes.butterfly
        if (!fly) continue
        seen++
        const overWords = fly.x > panel.left && fly.x < panel.left + panel.width && fly.y > panel.top && fly.y < panel.top + panel.height
        expect(overWords).toBe(false)
      }
      luck.mockRestore()
    }
    expect(seen).toBeGreaterThan(1000)
  })
})
