/** What a cell needs from a sticker's die-cut box. */
interface Die {
  w: number
  h: number
}

export interface CellGeometry {
  /** The die-cut's width as a share of the cell's width: the widest sticker of the set fills its cell. */
  width: number
  /** Width over height, as a CSS `aspect-ratio`. */
  aspect: string
  /** Height of the outline path's box, whose width is 1. */
  viewHeight: number
}

/**
 * Sizes one sticker of a set so that every sticker of the set stands at the same height and the
 * widest (by aspect) is exactly as wide as a cell.
 */
export function cellGeometry(die: Die, set: readonly Die[]): CellGeometry {
  const widest = Math.max(...set.map((other) => other.w / other.h))
  const aspect = die.w / die.h
  return {
    width: Math.round((aspect / widest) * 10000) / 10000,
    aspect: `${die.w} / ${die.h}`,
    viewHeight: die.h / die.w,
  }
}
