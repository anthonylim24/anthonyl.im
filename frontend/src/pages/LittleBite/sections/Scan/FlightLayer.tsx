import { useEffect, useRef, type RefObject } from 'react'
import { motion, useMotionValueEvent, useTransform, type MotionValue } from 'motion/react'
import { sx } from '@/styles/merge'
import { FOODS } from '../../foundation/content'
import { Fold } from '../../foundation/Fold'
import { Sticker, type StickerHandle, type StickerState } from '../../foundation/Sticker'
import { stickerBleed, stickerFallbackSrc } from '../../foundation/stickers'
import { scan } from './scan.stylex'
import { SCAN_FOODS, TIMELINE, flightAt, flightPose, peelAt, raiseAt, type Box, type FoodPhase, type ScanFood } from './timeline'

/*
 * The two stickers. Each is ONE element for its whole life: cut on the photo, peeled, flown and
 * pressed onto its slot. Its place is a function of `p` alone, so however the track is scrubbed a
 * sticker can never be in two places or in none.
 *
 * It is laid out at its size on the photo, where it is seen largest, and scaled down to its slot.
 */

/** Where the stickers leave from and land, in the stage's own coordinates. Measured, never per frame. */
export interface Geometry {
  from: Record<ScanFood, Box>
  to: Record<ScanFood, Box>
  /** How far the arc is lifted off the straight line, px. */
  lift: number
  /** How far a short stage brings the page up over the photo as the first sticker flies, px. */
  raise: number
}

/** How long after the last move a sticker keeps its `will-change`. */
const SETTLE_MS = 200

const PHASE_STATE: Record<FoodPhase, StickerState> = {
  photo: 'down',
  cut: 'lifted',
  peel: 'lifted',
  flight: 'lifted',
  down: 'down',
}

const round = (value: number) => Math.round(value * 100) / 100

function Flyer({
  id,
  p,
  tick,
  geometry,
  from,
  phase,
  order,
  handle,
}: {
  id: ScanFood
  p: MotionValue<number>
  tick: MotionValue<number>
  geometry: RefObject<Geometry | null>
  from: Box
  phase: FoodPhase
  order: number
  handle: (id: ScanFood, handle: StickerHandle | null) => void
}) {
  const keys = TIMELINE.foods[id]
  const bleed = stickerBleed(id)
  // The fold's box is the padded file's, so the baked shadows are inside the clip.
  const width = from.w * (1 + 2 * bleed)
  const height = from.h * (1 + 2 * bleed)
  const elRef = useRef<HTMLDivElement>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const depth = useTransform(p, (v) => peelAt(v, id))
  const shown = useTransform(p, (v) => (v >= keys.cut ? 1 : 0))
  const transform = useTransform(() => {
    tick.get()
    const at = p.get()
    const g = geometry.current
    if (!g) return 'none'
    // The slot comes up with the page; the photo stays where it is.
    const to = { ...g.to[id], cy: g.to[id].cy - g.raise * raiseAt(at) }
    const pose = flightPose(g.from[id], to, FOODS[id].pageTilt, g.lift, flightAt(at, id))
    // The box as measured now, not as last rendered: a resize moves both in the same frame.
    const half = (1 + 2 * bleed) / 2
    return `translate(${round(pose.x - g.from[id].w * half)}px, ${round(pose.y - g.from[id].h * half)}px) rotate(${round(pose.rotate)}deg) scale(${Math.round(pose.scale * 10000) / 10000})`
  })

  // Promoted while it travels, and only then.
  useMotionValueEvent(transform, 'change', () => {
    const el = elRef.current
    if (!el) return
    if (settle.current === undefined) el.style.willChange = 'transform'
    clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      settle.current = undefined
      el.style.willChange = ''
    }, SETTLE_MS)
  })
  useEffect(() => () => clearTimeout(settle.current), [])

  return (
    <motion.div
      ref={elRef}
      {...sx(scan.flyer)}
      style={{ width, height, zIndex: order, transform, opacity: shown }}
      data-scan-flyer={id}
      data-phase={phase}
    >
      <Fold width={width} height={height} depth={depth} mask={stickerFallbackSrc(id, 'face')}>
        <span {...sx(scan.flyerSticker)} style={{ left: from.w * bleed, top: from.h * bleed }}>
          <Sticker
            ref={(value) => {
              handle(id, value)
            }}
            id={id}
            width={from.w}
            tilt={0}
            state={PHASE_STATE[phase]}
            showGhost={false}
            decorative
          />
        </span>
      </Fold>
    </motion.div>
  )
}

export function FlightLayer({
  p,
  tick,
  geometry,
  boxes,
  phase,
  landed,
  handle,
}: {
  p: MotionValue<number>
  /** Bumped whenever `geometry` is measured again. */
  tick: MotionValue<number>
  geometry: RefObject<Geometry | null>
  /** The stickers' boxes on the photo: their layout size. Null until measured. */
  boxes: Record<ScanFood, Box> | null
  phase: Record<ScanFood, FoodPhase>
  landed: readonly ScanFood[]
  handle: (id: ScanFood, handle: StickerHandle | null) => void
}) {
  return (
    <div {...sx(scan.flight)} aria-hidden="true">
      {boxes &&
        SCAN_FOODS.map((id) => (
          <Flyer
            key={id}
            id={id}
            p={p}
            tick={tick}
            geometry={geometry}
            from={boxes[id]}
            phase={phase[id]}
            // The one in the hand is over everything; on the page the last one down lies on top.
            order={phase[id] === 'peel' || phase[id] === 'flight' ? 9 : 1 + Math.max(landed.indexOf(id), 0)}
            handle={handle}
          />
        ))}
    </div>
  )
}
