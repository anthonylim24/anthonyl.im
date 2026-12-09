/*
 * The closing's mark as numbers. Pure: no DOM.
 *
 * The mark is the app icon's bitten disc (foundation/BittenMark: a disc of radius 21 centred at
 * (31, 33) in a 42-unit box from (10, 12), with three bites out of its upper right). Here it is
 * drawn at `MARK_SIZE` px inside a box padded by `MARK_PAD` on every side, so its contact shadow
 * and hairline have room and `<Fold>` (whose box is its clip) cuts none of them off.
 */

/** Px across the mark at scale 1. */
export const MARK_SIZE = 420
/** Px of clear room round it inside the fold's box. */
export const MARK_PAD = 12
/** The fold's box, a square. */
export const MARK_BOX = MARK_SIZE + 2 * MARK_PAD

/** The resting peel and the peel while Share is hovered or focused, as fractions of the disc (direction 3.9). */
export const PEEL_REST = 0.16
export const PEEL_HOT = 0.24

const UNIT = MARK_SIZE / 42
/** The disc, in the padded box's px. */
export const DISC = { cx: MARK_PAD + (31 - 10) * UNIT, cy: MARK_PAD + (33 - 12) * UNIT, r: 21 * UNIT } as const
/** The three bites, in the padded box's px. */
export const BITES = [
  { cx: 50.5, cy: 19.1, r: 9.5 },
  { cx: 41.5, cy: 10.7, r: 7.8 },
  { cx: 55.6, cy: 29.6, r: 7.6 },
].map((bite) => ({ cx: MARK_PAD + (bite.cx - 10) * UNIT, cy: MARK_PAD + (bite.cy - 12) * UNIT, r: bite.r * UNIT }))

/**
 * `<Fold>` measures depth from its box's corner, as a fraction of the box's span along the fold
 * normal. A disc does not reach its box's corner, so a small depth would lift nothing. This turns
 * a peel measured on the disc itself (0 = the fold line touches the disc's rim, 1 = it has crossed
 * the whole disc) into the depth `<Fold>` wants, for a fold from the lower right corner.
 */
export function markFoldDepth(peel: number, angleDeg = 45): number {
  if (!(peel > 0)) return 0
  const rad = (angleDeg * Math.PI) / 180
  const nx = Math.cos(rad)
  const ny = Math.sin(rad)
  const span = MARK_BOX * (nx + ny)
  // From the corner back to the disc's rim, along the normal.
  const gap = span - (DISC.cx * nx + DISC.cy * ny + DISC.r)
  return (gap + Math.min(peel, 1) * 2 * DISC.r) / span
}

const circle = (c: { cx: number; cy: number; r: number }, grow: number, fill: string) =>
  `<circle cx='${round(c.cx)}' cy='${round(c.cy)}' r='${round(c.r + grow)}' fill='${fill}'/>`
const round = (value: number) => Math.round(value * 100) / 100

/** The inside of an SVG `<mask>` for the bitten disc; `grow` px fattens the disc and thins the bites (a hairline's outer edge). */
export function markMaskShapes(grow = 0): string {
  return circle(DISC, grow, '#fff') + BITES.map((bite) => circle(bite, -grow, '#000')).join('')
}

/** The mark's silhouette in its padded box as a CSS `url(...)`, for `<Fold mask>`: the flap and its shade take the disc's shape. */
export function markSilhouette(): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${MARK_BOX}' height='${MARK_BOX}' viewBox='0 0 ${MARK_BOX} ${MARK_BOX}'>` +
    `<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${MARK_BOX}' height='${MARK_BOX}'>${markMaskShapes()}</mask>` +
    `<rect width='${MARK_BOX}' height='${MARK_BOX}' mask='url(#m)'/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
