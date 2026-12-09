import { useEffect, useState } from 'react'
import { stagger } from '../../foundation/motion'
import type { FoodId } from '../../foundation/stickers'

/*
 * The hero's sticker heap, composed by hand (direction 3.1, 2.7): the whole meal from 600px (one
 * table hanging from the wordmark from 900px, the same heap under the copy on a tablet), five
 * stickers on a phone, seven in three rows on a phone long enough to stand them under the copy,
 * four in a row on a phone too short for five. Every renderer reads the same table, so the ghosts,
 * the DOM stickers and the vinyl canvas put each sticker in the same place.
 *
 * A place is in fractions of the heap's box: `x`, `y` its centre (of the box's width and height),
 * `width` its die-cut width (of the box's width), `tilt` in degrees, `z` its height in the heap
 * (higher is on top). The box is `aspect` wide for each unit of height. Its size comes from the
 * window (`Hero.tsx`): the whole hero, heap included, stands in the first screen with a little
 * paper under it. Under 900px the field's lower edge crosses the box at `edge` of its height;
 * from 900px the box hangs from the wordmark's baseline and the field ends where it ends.
 */

export interface HeapPlace {
  id: FoodId
  x: number
  y: number
  width: number
  tilt: number
  z: number
}

export interface HeapTable {
  name: 'wide' | 'tablet' | 'narrow' | 'tall' | 'short'
  /** Width over height of the box. */
  aspect: number
  /** Under 900px: where the field's lower edge crosses the box, from its top, as a fraction of its height. */
  edge: number
  /** The box's width for `<img sizes>`, which cannot read custom properties: never less than it is. */
  boxSizes: string
  /** In the order they are pressed on: croissant, latte, then the rest. */
  places: readonly HeapPlace[]
  /**
   * The one still invitation: after the arrival this sticker rests with a corner lifted, until the
   * visitor first touches a sticker. `at` is the corner, as a grab would take it: a point of the
   * die-cut box from its centre, in fractions of its width and height, before its tilt. `reach` is
   * how far the fold has come in, as a fraction of the sticker's shorter side.
   */
  invite: { id: FoodId; at: readonly [number, number]; reach: number }
}

export const WIDE_QUERY = '(min-width: 900px)'
export const TABLET_QUERY = '(min-width: 600px)'
/** A phone too short for the two-row heap under its copy: a one-row heap. Above it, the five stand at least about 165px tall. */
export const SHORT_QUERY = '(max-width: 599px) and (max-height: 619px)'
/**
 * A phone at least 1.9 times as tall as it is wide: under the copy there is room for a heap about
 * as tall as it is wide, where the two-row heap would leave tomato standing empty over it. Also in
 * index.html (`boot-littlebite`).
 */
export const TALL_QUERY = '(max-width: 599px) and (max-aspect-ratio: 10/19)'

export const HEAP_WIDE: HeapTable = {
  name: 'wide',
  aspect: 1.3,
  edge: 0.8,
  boxSizes: 'calc(min(100vw - 64px, 1312px) * 0.6)',
  places: [
    { id: 'croissant', x: 0.45, y: 0.57, width: 0.5, tilt: -7, z: 6 },
    { id: 'latte', x: 0.76, y: 0.68, width: 0.27, tilt: 6, z: 7 },
    { id: 'beef-noodle-soup', x: 0.64, y: 0.24, width: 0.34, tilt: 5, z: 4 },
    { id: 'rice', x: 0.35, y: 0.35, width: 0.25, tilt: -4, z: 3 },
    { id: 'chicken-curry', x: 0.89, y: 0.43, width: 0.19, tilt: -6, z: 5 },
    { id: 'pancake', x: 0.13, y: 0.6, width: 0.24, tilt: -5, z: 2 },
    { id: 'cupcake', x: 0.31, y: 0.86, width: 0.17, tilt: 4, z: 8 },
    { id: 'bacon', x: 0.58, y: 0.86, width: 0.29, tilt: -3, z: 9 },
    { id: 'scrambled-eggs', x: 0.9, y: 0.84, width: 0.16, tilt: 5, z: 10 },
  ],
  invite: { id: 'pancake', at: [-0.38, 0.32], reach: 0.2 },
}

/** The wide heap under the copy, as wide as the content allows. */
export const HEAP_TABLET: HeapTable = {
  ...HEAP_WIDE,
  name: 'tablet',
  edge: 0.77,
  boxSizes: 'calc(100vw - 64px)',
}

export const HEAP_NARROW: HeapTable = {
  name: 'narrow',
  aspect: 350 / 250,
  edge: 0.45,
  boxSizes: 'min(100vw - 40px, 760px)',
  places: [
    { id: 'croissant', x: 0.343, y: 0.377, width: 0.56, tilt: -7, z: 4 },
    { id: 'latte', x: 0.749, y: 0.32, width: 0.4, tilt: 6, z: 5 },
    { id: 'pancake', x: 0.137, y: 0.759, width: 0.27, tilt: -5, z: 6 },
    { id: 'cupcake', x: 0.49, y: 0.745, width: 0.25, tilt: 4, z: 3 },
    { id: 'bacon', x: 0.829, y: 0.728, width: 0.32, tilt: -3, z: 7 },
  ],
  invite: { id: 'pancake', at: [-0.38, 0.32], reach: 0.2 },
}

/** The phone's heap with a row of bowls behind it: the croissant and the latte still across the field's edge. */
export const HEAP_TALL: HeapTable = {
  name: 'tall',
  aspect: 1.05,
  edge: 0.55,
  boxSizes: 'min(100vw - 40px, 760px)',
  places: [
    { id: 'croissant', x: 0.36, y: 0.5, width: 0.56, tilt: -7, z: 4 },
    { id: 'latte', x: 0.78, y: 0.47, width: 0.38, tilt: 6, z: 5 },
    { id: 'beef-noodle-soup', x: 0.6, y: 0.21, width: 0.37, tilt: 5, z: 2 },
    { id: 'rice', x: 0.28, y: 0.2, width: 0.28, tilt: -4, z: 1 },
    { id: 'pancake', x: 0.15, y: 0.8, width: 0.27, tilt: -5, z: 6 },
    { id: 'cupcake', x: 0.48, y: 0.8, width: 0.23, tilt: 4, z: 3 },
    { id: 'bacon', x: 0.82, y: 0.78, width: 0.31, tilt: -3, z: 7 },
  ],
  invite: { id: 'pancake', at: [-0.38, 0.32], reach: 0.2 },
}

export const HEAP_SHORT: HeapTable = {
  name: 'short',
  aspect: 2.4,
  edge: 0.5,
  boxSizes: 'calc(100vw - 40px)',
  places: [
    { id: 'croissant', x: 0.37, y: 0.47, width: 0.42, tilt: -7, z: 3 },
    { id: 'latte', x: 0.67, y: 0.5, width: 0.31, tilt: 6, z: 4 },
    { id: 'pancake', x: 0.11, y: 0.58, width: 0.22, tilt: -5, z: 2 },
    { id: 'bacon', x: 0.88, y: 0.62, width: 0.24, tilt: -3, z: 5 },
  ],
  invite: { id: 'pancake', at: [-0.38, 0.32], reach: 0.2 },
}

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
}

function tableNow(): HeapTable {
  if (matches(WIDE_QUERY)) return HEAP_WIDE
  if (matches(TABLET_QUERY)) return HEAP_TABLET
  if (matches(SHORT_QUERY)) return HEAP_SHORT
  return matches(TALL_QUERY) ? HEAP_TALL : HEAP_NARROW
}

/** The table for the window as it is now; changes as it crosses 600px or 900px, or a phone turns short or tall. */
export function useHeapTable(): HeapTable {
  const [table, setTable] = useState(tableNow)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const queries = [WIDE_QUERY, TABLET_QUERY, SHORT_QUERY, TALL_QUERY].map((query) => window.matchMedia(query))
    const changed = () => setTable(tableNow())
    for (const query of queries) query.addEventListener('change', changed)
    return () => {
      for (const query of queries) query.removeEventListener('change', changed)
    }
  }, [])
  return table
}

/** Milliseconds after the first press-on that each place is pressed on: the croissant, the latte a fifth of a second later, then the rest a wave apart. */
export function cascade(places: readonly HeapPlace[]): number[] {
  return places.map((_, index) => (index === 0 ? 0 : stagger.pair * 1000 + (index - 1) * CASCADE_WAVE_MS))
}

/** Between the stickers after the pair: a little slower than the page's 60 ms wave, so each press reads. */
export const CASCADE_WAVE_MS = 70

/** `<img sizes>` for a place: its padded file is `1 + 2 × bleed` (1.25) times its die-cut width. */
export function placeSizes(table: HeapTable, place: HeapPlace): string {
  return `calc(${table.boxSizes} * ${Math.round(place.width * 1.25 * 1000) / 1000})`
}
