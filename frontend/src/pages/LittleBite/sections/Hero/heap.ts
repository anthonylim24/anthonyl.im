import { stagger } from '../../foundation/motion'
import type { FoodId } from '../../foundation/stickers'

// The handset and its three peelable stickers scale together. Positions are
// fractions of the art box and widths describe the die-cut without its bleed.
export interface HeapPlace {
  id: FoodId
  x: number
  y: number
  width: number
  tilt: number
  z: number
}

export interface HeapTable {
  name: string
  aspect: number
  /** In the order they are pressed on: croissant, latte, then the rest. */
  places: readonly HeapPlace[]
  /**
   * The one still invitation: after the arrival this sticker rests with a corner lifted, until the
   * visitor first touches a sticker. `at` is the corner, as a grab would take it: a point of the
   * die-cut box from its center, in fractions of its width and height, before its tilt. `reach` is
   * how far the fold has come in, as a fraction of the sticker's shorter side.
   */
  invite: { id: FoodId; at: readonly [number, number]; reach: number }
}

export const HEAP: HeapTable = {
  name: 'journal',
  aspect: 600 / 640,
  places: [
    { id: 'croissant', x: 0.176, y: 0.21, width: 0.34, tilt: -7, z: 1 },
    { id: 'latte', x: 0.84, y: 0.71, width: 0.28, tilt: 8, z: 2 },
    { id: 'cupcake', x: 0.15, y: 0.8, width: 0.22, tilt: -6, z: 3 },
  ],
  invite: { id: 'croissant', at: [-0.38, 0.32], reach: 0.15 },
}

/** Milliseconds after the first press-on that each place is pressed on: the croissant, the latte a fifth of a second later, then the rest a wave apart. */
export function cascade(places: readonly HeapPlace[]): number[] {
  return places.map((_, index) => (index === 0 ? 0 : stagger.pair * 1000 + (index - 1) * CASCADE_WAVE_MS))
}

/** Between the stickers after the pair: a little slower than the page's 60 ms wave, so each press reads. */
export const CASCADE_WAVE_MS = 70

/** `<img sizes>` for a place: its padded file is `1 + 2 × bleed` (1.25) times its die-cut width. */
export function placeSizes(place: HeapPlace): string {
  const scale = Math.round(place.width * 1.25 * 1000) / 1000
  return `(min-width: 850px) calc(min(54vw, 710px) * ${scale}), calc(min(93vw, 560px) * ${scale})`
}
