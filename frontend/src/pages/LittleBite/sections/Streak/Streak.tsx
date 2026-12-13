import { useEffect, useRef, useState, type CSSProperties } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { SECTION_IDS, STREAK } from '../../foundation/content'
import { stagger, useInViewOnce, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle } from '../../foundation/Sticker'
import { lbAsset, STICKERS, STREAK_IDS } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { Measure, SectionHead } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { cellGeometry } from './cells'

/*
 * Streak (storyboard 8): six cells in sticker order. The first three are earned: pressed on in
 * turn, 200 ms apart, once, when half the row is in view. The last three are still on the sheet:
 * each sticker's own silhouette as a dashed die line around its number of days.
 *
 * An earned badge answers the hand, a finger or a mouse alike: pressed, it is held up off the page,
 * and let go, it is pressed on again. Under a mouse it also lifts a little on hover. A finger that
 * goes on to scroll the page lets it down where it was (the browser cancels the press), so a badge
 * never stops the page scrolling. That is play and says nothing new, so the badges stay out of the
 * tab order. Nothing moves until touched; under reduced motion they only sit there.
 */

/** The streak today: the days of the last sticker earned. */
const STREAK_DAY = STREAK.days[STREAK.earned - 1]

const CELLS = STREAK_IDS.map((id, index) => ({
  id,
  days: STREAK.days[index],
  earned: index < STREAK.earned,
  tilt: STREAK.tilts[index] ?? 0,
  ...cellGeometry(STICKERS[id], STREAK_IDS.map((other) => STICKERS[other])),
}))

export function Streak() {
  const id = SECTION_IDS.streak
  const { reduced } = useLbMotion()
  const row = useRef<HTMLUListElement>(null)
  const inView = useInViewOnce(row, 0.5)
  const handles = useRef<(StickerHandle | null)[]>([])
  const pressed = useRef(new Set<number>())
  const [down, setDown] = useState<readonly number[]>([])
  // The badge under the mouse, and the badge held by a press. A release presses it on and leaves it
  // down until the mouse leaves and comes back.
  const [hover, setHover] = useState<number | null>(null)
  const [held, setHeld] = useState<number | null>(null)

  useEffect(() => {
    if (!inView || reduced) return
    let live = true
    handles.current.forEach((handle, index) => {
      if (!handle || pressed.current.has(index)) return
      void Promise.all([handle.decoded, wait(index * stagger.pair)]).then(() => {
        if (!live || pressed.current.has(index)) return
        pressed.current.add(index)
        setDown((list) => [...list, index])
        void handle.pressOn()
      })
    })
    return () => {
      live = false
    }
  }, [inView, reduced])

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.section)}>
      <div {...sx(frame.container, styles.stack)}>
        <SectionHead id={`${id}-title`} title={STREAK.title} figure={<Measure unit={STREAK.figureWord} figure={String(STREAK_DAY)} unitFirst />} />
        <div {...sx(styles.measure)}>
          <ul ref={row} {...sx(styles.row)}>
            {CELLS.map((cell, index) => (
              <li key={cell.id} {...sx(styles.cell, cell.earned && styles.earned)}>
                {cell.earned && (
                  <img {...sx(styles.plate)} alt="" loading="lazy" src={lbAsset('plate.webp')} width={944} height={944} />
                )}
                <span {...sx(styles.shape)} style={{ '--w': cell.width } as CSSProperties}>
                  {cell.earned ? (
                    <span
                      {...sx(styles.badge)}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse' && !reduced && down.includes(index)) setHover(index)
                      }}
                      onPointerLeave={() => setHover((was) => (was === index ? null : was))}
                      onPointerDown={(event) => {
                        if (reduced || !down.includes(index) || (event.pointerType === 'mouse' && event.button !== 0)) return
                        // A mouse let go outside the badge still lets go of it.
                        if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId)
                        setHeld(index)
                      }}
                      onPointerUp={() => {
                        if (held !== index) return
                        setHeld(null)
                        setHover(null)
                        void handles.current[index]?.pressOn()
                      }}
                      onPointerCancel={() => setHeld((was) => (was === index ? null : was))}
                    >
                      <Sticker
                        ref={(handle) => {
                          handles.current[index] = handle
                        }}
                        id={cell.id}
                        width="100%"
                        sizes="(min-width: 900px) 210px, 150px"
                        tilt={cell.tilt}
                        state={reduced || down.includes(index) ? (held === index ? 'held' : hover === index ? 'lifted' : 'down') : 'ghost'}
                      />
                    </span>
                  ) : (
                    <>
                      <svg
                        {...sx(styles.die)}
                        viewBox={`0 0 1 ${cell.viewHeight}`}
                        preserveAspectRatio="none"
                        aria-hidden="true"
                        focusable="false"
                      >
                        <path d={STICKERS[cell.id].outline} {...sx(styles.dieLine)} vectorEffect="non-scaling-stroke" />
                      </svg>
                      <span {...sx(text.figureLarge, tone.muted, styles.days)} style={{ aspectRatio: cell.aspect }}>
                        <span aria-hidden="true">{cell.days}</span>
                        <span {...sx(layout.srOnly)}>{`${STICKERS[cell.id].name}, not earned yet`}</span>
                      </span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

const styles = stylex.create({
  section: {
    boxSizing: 'border-box',
    // No `content-visibility: auto`: its size estimate is exact at one width only, and where it is
    // off, a browser without scroll anchoring (Safari) jumps when the section renders above the viewport.
  },
  stack: {
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '20px', '@media (min-width: 900px)': '28px' },
  },
  // The box the cells are measured against (`cqi`).
  measure: {
    containerType: 'inline-size',
    paddingTop: { default: '24px', '@media (min-width: 900px)': '44px' },
  },
  /*
   * A cell is as wide as the widest sticker and every sticker is the same height, so the six read
   * as one collection. Under 900px: three to a row, 100px cells on a 390px phone. From 900px: one
   * row of 168px cells, 32px apart, narrower only where the row would not fit.
   */
  row: {
    '--gap': { default: '25px', '@media (min-width: 600px)': '32px' },
    '--cell': {
      default: 'min(168px, calc((100cqi - 2 * var(--gap)) / 3))',
      '@media (min-width: 900px)': 'min(168px, calc((100cqi - 5 * var(--gap)) / 6))',
    },
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(3, var(--cell))',
      '@media (min-width: 900px)': 'repeat(6, var(--cell))',
    },
    columnGap: 'var(--gap)',
    rowGap: { default: '28px', '@media (min-width: 600px)': '40px' },
    // From 900px the six stand across the whole content width, under the head's rule.
    justifyContent: { default: 'space-between', '@media (min-width: 600px)': 'start', '@media (min-width: 900px)': 'space-between' },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  cell: {
    position: 'relative',
    aspectRatio: '1',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  earned: { padding: '14%' },
  plate: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    borderRadius: '50%',
    boxShadow: '0 3px 6px #08133226',
    pointerEvents: 'none',
  },
  // The die-cut's level box: `--w` is its share of the cell's width.
  shape: {
    position: 'relative',
    display: 'block',
    width: 'calc(100% * var(--w))',
  },
  // A press lands on the badge, a pan goes on to the page.
  badge: {
    display: 'block',
    touchAction: 'manipulation',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTapHighlightColor: 'transparent',
  },
  die: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
  },
  dieLine: {
    fill: 'none',
    stroke: 'var(--lb-ink)',
    strokeOpacity: 0.4,
    strokeWidth: '1.5px',
    strokeDasharray: '6 5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  // Reserves the silhouette's box and sets the number in its middle.
  days: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
})
