import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type Ref } from 'react'
import { animate, motion, useMotionValueEvent, useTransform, type MotionValue } from 'motion/react'
import { sx } from '@/styles/merge'
import { SCAN } from '../../foundation/content'
import { springs } from '../../foundation/motion'
import { lbAsset } from '../../foundation/stickers'
import { OUTLINES, PHOTO } from './outlines'
import { print } from './scan.stylex'
import { SCAN_FOODS, TIMELINE, dimAt, traceAt, type ScanFood } from './timeline'

/*
 * The photo print: the meal photo, level, in a reserved 1024 × 771 box. Over it, in this order:
 * the dim, the two raw cutouts at their recorded bounds (so the foods stay lit while the rest
 * dims), the outlines, the name labels and the status label.
 *
 * Every layer reads `p` through `useTransform`, so the print never renders while it is scrubbed,
 * and a still panel is the same print at a fixed `p`.
 */

/** A name tag leans two to four degrees, and the same way every time. */
const TAG_LEAN: Record<ScanFood, number> = { croissant: -3, latte: 2 }

const pct = (value: number, of: number) => `${(value / of) * 100}%`

function photoSet(ext: string): string {
  return [640, 1024, 1600].map((w) => `${lbAsset(`photos/croissant-${w}.${ext}`)} ${w}w`).join(', ')
}

const cutSrc = (id: ScanFood) => lbAsset(`scan/${id}-cut.webp`)

/** From 900px the print is as wide as seven columns or the stage's height allows; under, one column. */
const SIZES = '(min-width: 900px) min(756px, 53vw), min(460px, calc(100vw - 40px))'

/** Resolves once the image has loaded and decoded; also if it fails, so nothing waits on it for ever. */
function settled(img: HTMLImageElement | null): Promise<void> {
  if (!img) return Promise.resolve()
  const decode = () => (typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve())
  if (img.complete) return decode()
  return new Promise((resolve) => {
    const done = () => void decode().then(resolve)
    img.addEventListener('load', done, { once: true })
    img.addEventListener('error', () => resolve(), { once: true })
  })
}

function Tag({ id, p }: { id: ScanFood; p: MotionValue<number> }) {
  const keys = TIMELINE.foods[id]
  const tagRef = useRef<HTMLSpanElement>(null)
  const last = useRef(p.get())
  const tagged = useTransform(p, (v) => (v >= keys.label ? 1 : 0))

  // The label is printed in one frame and pressed. Forward only: scrubbing back just takes it away.
  useMotionValueEvent(p, 'change', (v) => {
    const before = last.current
    last.current = v
    if (before < keys.label && v >= keys.label && tagRef.current) {
      animate(tagRef.current, { scale: [1.06, 1] }, springs.snappy)
    }
  })

  const { labelAt } = OUTLINES[id]
  const spot: CSSProperties = {
    left: pct(labelAt.x, PHOTO.width),
    top: pct(labelAt.y, PHOTO.height),
    transform: `rotate(${TAG_LEAN[id]}deg)`,
  }
  return (
    <span {...sx(print.tagSpot)} style={spot}>
      <motion.span ref={tagRef} {...sx(print.tag)} style={{ opacity: tagged }}>
        {SCAN.labels[id]}
      </motion.span>
    </span>
  )
}

/**
 * A food kept lit while the photo dims: its recorded cutout at its recorded bounds. The cutout
 * file carries the app's own white edge, so it is clipped to the food's outline, and what is lit
 * is exactly what the die line goes around.
 */
function Lit({ id, p, clip }: { id: ScanFood; p: MotionValue<number>; clip: string }) {
  const { bounds, d } = OUTLINES[id]
  const cut = TIMELINE.foods[id].cut
  // Until the cut, when the baked sticker takes its place in the same frame.
  const lit = useTransform(p, (v) => (v < cut ? 1 : 0))
  return (
    <>
      <clipPath id={clip}>
        <path d={d} />
      </clipPath>
      <motion.image
        href={cutSrc(id)}
        x={bounds.x}
        y={bounds.y}
        width={bounds.w}
        height={bounds.h}
        clipPath={`url(#${clip})`}
        style={{ opacity: lit }}
      />
    </>
  )
}

function Outline({ id, p }: { id: ScanFood; p: MotionValue<number> }) {
  const keys = TIMELINE.foods[id]
  const drawn = useTransform(p, (v) => traceAt(v, id))
  // Solid white while it is traced; the dashed kiss-cut once the sticker is cut.
  const solid = useTransform(p, (v) => (v > keys.trace[0] && v < keys.cut ? 1 : 0))
  const dashed = useTransform(p, (v) => (v >= keys.cut ? 1 : 0))
  const d = OUTLINES[id].d
  return (
    <>
      {/* motion's own path drawing: it normalizes the length and moves the dash offset. */}
      <motion.path d={d} {...sx(print.line)} style={{ pathLength: drawn, opacity: solid }} />
      <motion.path d={d} {...sx(print.kiss)} style={{ opacity: dashed }} />
    </>
  )
}

export function PhotoPrint({
  p,
  load,
  onReady,
  ref,
}: {
  /** The track's progress, or a fixed value for a still panel. */
  p: MotionValue<number>
  /** Request the photo and the cutouts. Until then the print is its reserved box. */
  load: boolean
  /** Called once the photo and both cutouts have decoded (or failed). */
  onReady?: () => void
  ref?: Ref<HTMLDivElement>
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const photoRef = useRef<HTMLImageElement>(null)
  const clip = useId()
  const ready = useRef(onReady)
  useEffect(() => {
    ready.current = onReady
  }, [onReady])

  useEffect(() => {
    if (!load) return
    let live = true
    const cuts = SCAN_FOODS.map((id) => {
      const img = new Image()
      img.src = cutSrc(id)
      return settled(img)
    })
    void Promise.all([settled(photoRef.current), ...cuts]).then(() => {
      if (live) ready.current?.()
    })
    return () => {
      live = false
    }
  }, [load])

  // Photo pixels per CSS px, for line weights set in CSS px. Written to the element: no render.
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const set = () => {
      const width = el.clientWidth
      if (width > 0) el.style.setProperty('--lb-scan-k', String(Math.round((PHOTO.width / width) * 1000) / 1000))
    }
    set()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(set)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const dim = useTransform(p, dimAt)
  const looking = useTransform(p, (v) => (v >= TIMELINE.status.looking && v < TIMELINE.status.found ? 1 : 0))
  const found = useTransform(p, (v) => (v >= TIMELINE.status.found ? 1 : 0))

  const setRoot = (el: HTMLDivElement | null) => {
    rootRef.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }

  return (
    <div ref={setRoot} {...sx(print.root)} aria-hidden="true" data-scan-photo="">
      {load && (
        <picture>
          <source type="image/avif" srcSet={photoSet('avif')} sizes={SIZES} />
          <source type="image/webp" srcSet={photoSet('webp')} sizes={SIZES} />
          <img
            ref={photoRef}
            {...sx(print.fill, print.photo)}
            src={lbAsset('photos/croissant-640.jpg')}
            srcSet={photoSet('jpg')}
            sizes={SIZES}
            width={PHOTO.width}
            height={PHOTO.height}
            alt=""
            draggable={false}
            decoding="async"
          />
        </picture>
      )}
      <motion.div {...sx(print.fill, print.dim)} style={{ opacity: dim }} />
      <svg {...sx(print.fill, print.lines)} viewBox={`0 0 ${PHOTO.width} ${PHOTO.height}`} focusable="false">
        {load && SCAN_FOODS.map((id) => <Lit key={id} id={id} p={p} clip={`${clip}-${id}`} />)}
        {SCAN_FOODS.map((id) => (
          <Outline key={id} id={id} p={p} />
        ))}
      </svg>
      {SCAN_FOODS.map((id) => (
        <Tag key={id} id={id} p={p} />
      ))}
      {/* Two labels, not one whose words change: text never cross-fades. */}
      <motion.span {...sx(print.status)} style={{ opacity: looking }}>
        {SCAN.status.looking}
      </motion.span>
      <motion.span {...sx(print.status)} style={{ opacity: found }}>
        {SCAN.status.found}
      </motion.span>
    </div>
  )
}
