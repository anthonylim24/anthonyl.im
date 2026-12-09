import { FOODS } from './content'
import { formatFigure } from './figures'
import { STICKERS, stickerSide, type FoodId } from './stickers'

/*
 * A day's foods as one heap on the paper under its field: the app's collage (direction 2.4, 2.7).
 * Area follows kilocalories, tilts alternate, neighbours lap by about a fifth, and the first row
 * stands across the field's lower edge. The heap is as large as the paper lets it be, so a page
 * fits its food rather than leaving food off.
 *
 * Plain arithmetic in sheet px: no DOM. The heap is a few loose rows (longer rows first, every
 * other row nudged sideways); each count of rows is tried and the one that lets the stickers be
 * largest wins. A heap that has room under its stickers prints each one's name and kilocalories.
 */

export interface Point {
  x: number
  y: number
}

/** A box on the sheet, in px from its top left corner. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Where a heap may lie, in sheet px. */
export interface HeapRoom extends Box {
  /** Triangles nothing may come within `CLEAR` px of (the resting corner). The field's edge stays above them too. */
  avoid?: readonly (readonly Point[])[]
  /** Px kept free under a heap that leaves foods off, for the line that counts them. */
  more?: number
}

export interface PlacedSticker {
  id: FoodId
  /** Centre of the die-cut box. */
  x: number
  y: number
  /** The die-cut box, level, before its tilt. */
  w: number
  h: number
  tilt: number
  /** Top of its caption, when the heap is captioned. */
  captionY?: number
}

export interface Heap {
  /** In heap order: each lies over the ones before it. */
  stickers: PlacedSticker[]
  /** Foods the room could not hold at the smallest size. Empty unless the room is truly too small. */
  rest: FoodId[]
  /** Where the field's lower edge falls: the line through the first row. */
  edge: number
  /** The top of the highest sticker. */
  top: number
  captioned: boolean
}

/** Neighbours in a row lap by this share of the narrower one's width. */
const LAP = 0.2
/** Rows lap by this share of the mean of their heights. */
const ROW_LAP = 0.16
/** Every other sticker of a row sits this share of its row's height above or below the row's line. */
const JITTER = 0.05
/** No row holds more than this many stickers. */
const ROW_MOST = 6
/** Every other row is nudged sideways by this share of the base. */
const STAGGER = 0.22
/** No sticker's long edge under this many px, unless the room cannot hold even one. */
export const MIN_STICKER = 48
/** The base is at most this share of the room's width: the croissant at about half of it. */
const CAP = 0.34
/** Px kept between anything printed and a triangle of `avoid`. */
export const CLEAR = 10
/** A heap of more foods than this is never captioned: their names would crowd it. */
const CAPTION_MOST = 6
/** Captions are printed when they cost the stickers at most this much of their size. */
const CAPTION_KEEP = 0.8
/**
 * A caption: a name line, a kilocalories line, and the gap above them. Neighbours stand `apart`
 * px clear of each other (a caption's width is never under its print), so two names never read as one.
 */
export const CAPTION = { gap: 4, height: 33, rowGap: 10, apart: 20 } as const
/** Px per character of a caption's name (13.5px semibold) and figure line (12.5px bold), a little generous. */
const NAME_CHAR = 7.3
const KCAL_CHAR = 7

interface Unit {
  id: FoodId
  /** The die-cut box at base 1. */
  w: number
  h: number
  tilt: number
  /** Caption width in px. */
  caption: number
}

function units(foods: readonly FoodId[]): Unit[] {
  return foods.map((id, index) => {
    const meta = STICKERS[id]
    const aspect = meta.w / meta.h
    const side = stickerSide(FOODS[id].kcal, 1)
    const lean = Math.max(3, Math.abs(FOODS[id].pageTilt))
    const caption = Math.max(FOODS[id].name.length * NAME_CHAR, `${formatFigure(FOODS[id].kcal)} kcal`.length * KCAL_CHAR)
    return { id, w: side * Math.sqrt(aspect), h: side / Math.sqrt(aspect), tilt: index % 2 === 0 ? -lean : lean, caption }
  })
}

/**
 * The ways to lay `count` items in rows: no row longer than the one above it or than `ROW_MOST`,
 * and none more than two shorter than the first. Fewest rows first.
 */
export function rowShapes(count: number): number[][] {
  const shapes: number[][] = []
  const grow = (left: number, most: number, shape: number[]) => {
    if (left === 0) shapes.push(shape)
    for (let size = Math.min(left, most); size >= 1 && (shape.length === 0 || size >= shape[0] - 2); size -= 1) {
      grow(left - size, size, [...shape, size])
    }
  }
  grow(count, ROW_MOST, [])
  return shapes.sort((a, b) => a.length - b.length)
}

/** Half the width and height of a w × h box turned by `deg`. */
function halfExtent(w: number, h: number, deg: number): Point {
  const rad = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(rad))
  const s = Math.abs(Math.sin(rad))
  return { x: (w * c + h * s) / 2, y: (w * s + h * c) / 2 }
}

interface Laid {
  stickers: PlacedSticker[]
  /** What each sticker and caption covers, unmoved. */
  boxes: Box[]
  bounds: Box
  /** The first row's line. */
  edge: number
}

/** The heap at base `s` px, its first row's line at y 0 and its rows centred on x 0. */
function lay(us: readonly Unit[], sizes: readonly number[], s: number, phase: 1 | -1, captioned: boolean): Laid {
  const stickers: PlacedSticker[] = []
  const boxes: Box[] = []
  let at = 0
  let line = 0
  let above = 0
  let reachAbove = 0
  sizes.forEach((size, row) => {
    const items = us.slice(at, at + size)
    at += size
    const height = Math.max(...items.map((u) => u.h * s))
    // How far the row's turned stickers reach under its line.
    const reach = Math.max(...items.map((u) => halfExtent(u.w * s, u.h * s, u.tilt).y))
    if (row > 0) {
      line += captioned ? reachAbove + CAPTION.gap + CAPTION.height + CAPTION.rowGap + reach : ((above + height) / 2) * (1 - ROW_LAP)
    }
    above = height
    reachAbove = reach
    const xs: number[] = []
    items.forEach((u, k) => {
      if (k === 0) {
        xs.push(0)
        return
      }
      const p = items[k - 1]
      let step = ((p.w + u.w) * s) / 2 - LAP * Math.min(p.w, u.w) * s
      if (captioned) step = Math.max(step, (p.caption + u.caption) / 2 + CAPTION.apart)
      xs.push(xs[k - 1] + step)
    })
    const first = items[0]
    const last = items[items.length - 1]
    const middle = (xs[0] - (first.w * s) / 2 + xs[xs.length - 1] + (last.w * s) / 2) / 2
    const nudge = sizes.length > 1 ? phase * (row % 2 === 0 ? 1 : -1) * STAGGER * s : 0
    items.forEach((u, k) => {
      const w = u.w * s
      const h = u.h * s
      const x = xs[k] - middle + nudge
      const y = captioned ? line : line + ((k + row) % 2 === 0 ? -1 : 1) * JITTER * height
      const half = halfExtent(w, h, u.tilt)
      const placed: PlacedSticker = { id: u.id, x, y, w, h, tilt: u.tilt }
      boxes.push({ left: x - half.x, top: y - half.y, right: x + half.x, bottom: y + half.y })
      if (captioned) {
        placed.captionY = line + reach + CAPTION.gap
        boxes.push({ left: x - u.caption / 2, top: placed.captionY, right: x + u.caption / 2, bottom: placed.captionY + CAPTION.height })
      }
      stickers.push(placed)
    })
  })
  const bounds = {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.right)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  }
  return { stickers, boxes, bounds, edge: 0 }
}

/** Where across its slack a heap is tried, centred first. */
const ACROSS = [0.5, 0.38, 0.62, 0.26, 0.74, 0.14, 0.86, 0, 1]
/** Px of lift a placement nearer the middle may cost and still be preferred. */
const LIFT_EASE = 4

/** The least y of a triangle over the x interval [a, b], or Infinity where they do not meet. */
function triangleTop(triangle: readonly Point[], a: number, b: number): number {
  const xs = triangle.map((p) => p.x)
  const lo = Math.max(a, Math.min(...xs))
  const hi = Math.min(b, Math.max(...xs))
  if (lo >= hi) return Infinity
  // The triangle's top edge is convex in x: its least value is at an end of the interval or a corner inside it.
  const at = (x: number) => {
    let top = Infinity
    triangle.forEach((p, i) => {
      const q = triangle[(i + 1) % 3]
      const left = Math.min(p.x, q.x)
      const right = Math.max(p.x, q.x)
      if (x < left || x > right) return
      top = Math.min(top, right === left ? Math.min(p.y, q.y) : p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x))
    })
    return top
  }
  return Math.min(at(lo), at(hi), ...triangle.filter((p) => p.x > lo && p.x < hi).map((p) => p.y))
}

/**
 * The laid heap moved into the room: as low as it goes (its spare height is the field's), as
 * near the middle as it goes, clear of `avoid`, with the field's edge above `avoid`. Null if it
 * does not fit. `avoid` lies along the room's foot, so a heap clears it by rising.
 */
function place(laid: Laid, room: HeapRoom): Laid | null {
  const { bounds } = laid
  const slackX = room.right - room.left - (bounds.right - bounds.left)
  const slackY = room.bottom - room.top - (bounds.bottom - bounds.top)
  if (slackX < 0 || slackY < 0) return null
  const avoid = room.avoid ?? []
  const edgeLimit = Math.min(Infinity, ...avoid.flatMap((t) => t.map((p) => p.y))) - CLEAR
  const low = room.bottom - bounds.bottom
  let best: { dx: number; lift: number } | null = null
  for (const t of ACROSS) {
    const dx = room.left + slackX * t - bounds.left
    let lift = Math.max(0, low - edgeLimit)
    for (const box of laid.boxes) {
      for (const triangle of avoid) {
        const top = triangleTop(triangle, box.left + dx - CLEAR, box.right + dx + CLEAR)
        lift = Math.max(lift, box.bottom + low + CLEAR - top)
      }
    }
    if (lift > slackY) continue
    if (!best || lift < best.lift - LIFT_EASE) best = { dx, lift }
  }
  if (!best) return null
  const { dx } = best
  const dy = low - best.lift
  return {
    stickers: laid.stickers.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy, ...(p.captionY === undefined ? {} : { captionY: p.captionY + dy }) })),
    boxes: laid.boxes,
    bounds: { left: bounds.left + dx, top: bounds.top + dy, right: bounds.right + dx, bottom: bounds.bottom + dy },
    edge: dy,
  }
}

/** The largest base at which the foods fit the room, over every count of rows; null if none fits at `floor`. */
function largest(us: readonly Unit[], room: HeapRoom, captioned: boolean, floor: number): { s: number; heap: Laid } | null {
  const cap = CAP * (room.right - room.left)
  if (cap < floor) return null
  let best: { s: number; heap: Laid } | null = null
  for (const sizes of rowShapes(us.length)) {
    for (const phase of [1, -1] as const) {
      const at = (s: number) => place(lay(us, sizes, s, phase, captioned), room)
      let heap = at(cap)
      let s = cap
      if (!heap) {
        let lo = floor
        let hi = cap
        heap = at(lo)
        if (!heap) continue
        s = lo
        for (let i = 0; i < 10 && hi - lo > 0.5; i += 1) {
          const mid = (lo + hi) / 2
          const tried = at(mid)
          if (tried) {
            lo = mid
            heap = tried
            s = mid
          } else hi = mid
        }
      }
      // A clearly larger heap wins; a near tie goes to fewer rows (they were tried first).
      if (!best || s > best.s * 1.02) best = { s, heap }
    }
  }
  return best && { s: best.s, heap: best.heap }
}

/** The long edge of the smallest sticker at base 1. */
const smallestEdge = (us: readonly Unit[]) => Math.min(...us.map((u) => Math.max(u.w, u.h)))

/**
 * The day's foods, in order, as one heap in `room`. Every food is placed whenever the room can
 * hold them all with no sticker's long edge under `MIN_STICKER`; only a room too small for that
 * leaves the last ones off, and never all of them.
 */
export function layoutHeap(foods: readonly FoodId[], whole: HeapRoom): Heap {
  const all = units(foods)
  for (let count = all.length; count >= 1; count -= 1) {
    const us = all.slice(0, count)
    const room = count < all.length ? { ...whole, bottom: whole.bottom - (whole.more ?? 0) } : whole
    const floor = count === 1 ? 1 : MIN_STICKER / smallestEdge(us)
    const plain = largest(us, room, false, floor)
    if (!plain) continue
    const captioned = count <= CAPTION_MOST ? largest(us, room, true, Math.max(floor, plain.s * CAPTION_KEEP)) : null
    const chosen = captioned ?? plain
    return {
      stickers: chosen.heap.stickers,
      rest: foods.slice(count),
      edge: chosen.heap.edge,
      top: chosen.heap.bounds.top,
      captioned: Boolean(captioned),
    }
  }
  return { stickers: [], rest: [...foods], edge: whole.top, top: whole.top, captioned: false }
}

/** The long edge of a heap's smallest sticker, px. */
export function smallestSticker(heap: Heap): number {
  return Math.min(...heap.stickers.map((sticker) => Math.max(sticker.w, sticker.h)))
}

/** A sticker this large or larger reads at a glance. Under it the giant figure gives way first. */
export const COMFORT = 56

export interface PageRoom extends Omit<HeapRoom, 'top'> {
  /** Where the field's words end over a giant figure of `figure` px. */
  top: (figure: number) => number
}

/**
 * The giant figure's size and the heap under it. At `base` the figure is its usual size; where the
 * heap then has room to spare, the figure takes it, up to `max`. Where the heap is short of room
 * (a sticker under `COMFORT`, or a food left off), the figure gives way first, down to `min`, and
 * only as far as that makes the stickers larger; only then do the stickers shrink.
 */
export function fitPage(
  foods: readonly FoodId[],
  room: PageRoom,
  figure: { min: number; base: number; max: number },
): { figure: number; heap: Heap } {
  const at = (size: number) => layoutHeap(foods, { ...room, top: room.top(size) })
  const usual = at(figure.base)
  const roomy = (heap: Heap) => heap.rest.length === 0 && smallestSticker(heap) >= COMFORT
  if (!roomy(usual) && figure.base > figure.min) {
    const least = at(figure.min)
    // As good as the least figure makes it, or comfortable: whichever asks less.
    const good = (heap: Heap) =>
      heap.rest.length <= least.rest.length && smallestSticker(heap) >= Math.min(COMFORT, smallestSticker(least) - 0.5)
    if (!good(usual)) {
      let lo = figure.min
      let hi = figure.base
      let best = least
      while (hi - lo > 2) {
        const mid = Math.round((lo + hi) / 2)
        const heap = at(mid)
        if (good(heap)) {
          lo = mid
          best = heap
        } else hi = mid
      }
      return { figure: lo, heap: best }
    }
  }
  // The food has what room it can use at the usual size: what the paper does not need, the figure takes.
  const rate = room.top(figure.base + 1) - room.top(figure.base)
  const spare = usual.top - room.top(figure.base)
  const grown = Math.min(figure.max, Math.floor(figure.base + (rate > 0 ? spare / rate : 0)))
  if (grown > figure.base) {
    const heap = at(grown)
    if (heap.rest.length === usual.rest.length && smallestSticker(heap) >= smallestSticker(usual) - 0.5) return { figure: grown, heap }
  }
  return { figure: figure.base, heap: usual }
}
