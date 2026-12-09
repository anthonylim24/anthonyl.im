/** Where a sticker lies, as an offset from its cell: px, a scale and degrees. */
export interface Pose {
  x: number
  y: number
  scale: number
  rotate: number
}

export const HOME: Pose = { x: 0, y: 0, scale: 1, rotate: 0 }
