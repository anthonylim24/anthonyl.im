import { useEffect, useId, useRef, type CSSProperties } from 'react'
import { animate, useMotionValue } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { BittenMark } from '../../foundation/BittenMark'
import { Fold } from '../../foundation/Fold'
import { springs, useInViewOnce, useLbMotion } from '../../foundation/motion'
import { MARK_BOX, MARK_PAD, MARK_SIZE, PEEL_HOT, PEEL_REST, markFoldDepth, markMaskShapes, markSilhouette } from './markGeometry'

/*
 * The bitten-sticker mark, large, standing across the closing field's lower edge (direction 3.9).
 * It is the one thing on the page allowed a resting peel, because the peel is the icon: when the
 * mark is 60 percent in view its lower right corner lifts on `gentle` and stays. While Share is
 * hovered or focused (`hot`) it lifts a little further. Under reduced motion it is drawn peeled
 * from its first frame and never changes.
 *
 * It is drawn once at `MARK_SIZE` and scaled as a whole by `--mark-k` (set per breakpoint), so
 * `<Fold>`, which works in px, needs no measuring. Its shadow and hairline are flat shapes, not
 * filters: the fold repaints this box while it moves.
 */

const SILHOUETTE = markSilhouette()
const REST = markFoldDepth(PEEL_REST)
const HOT = markFoldDepth(PEEL_HOT)
const INK = '#17130F'

export function Mark({ hot }: { hot: boolean }) {
  const { reduced } = useLbMotion()
  const ref = useRef<HTMLDivElement>(null)
  const seen = useInViewOnce(ref, 0.6)
  const depth = useMotionValue(reduced ? REST : 0)
  const shape = useId()
  const rim = useId()

  useEffect(() => {
    if (reduced) {
      depth.set(REST)
      return
    }
    if (!seen) return
    const controls = animate(depth, hot ? HOT : REST, springs.gentle)
    return () => controls.stop()
  }, [depth, hot, reduced, seen])

  return (
    <div ref={ref} {...sx(styles.slot)} style={SIZES} aria-hidden="true">
      <div {...sx(styles.scaled)}>
        <Fold width={MARK_BOX} height={MARK_BOX} depth={depth} mask={SILHOUETTE}>
          <svg {...sx(styles.under)} width={MARK_BOX} height={MARK_BOX} viewBox={`0 0 ${MARK_BOX} ${MARK_BOX}`} focusable="false">
            <mask id={shape} maskUnits="userSpaceOnUse" x="0" y="0" width={MARK_BOX} height={MARK_BOX} dangerouslySetInnerHTML={{ __html: markMaskShapes() }} />
            <mask id={rim} maskUnits="userSpaceOnUse" x="0" y="0" width={MARK_BOX} height={MARK_BOX} dangerouslySetInnerHTML={{ __html: markMaskShapes(1.25) }} />
            {/* The contact shadow: the mark's own shape, set a little down. Then the hairline round its edge. */}
            <rect width={MARK_BOX} height={MARK_BOX} y="7" fill={INK} fillOpacity="0.07" mask={`url(#${shape})`} />
            <rect width={MARK_BOX} height={MARK_BOX} y="3" fill={INK} fillOpacity="0.16" mask={`url(#${shape})`} />
            <rect width={MARK_BOX} height={MARK_BOX} fill={INK} fillOpacity="0.16" mask={`url(#${rim})`} />
          </svg>
          <div {...sx(styles.face)}>
            <BittenMark size={MARK_SIZE} fill="#FFFFFF" />
          </div>
        </Fold>
      </div>
    </div>
  )
}

// StyleX wants literals: the three lengths come in as custom properties from markGeometry's numbers.
const SIZES = { '--mark-box': `${MARK_BOX}px`, '--mark-pad': `${MARK_PAD}px`, '--mark-size': `${MARK_SIZE}px` } as CSSProperties

const styles = stylex.create({
  // The room the scaled mark takes. Its padding hangs outside the content box, so the disc meets the margin.
  slot: {
    position: 'relative',
    flexShrink: 0,
    width: 'calc(var(--mark-box) * var(--mark-k))',
    height: 'calc(var(--mark-box) * var(--mark-k))',
    marginInlineStart: 'auto',
    marginInlineEnd: 'calc(-1 * var(--mark-pad) * var(--mark-k))',
    pointerEvents: 'none',
  },
  scaled: {
    width: 'var(--mark-box)',
    height: 'var(--mark-box)',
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
  },
})
