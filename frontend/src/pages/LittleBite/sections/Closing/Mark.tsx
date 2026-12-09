import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { animate, useMotionValue } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { BittenMark } from '../../foundation/BittenMark'
import { CLOSING } from '../../foundation/content'
import { formatFigure } from '../../foundation/figures'
import { Fold } from '../../foundation/Fold'
import { springs, useInViewOnce, useLbMotion } from '../../foundation/motion'
import { Sticker } from '../../foundation/Sticker'
import { dayKcal, useVisitorDay } from '../../foundation/visitorDay'
import {
  MARK_BOX,
  MARK_PAD,
  MARK_SIZE,
  PEEL_HOT,
  PEEL_REST,
  heapSpots,
  markFoldDepth,
  markMaskShapes,
  markPeel,
  markSilhouette,
  pulledPeel,
  stampCorner,
} from './markGeometry'

/*
 * The bitten-sticker mark, large, standing across the closing field's lower edge (direction 3.9).
 * It is the one thing on the page allowed a resting peel, because the peel is the icon: when the
 * mark is 60 percent in view its lower right corner lifts on `gentle` and stays. While Share is
 * hovered or focused (`hot`), or the pointer rests on the corner, it lifts a little further.
 *
 * The corner can be pulled: grab it and the fold follows the hand, let go and it lays back to its
 * resting peel on `gentle`, keeping the hand's speed. Under reduced motion it is drawn peeled from
 * its first frame and never moves by itself: a hand can still pull it (so the stamp under it can be
 * read), and let go, it is back at rest at once.
 *
 * On it lies the visitor's own day: the latest five stickers they stuck on in Stick it on, as a
 * small heap clear of the bites. So the last thing on the page is their page. The disc is a warm
 * white, a little lower at night, so it never glares.
 *
 * Under it, where the corner lifts, the day's figure is printed as a small level stamp: cream on a
 * block of tomato, so it reads on the field and on the paper alike. The figure stands in the
 * stamp's lower right, nearest the corner, under its line: the resting peel hides it, and a pull of
 * a third of the disc uncovers it. (Closing says it for assistive tech.)
 *
 * It is drawn once at `MARK_SIZE` and scaled as a whole by `--mark-k` (set per breakpoint), so
 * `<Fold>`, which works in px, needs no measuring. Its shadow and hairline are flat shapes, not
 * filters: the fold repaints this box while it moves.
 */

const SILHOUETTE = markSilhouette()
const REST = markFoldDepth(PEEL_REST)
const HOT = markFoldDepth(PEEL_HOT)
const INK = '#17130F'
/** The fold's normal, toward the lifted corner. */
const NORMAL = Math.SQRT1_2

/** Where a pull began: the pointer, the peel the corner was at, and box px per screen px. */
interface Grab {
  pointer: number
  x: number
  y: number
  peel: number
  scale: number
}

export function Mark({ hot }: { hot: boolean }) {
  const { reduced } = useLbMotion()
  const ref = useRef<HTMLDivElement>(null)
  const seen = useInViewOnce(ref, 0.6)
  const depth = useMotionValue(reduced ? REST : 0)
  const shape = useId()
  const rim = useId()
  const day = useVisitorDay()
  const heap = heapSpots(day)
  const grab = useRef<Grab | null>(null)
  const [held, setHeld] = useState(false)
  const [near, setNear] = useState(false)

  useEffect(() => {
    // While held the hand sets the depth; on release it lays back, from the hand's speed.
    if (held) return
    if (reduced) {
      depth.set(REST)
      return
    }
    if (!seen) return
    const controls = animate(depth, hot || near ? HOT : REST, springs.gentle)
    return () => controls.stop()
  }, [depth, hot, near, held, reduced, seen])

  const take = (event: PointerEvent<HTMLDivElement>) => {
    if (grab.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = ref.current?.getBoundingClientRect()
    grab.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      peel: markPeel(depth.get()),
      scale: box && box.width > 0 ? MARK_BOX / box.width : 1,
    }
    setHeld(true)
  }

  const pull = (event: PointerEvent<HTMLDivElement>) => {
    const start = grab.current
    if (!start || event.pointerId !== start.pointer) return
    // The hand's travel toward the disc's middle, along the fold's normal, in the box's px.
    const travel = ((start.x - event.clientX) * NORMAL + (start.y - event.clientY) * NORMAL) * start.scale
    depth.set(markFoldDepth(pulledPeel(start.peel, travel)))
  }

  const letGo = (event: PointerEvent<HTMLDivElement>) => {
    if (!grab.current || event.pointerId !== grab.current.pointer) return
    grab.current = null
    setNear(false)
    setHeld(false)
  }

  return (
    <div ref={ref} {...sx(styles.slot)} style={SIZES} aria-hidden="true">
      <div {...sx(styles.scaled)}>
        <span {...sx(styles.stamp)} style={STAMP_AT}>
          <span {...sx(styles.stampLine)}>{CLOSING.stamp}</span>
          <span {...sx(styles.stampFigure)}>{formatFigure(dayKcal(day))}</span>
        </span>
        <Fold width={MARK_BOX} height={MARK_BOX} depth={depth} mask={SILHOUETTE} back="var(--mark-back)">
          <svg {...sx(styles.under)} width={MARK_BOX} height={MARK_BOX} viewBox={`0 0 ${MARK_BOX} ${MARK_BOX}`} focusable="false">
            <mask id={shape} maskUnits="userSpaceOnUse" x="0" y="0" width={MARK_BOX} height={MARK_BOX} dangerouslySetInnerHTML={{ __html: markMaskShapes() }} />
            <mask id={rim} maskUnits="userSpaceOnUse" x="0" y="0" width={MARK_BOX} height={MARK_BOX} dangerouslySetInnerHTML={{ __html: markMaskShapes(1.25) }} />
            {/* The contact shadow: the mark's own shape, set a little down. Then the hairline round its edge. */}
            <rect width={MARK_BOX} height={MARK_BOX} y="7" fill={INK} fillOpacity="0.07" mask={`url(#${shape})`} />
            <rect width={MARK_BOX} height={MARK_BOX} y="3" fill={INK} fillOpacity="0.16" mask={`url(#${shape})`} />
            <rect width={MARK_BOX} height={MARK_BOX} fill={INK} fillOpacity="0.16" mask={`url(#${rim})`} />
          </svg>
          <div {...sx(styles.face)}>
            <BittenMark size={MARK_SIZE} />
          </div>
          <div {...sx(styles.heap)} style={{ maskImage: SILHOUETTE, WebkitMaskImage: SILHOUETTE }}>
            {heap.map((spot) => (
              <span
                key={spot.id}
                {...sx(styles.spot)}
                style={{ left: spot.cx, top: spot.cy, width: spot.width }}
              >
                <Sticker id={spot.id} width="100%" sizes={`${Math.ceil(spot.width * 1.25)}px`} tilt={spot.tilt} decorative />
              </span>
            ))}
          </div>
        </Fold>
        <div
          {...sx(styles.corner, held && styles.cornerHeld)}
          onPointerDown={take}
          onPointerMove={pull}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          onPointerEnter={(event) => event.pointerType === 'mouse' && !reduced && setNear(true)}
          onPointerLeave={() => setNear(false)}
        />
      </div>
    </div>
  )
}

// StyleX wants literals: the three lengths come in as custom properties from markGeometry's numbers.
const SIZES = { '--mark-box': `${MARK_BOX}px`, '--mark-pad': `${MARK_PAD}px`, '--mark-size': `${MARK_SIZE}px` } as CSSProperties
const CORNER = stampCorner()
/** The stamp hangs from its lower right corner, so a longer figure grows away from the lifted corner. */
const STAMP_AT = { right: `${MARK_BOX - CORNER.x}px`, bottom: `${MARK_BOX - CORNER.y}px` } as CSSProperties

const DARK = '@media (prefers-color-scheme: dark)'

const styles = stylex.create({
  // The room the scaled mark takes. Its padding hangs outside the content box, so the disc meets the margin.
  slot: {
    // The disc's stock and its back: warm whites, a little lower on the night paper.
    '--mark-back': { default: '#FBF8F2', [DARK]: '#E4DDD1' },
    position: 'relative',
    flexShrink: 0,
    width: 'calc(var(--mark-box) * var(--mark-k))',
    height: 'calc(var(--mark-box) * var(--mark-k))',
    marginInlineStart: 'auto',
    marginInlineEnd: 'calc(-1 * var(--mark-pad) * var(--mark-k))',
    // Its centre is on the field's edge, or raised by `--mark-lift` (Closing sets it), so less of it hangs on the paper.
    transform: 'translateY(calc(-1 * var(--mark-lift, 0px) * var(--mark-k)))',
    pointerEvents: 'none',
  },
  /*
   * Everything the mark paints lies in its box (the lifted piece folds back over the disc, and a
   * pull stops short of half the disc). The fold's mirrored layers are whole boxes cut down by
   * `clip-path`, which does not shrink what they add to the page's scroll height; this clip does.
   */
  scaled: {
    position: 'relative',
    width: 'var(--mark-box)',
    height: 'var(--mark-box)',
    overflow: 'clip',
    transformOrigin: '0 0',
    transform: 'scale(var(--mark-k))',
  },
  under: {
    position: 'absolute',
    inset: 0,
    display: 'block',
  },
  face: {
    position: 'absolute',
    top: 'var(--mark-pad)',
    left: 'var(--mark-pad)',
    width: 'var(--mark-size)',
    height: 'var(--mark-size)',
    display: 'block',
    color: { default: '#FFFCF6', [DARK]: '#EFE9DF' },
  },
  /*
   * The stamp, in the box's px like everything here; its type is set in screen px (`--stamp-*`,
   * per breakpoint) and divided by the mark's scale, so it reads the same size on every screen.
   * Small type on tomato is white; the figure is large and bold, so it may be cream.
   */
  stamp: {
    '--stamp-figure': { default: '18px', '@media (min-width: 600px)': '21px', '@media (min-width: 1100px)': '24px' },
    '--stamp-line': { default: '11px', '@media (min-width: 600px)': '11.5px', '@media (min-width: 1100px)': '12px' },
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 'calc(3px / var(--mark-k))',
    paddingTop: 'calc(5px / var(--mark-k))',
    paddingBottom: 'calc(4px / var(--mark-k))',
    paddingInline: 'calc(6px / var(--mark-k))',
    borderRadius: 'calc(6px / var(--mark-k))',
    backgroundColor: 'var(--lb-tomato)',
    fontFamily: 'var(--lb-serif)',
    fontSynthesis: 'none',
    whiteSpace: 'nowrap',
  },
  stampFigure: {
    fontFamily: 'var(--lb-serif-display)',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontSize: 'calc(var(--stamp-figure) / var(--mark-k))',
    fontWeight: 900,
    fontVariantNumeric: 'lining-nums tabular-nums',
    letterSpacing: '-0.02em',
    lineHeight: 0.9,
    color: 'var(--lb-cream)',
  },
  stampLine: {
    fontSize: 'calc(var(--stamp-line) / var(--mark-k))',
    fontWeight: 700,
    lineHeight: 1.2,
    color: 'var(--lb-on-tomato)',
  },
  // The visitor's stickers, cut to the disc's silhouette (the same shape the fold's flap takes).
  heap: {
    position: 'absolute',
    inset: 0,
    maskSize: '100% 100%',
    WebkitMaskSize: '100% 100%',
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
  },
  spot: {
    position: 'absolute',
    display: 'block',
    transform: 'translate(-50%, -50%)',
  },
  /*
   * The handle: a round patch over the resting fold, where the lifted piece and the corner it left
   * meet. 176px across at full size, about 100px on a phone. Only it takes the pointer, and only
   * it stops the page scrolling under a finger.
   */
  corner: {
    position: 'absolute',
    left: '235px',
    top: '235px',
    width: '176px',
    height: '176px',
    borderRadius: '50%',
    pointerEvents: 'auto',
    touchAction: 'none',
    cursor: 'grab',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTapHighlightColor: 'transparent',
  },
  cornerHeld: {
    cursor: 'grabbing',
  },
})
