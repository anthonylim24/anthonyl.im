import type { ChapterId } from './content'
import type { Place } from './nib/stage'

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** One section of the page, in page pixels, and the box its words take up on screen once it has settled. */
export interface Chapter {
  id: ChapterId
  top: number
  height: number
  panel: Box
}

export interface Screen {
  width: number
  /** The height that is always visible, and the height of the canvas behind it. */
  height: number
  canvas: number
}

/** From here the words stand beside the creature instead of under it. */
export const WIDE = 960

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

/** Which chapter the page is on, and how far through it. A chapter takes over once it fills half the screen. */
export function whereabouts(chapters: readonly Pick<Chapter, 'id' | 'top' | 'height'>[], scroll: number, height: number) {
  let at = 0
  chapters.forEach((c, i) => {
    if (scroll + height * 0.5 >= c.top) at = i
  })
  const c = chapters[at]
  if (!c) return null
  return { id: c.id, index: at, progress: clamp((scroll - c.top) / Math.max(1, c.height - height)) }
}

/** Room the creature needs around its center, in radii: ears and sprig above, toes and grass below, a tail to the side. */
const ABOVE = 1.72
const BELOW = 1.3
const ASIDE = 1.62

/** Where the creature stands for a chapter: beside the words on a wide screen, above them on a narrow one. */
export function placeFor({ id, panel }: Pick<Chapter, 'id' | 'panel'>, screen: Screen): Place {
  const { width: w, height: h } = screen
  if (id === 'app') {
    /* These words hang from the top, and it stands under them. */
    const head = panel.top + panel.height
    const R = Math.max(48, Math.min((h - head) / (ABOVE + 0.9), w * 0.3, 190))
    return { x: w * 0.5, y: Math.min(h * 0.92, head + R * ABOVE), R }
  }
  if (w >= WIDE) {
    const onLeft = panel.left + panel.width / 2 < w / 2
    const free = onLeft ? [panel.left + panel.width, w] : [0, panel.left]
    const room = free[1] - free[0]
    const R = Math.min(room / (2 * ASIDE), (h - 40) / (ABOVE + BELOW + 0.55), 300) * (id === 'photo' ? 0.74 : 1)
    const x = free[0] + room / 2 - R * 0.12
    return { x, y: id === 'photo' ? h - R * 2.12 : h - R * (BELOW + 0.34), R }
  }
  const head = id === 'hero' ? panel.top + panel.height : 16
  const foot = id === 'hero' ? h - 104 : panel.top
  const room = Math.max(120, foot - head)
  if (id === 'photo') {
    const R = Math.min(w * 0.19, room / 4.7)
    return { x: w / 2, y: foot - R * 1.96, R }
  }
  const R = Math.min(w * 0.3, room / (ABOVE + BELOW))
  return { x: w / 2 - R * 0.06, y: foot - R * (BELOW - 0.12), R }
}

/** Where the photo stands behind it, and how much of the grass its foods may use. */
export function photoRoom({ panel }: Pick<Chapter, 'panel'>, place: Place, screen: Screen, aspect: number) {
  const { width: w, height: h } = screen
  const wide = w >= WIDE
  const onLeft = panel.left + panel.width / 2 < w / 2
  const free = wide ? (onLeft ? [panel.left + panel.width, w] : [0, panel.left]) : [0, w]
  const top = wide ? h * 0.06 : 12
  const bottom = place.y - place.R * (wide ? 1.02 : 0.78)
  const width = Math.min((free[1] - free[0]) * (wide ? 0.72 : 0.9), (bottom - top) * aspect, 760)
  return { x: (free[0] + free[1]) / 2, y: top + width / aspect / 2, width, half: Math.min((free[1] - free[0]) / 2 - 12, place.R * 2.3) }
}
