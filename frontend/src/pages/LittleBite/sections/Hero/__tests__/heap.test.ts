import { describe, expect, it } from 'vitest'
import { FOOD_IDS, stickerAspect } from '../../../foundation/stickers'
import { turnedHalf } from '../../../foundation/vinyl/geometry'
import { CASCADE_WAVE_MS, HEAP, cascade, type HeapPlace, type HeapTable } from '../heap'

/** A place's box in the heap's frame, in px of a box `width` wide. */
function rectOf(table: HeapTable, place: HeapPlace, width = 1000) {
  const height = width / table.aspect
  const w = place.width * width
  const h = w / stickerAspect(place.id)
  const half = turnedHalf(w, h, (place.tilt * Math.PI) / 180)
  const cx = place.x * width
  const cy = place.y * height
  return { left: cx - half.x, right: cx + half.x, top: cy - half.y, bottom: cy + half.y, w, h, height, cx, cy }
}

/** A point of a place's die-cut box (fractions from its center, before its tilt), in the heap's frame. */
function pointOf(table: HeapTable, place: HeapPlace, at: readonly [number, number], width = 1000) {
  const { w, h, cx, cy } = rectOf(table, place, width)
  const a = (place.tilt * Math.PI) / 180
  const x = at[0] * w
  const y = at[1] * h
  return { x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) }
}

/** Whether a point of the heap's frame falls in a place's (tilted) die-cut box. */
function covers(table: HeapTable, place: HeapPlace, p: { x: number; y: number }, width = 1000) {
  const { w, h, cx, cy } = rectOf(table, place, width)
  const a = (-place.tilt * Math.PI) / 180
  const dx = p.x - cx
  const dy = p.y - cy
  const lx = dx * Math.cos(a) - dy * Math.sin(a)
  const ly = dx * Math.sin(a) + dy * Math.cos(a)
  return Math.abs(lx) < w / 2 && Math.abs(ly) < h / 2
}

function overlap(a: ReturnType<typeof rectOf>, b: ReturnType<typeof rectOf>) {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return x > 0 && y > 0 ? x * y : 0
}

describe('the journal stickers', () => {
  const table = HEAP
  const rects = table.places.map((place) => ({ place, rect: rectOf(table, place) }))

  it('puts each food in it once, with its own height in the heap', () => {
    const ids = table.places.map((place) => place.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(table.places.map((place) => place.z)).size).toBe(ids.length)
    for (const id of ids) expect(FOOD_IDS).toContain(id)
  })

  it('stays between the side margins and inside the room the hero reserves', () => {
    // A tilt may lean a few pixels past the box (direction 2.7).
    const lean = 0.012 * 1000
    for (const { rect } of rects) {
      expect(rect.left).toBeGreaterThan(-lean)
      expect(rect.right).toBeLessThan(1000 + lean)
      expect(rect.top).toBeGreaterThan(-lean)
      expect(rect.bottom).toBeLessThan(rect.height + lean)
    }
  })

  it('makes the croissant the largest', () => {
    const area = ({ rect }: (typeof rects)[number]) => rect.w * rect.h
    const largest = rects.reduce((a, b) => (area(b) > area(a) ? b : a))
    expect(largest.place.id).toBe('croissant')
  })

  it('rests its invitation on a sticker in it, at a corner nothing lies over, inside the box', () => {
    const invitee = table.places.find((place) => place.id === table.invite.id)
    expect(invitee).toBeDefined()
    if (!invitee) return
    const corner = pointOf(table, invitee, table.invite.at)
    const { height } = rectOf(table, invitee)
    expect(corner.x).toBeGreaterThan(0)
    expect(corner.y).toBeLessThan(height)
    for (const place of table.places) {
      if (place.z > invitee.z) expect(covers(table, place, corner), place.id).toBe(false)
    }
    expect(table.invite.reach).toBeGreaterThan(0)
    expect(table.invite.reach).toBeLessThan(0.3)
  })

  it('frames the phone without covering the center of the journal or another sticker', () => {
    for (const a of rects) {
      expect(a.rect.right <= 395 || a.rect.left >= 605, a.place.id).toBe(true)
      for (const b of rects) {
        if (a !== b) expect(overlap(a.rect, b.rect)).toBe(0)
      }
    }
  })

  it('leans every sticker, never straight, never more than eight degrees', () => {
    for (const { place } of rects) {
      expect(place.tilt).not.toBe(0)
      expect(Math.abs(place.tilt)).toBeLessThanOrEqual(8)
    }
  })

  it('presses the croissant on first and the latte a fifth of a second later', () => {
    expect(table.places[0].id).toBe('croissant')
    expect(table.places[1].id).toBe('latte')
  })
})

describe('cascade', () => {
  it('is the croissant, the latte 200 ms later, then the rest a wave apart', () => {
    expect(cascade(HEAP.places)).toEqual([0, 200, 200 + CASCADE_WAVE_MS])
  })
})
