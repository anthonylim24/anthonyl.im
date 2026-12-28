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
  /** What the styles made of it. They count a scrollbar in the width, and `width` does not. */
  wide?: boolean
  /** A phone on its side, which is wide too. */
  sideways?: boolean
}

/** From here the words stand beside the creature instead of under it. */
export const WIDE = 960
/** So they do on a phone on its side, which is too short for them to stand under it. */
export const SIDEWAYS = '(min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'

const isWide = ({ width, wide }: Pick<Screen, 'width' | 'wide'>) => wide ?? width >= WIDE

/** A press shorter than this, in milliseconds, that strays less than this, in pixels, was meant as a tap. */
export const TAP = { ms: 350, px: 18 } as const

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

/** A visitor's place in the story, whatever shape the screen is: under 0 is screens before the chapter holds still, 0 to 1 is how far through it, and over 1 is screens past its end. */
export interface Spot {
  id: ChapterId
  at: number
}

type Stop = Pick<Chapter, 'id' | 'top' | 'height'>

export function spotAt(chapters: readonly Stop[], scroll: number, height: number): Spot | null {
  const here = whereabouts(chapters, scroll, height)
  if (!here) return null
  const c = chapters[here.index]
  const past = scroll - c.top
  const held = Math.max(0, c.height - height)
  if (past < 0) return { id: c.id, at: past / height }
  return { id: c.id, at: past > held ? 1 + (past - held) / height : held && past / held }
}

/** How far down the page a spot is. */
export function scrollOf({ id, at }: Spot, chapters: readonly Stop[], height: number): number | null {
  const c = chapters.find((x) => x.id === id)
  if (!c) return null
  const held = Math.max(0, c.height - height)
  return Math.max(0, c.top + (at < 0 ? at * height : clamp(at) * held + Math.max(0, at - 1) * height))
}

/** Whether the phone was turned between two layouts. An address bar that comes or goes changes the height alone. */
export const turned = (a: Screen, b: Screen) => a.width !== b.width && a.width < a.height !== b.width < b.height

/** Room the creature needs around its center, in radii: the topknot above, toes and grass below, a raised arm to the side. */
const ABOVE = 1.75
/** An elder, which only the growing chapter shows: its topknot at the top of a stretch, and its arms as it dances. */
const ELDER_ABOVE = 3.1
const ELDER_ASIDE = 1.85
const BELOW = 1.3
const ASIDE = 1.5

/** Where the creature stands for a chapter: beside the words on a wide screen, above them on a narrow one. */
export function placeFor({ id, panel }: Pick<Chapter, 'id' | 'panel'>, screen: Screen): Place {
  const { width: w, height: h } = screen
  const [above, aside] = id === 'grow' ? [ELDER_ABOVE, ELDER_ASIDE] : [ABOVE, ASIDE]
  if (id === 'app' && !isWide(screen) && !screen.sideways) {
    /* These words hang from the top, and it stands under them. */
    const head = panel.top + panel.height
    const R = Math.max(48, Math.min((h - head - 12) / (ABOVE + BELOW), w * 0.3, 190))
    return { x: w * 0.5, y: head + R * ABOVE, R, air: { left: 0, right: w, top: head } }
  }
  if (isWide(screen)) {
    const onLeft = panel.left + panel.width / 2 < w / 2
    const free = onLeft ? [panel.left + panel.width, w] : [0, panel.left]
    const room = free[1] - free[0]
    const R = Math.min(room / (2 * aside), (h - 40) / (above + BELOW + (id === 'grow' ? 0.3 : 0.55)), 300) * (id === 'photo' ? 0.62 : 1)
    const x = free[0] + room / 2
    if (screen.sideways && id === 'hero') {
      /* Its foods lie along the bottom, and need most of the grass there is. */
      const foot = h - 62
      const R = Math.min(room / 3, (foot - 8) / (ABOVE + BELOW + 0.35))
      return { x, y: foot - R * BELOW, R, air: { left: free[0], right: free[1], top: 0 } }
    }
    return { x, y: id === 'photo' ? h - R * 2.05 : h - R * (BELOW + 0.34), R, air: { left: free[0], right: free[1], top: 0 } }
  }
  const head = id === 'hero' ? panel.top + panel.height : 16
  const foot = id === 'hero' ? h - 104 : panel.top
  const room = Math.max(120, foot - head)
  const air = { left: 0, right: w, top: head }
  if (id === 'photo') {
    const R = Math.min(w * 0.165, room / 5.2)
    return { x: w / 2, y: foot - R * 1.96, R, air }
  }
  const R = Math.min(w * (id === 'grow' ? 0.27 : 0.3), room / (above + BELOW))
  return { x: w / 2, y: foot - R * (BELOW - 0.12), R, air }
}

/** Where the wide still was painted with the creature. `scripts/littlebite/stills.mjs` paints it at this size. */
const PAINTED = { w: 1440, h: 900, x: 1066, y: 508, R: 239 } as const

/**
 * Where the creature is in the opening's still. The wide one covers its box and keeps to the bottom of it. The tall one is
 * laid so its creature is just where the live one will be, unless it would leave an edge bare (`stood` in Meadow.tsx).
 */
export function paintedAt({ width: w, height: h, wide, sideways }: Pick<Screen, 'width' | 'height' | 'wide' | 'sideways'>, { x, y, R }: Place): Place {
  if (sideways) return { x, y, R: Math.max(R, x / 7, (w - x) / 2.75, y / 2.5, (h - y) / 3) }
  if (!isWide({ width: w, wide })) return { x, y, R: Math.max(R, w * 0.195, y / 6.3, (h - y) / 4.2) }
  const k = Math.max(w / PAINTED.w, h / PAINTED.h)
  return { x: w / 2 + (PAINTED.x - PAINTED.w / 2) * k, y: h - (PAINTED.h - PAINTED.y) * k, R: PAINTED.R * k }
}

/** The painted Nib's outline as circles, in body radii: the body, the slope of its pleats, and the topknot. */
const OUTLINE = [{ up: 0, r: 1.2 }, { up: 0.5, r: 0.87 }, { up: 1.42, r: 0.38 }] as const

/** Whether a point is on the painted Nib, and not on the sky beside its topknot. */
export function onPainted(nib: Place, x: number, y: number): boolean {
  return OUTLINE.some(({ up, r }) => Math.hypot(x - nib.x, y - nib.y + up * nib.R) < r * nib.R)
}

/** Where the photo stands behind it, and how much of the grass its foods may use. */
export function photoRoom({ panel }: Pick<Chapter, 'panel'>, place: Place, screen: Screen, aspect: number) {
  const { width: w, height: h } = screen
  const wide = isWide(screen)
  const onLeft = panel.left + panel.width / 2 < w / 2
  const free = wide ? (onLeft ? [panel.left + panel.width, w] : [0, panel.left]) : [0, w]
  const top = wide ? h * 0.06 : 12
  const bottom = place.y - place.R * 1.5
  const width = Math.min((free[1] - free[0]) * (wide ? 0.72 : 0.9), (bottom - top) * aspect, 760)
  return { x: (free[0] + free[1]) / 2, y: top + width / aspect / 2, width, half: Math.min((free[1] - free[0]) / 2 - 12, place.R * 2.3) }
}
