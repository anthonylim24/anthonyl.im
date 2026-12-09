import { describe, expect, it } from 'vitest'
import { FOODS } from '../../../foundation/content'
import { FOOD_IDS, STICKERS, stickerAspect } from '../../../foundation/stickers'
import { turnedHalf } from '../../../foundation/vinyl/geometry'
import { CASCADE_WAVE_MS, HEAP_NARROW, HEAP_SHORT, HEAP_TABLET, HEAP_TALL, HEAP_WIDE, cascade, type HeapPlace, type HeapTable } from '../heap'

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

/** A point of a place's die-cut box (fractions from its centre, before its tilt), in the heap's frame. */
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

describe.each([HEAP_WIDE, HEAP_TABLET, HEAP_NARROW, HEAP_TALL, HEAP_SHORT])('the $name heap', (table) => {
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

  it('stands the croissant and the latte across the field’s lower edge', () => {
    const edge = table.edge * rects[0].rect.height
    for (const id of ['croissant', 'latte']) {
      const found = rects.find(({ place }) => place.id === id)
      expect(found?.rect.top).toBeLessThan(edge)
      expect(found?.rect.bottom).toBeGreaterThan(edge)
    }
  })

  it('is one heap: every sticker laps another', () => {
    for (const a of rects) {
      const laps = rects.some((b) => b !== a && overlap(a.rect, b.rect) > 0)
      expect(laps, a.place.id).toBe(true)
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

describe('the tables', () => {
  it('show all nine foods from 600px, seven on a long phone, five on a phone and four in a row on a short one', () => {
    expect(HEAP_WIDE.places).toHaveLength(FOOD_IDS.length)
    expect(HEAP_TABLET.places).toEqual(HEAP_WIDE.places)
    expect(HEAP_TALL.places).toHaveLength(7)
    expect(HEAP_NARROW.places).toHaveLength(5)
    expect(HEAP_SHORT.places).toHaveLength(4)
    expect(HEAP_TALL.aspect).toBeLessThan(HEAP_NARROW.aspect)
    expect(HEAP_SHORT.aspect).toBeGreaterThan(HEAP_NARROW.aspect)
    for (const place of HEAP_WIDE.places) expect(STICKERS[place.id]).toBeDefined()
  })

  it('give the whole meal room by what each food weighs: the heavier half is the larger, on the whole', () => {
    const area = (place: HeapPlace) => place.width * place.width * (1 / stickerAspect(place.id))
    const byKcal = [...HEAP_WIDE.places].sort((a, b) => FOODS[b.id].kcal - FOODS[a.id].kcal)
    const half = Math.floor(byKcal.length / 2)
    const mean = (places: HeapPlace[]) => places.reduce((sum, place) => sum + area(place), 0) / places.length
    expect(mean(byKcal.slice(0, half))).toBeGreaterThan(mean(byKcal.slice(-half)))
  })
})

describe('cascade', () => {
  it('is the croissant, the latte 200 ms later, then the rest a wave apart', () => {
    expect(cascade(HEAP_WIDE.places)).toEqual([0, 200, ...Array.from({ length: 7 }, (_, i) => 200 + (i + 1) * CASCADE_WAVE_MS)])
  })
})
