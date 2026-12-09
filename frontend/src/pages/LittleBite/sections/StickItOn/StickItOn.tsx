import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { Stamp } from '../../foundation/Buttons'
import { FOOD_ORDER, FOODS, SECTION_IDS, STICK_IT_ON, WALL_SPOTS, sampleDays } from '../../foundation/content'
import { DayPage } from '../../foundation/DayPage'
import { dayTotals, goalLineText } from '../../foundation/dayMath'
import { stagger, useInViewOnce, useLbMotion, wait } from '../../foundation/motion'
import { Sticker } from '../../foundation/Sticker'
import { stickerAspect, stickerFallbackSrc, type FoodId } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { formatFigure } from '../../foundation/figures'
import { text, tone } from '../../foundation/type.stylex'
import { Piece, type PieceHandle } from './Piece'
import { HOME, type Pose } from './pose'
import {
  FIXED,
  canGrab,
  canReset,
  initialStickState,
  intended,
  statusOf,
  stickReducer,
  type Move,
  type Said,
  type StickAction,
  type StickState,
} from './stickState'

/*
 * Stick it on (direction 3.4): a playable day page. The wide tomato field with the day's one
 * figure, the wall of nine spots across its lower edge, and under them a backing sheet with the
 * seven foods not yet on the page. A sticker is stuck on by a tap, by Enter or Space, or by
 * dragging it to the page; the figure counts when it touches down, never before.
 *
 * What is where is `stickState.ts`, a pure reducer. This file measures the two ends of a flight,
 * carries out the moves the reducer puts in the air, and says each change once.
 */

/** The seven foods on the sheet, in the order of the day. */
const LOOSE: readonly FoodId[] = FOOD_ORDER.filter((id) => !FIXED.includes(id))
const TILT = Object.fromEntries(WALL_SPOTS.small.map((spot) => [spot.id, spot.tilt])) as Record<FoodId, number>

/** One file for a sticker wherever it lies, so nothing is fetched or decoded mid-flight. */
const SIZES = '(min-width: 900px) 260px, 50vw'
const LARGE_QUERY = '(min-width: 900px)'
/** A sheet cell: 84px in two rows (4 + 3) under 900px, 120px in one row of seven from there. */
const CELL = { small: { size: 84, gap: 4, across: 4 }, large: { size: 120, gap: 24, across: 7 } } as const
/** A sticker fills this much of its cell's side. */
const FIT = 0.92

function cellFor(available: number, large: boolean): number {
  const { size, gap, across } = large ? CELL.large : CELL.small
  return Math.max(48, Math.min(size, Math.floor((available - gap * (across - 1)) / across)))
}

function firstCell(): { cell: number; large: boolean } {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return { cell: CELL.small.size, large: false }
  const width = document.documentElement.clientWidth
  const large = window.matchMedia(LARGE_QUERY).matches
  const margin = width >= 1100 ? 64 : width >= 600 ? 32 : 20
  return { cell: cellFor(Math.min(1312, width - 2 * margin), large), large }
}

/** The die-cut's box in a cell: the food's own aspect, fitted to the cell. */
function boxIn(id: FoodId, cell: number): { width: number; height: number } {
  const aspect = stickerAspect(id)
  const side = cell * FIT
  return aspect >= 1
    ? { width: Math.round(side), height: Math.round(side / aspect) }
    : { width: Math.round(side * aspect), height: Math.round(side) }
}

function announcement(said: Said | null, goal: number): string {
  if (!said) return ''
  const total = dayTotals(said.landed).kcal
  const line = goalLineText(total, goal)
  if (said.kind === 'reset' || said.id === null) {
    return `Day started over. Today is ${formatFigure(total)} kilocalories, ${line}.`
  }
  return STICK_IT_ON.announce(FOODS[said.id].name, said.kind === 'added', total, line)
}

export function StickItOn() {
  const id = SECTION_IDS.stickItOn
  const { reduced } = useLbMotion()
  const [days] = useState(() => sampleDays())
  const day = days.todayFull

  // The reducer, kept where an event can read its latest answer at once: two taps inside one
  // frame both see the truth, whatever React has rendered.
  const [state, setState] = useState<StickState>(initialStickState)
  const live = useRef(state)
  const send = useCallback((action: StickAction) => {
    const next = stickReducer(live.current, action)
    if (next === live.current) return
    live.current = next
    setState(next)
  }, [])

  const sectionRef = useRef<HTMLElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const pieces = useRef(new Map<FoodId, PieceHandle>())
  const slots = useRef(new Map<FoodId, HTMLElement>())
  const reducedRef = useRef(reduced)
  useEffect(() => {
    reducedRef.current = reduced
  }, [reduced])

  /* ── Sizes ────────────────────────────────────────────────── */

  const [sheet, setSheet] = useState(firstCell)
  useLayoutEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const query = window.matchMedia(LARGE_QUERY)
    const measure = () => {
      const large = query.matches
      const cell = cellFor(rail.clientWidth, large)
      setSheet((now) => (now.cell === cell && now.large === large ? now : { cell, large }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(rail)
    query.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      query.removeEventListener('change', measure)
    }
  }, [])

  /** Where a sticker lies on the wall, from its cell: measured when needed, never per frame. */
  const spot = useCallback((food: FoodId): Pose => {
    const home = pieces.current.get(food)?.home
    const slot = slots.current.get(food)
    if (!home || !slot) return HOME
    const from = home.getBoundingClientRect()
    const to = slot.getBoundingClientRect()
    if (from.width === 0 || to.width === 0) return HOME
    return {
      x: to.left + to.width / 2 - (from.left + from.width / 2),
      y: to.top + to.height / 2 - (from.top + from.height / 2),
      scale: to.width / from.width,
      rotate: TILT[food] ?? 0,
    }
  }, [])

  // A sticker on the wall is held there by a transform from its cell: lay it again whenever the
  // two can have moved apart (a resize, the web font arriving, the cell changing size).
  const relay = useCallback(() => {
    const now = live.current
    for (const food of LOOSE) {
      if (now.landed.includes(food) && statusOf(now, food) === 'wall') pieces.current.get(food)?.rest(spot(food))
    }
  }, [spot])

  useLayoutEffect(() => {
    relay()
  }, [relay, sheet])

  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    const observer = new ResizeObserver(relay)
    observer.observe(section)
    window.addEventListener('resize', relay)
    let alive = true
    void document.fonts?.ready.then(() => {
      if (alive) relay()
    })
    return () => {
      alive = false
      observer.disconnect()
      window.removeEventListener('resize', relay)
    }
  }, [relay])

  /* ── Flights ──────────────────────────────────────────────── */

  const started = useRef(new Set<number>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const carry = useCallback(
    async (move: Move) => {
      const piece = pieces.current.get(move.id)
      const still = reducedRef.current
      if (move.wave && !still) await wait(move.wave * stagger.wave)
      if (!mounted.current) return
      if (piece) await piece.fly(move, move.to === 'wall' ? spot(move.id) : HOME, still)
      if (!mounted.current) return
      // Touchdown. In this frame the page takes the food, so the figure and its lines count now.
      flushSync(() => send({ type: 'land', n: move.n }))
      if (!piece) return
      piece.rest(move.to === 'wall' ? spot(move.id) : HOME)
      if (move.from === 'hand' && move.to === 'sheet') piece.down()
      else await piece.press()
    },
    [send, spot],
  )

  useEffect(() => {
    for (const move of state.air) {
      if (started.current.has(move.n)) continue
      started.current.add(move.n)
      void carry(move)
    }
  }, [state.air, carry])

  /* ── What a sticker asks ──────────────────────────────────── */

  const onToggle = useCallback((food: FoodId) => send({ type: 'toggle', id: food }), [send])
  const onGrab = useCallback((food: FoodId) => send({ type: 'grab', id: food }), [send])
  const onDrop = useCallback((food: FoodId, stick: boolean) => send({ type: 'drop', id: food, stick }), [send])
  const grabbable = useCallback((food: FoodId) => canGrab(live.current, food), [])
  const overPage = useCallback((clientX: number, clientY: number) => {
    const section = sectionRef.current
    if (!section) return false
    // The field, and the wall that hangs under its lower edge.
    const areas = [section.querySelector('[data-day-page] > :first-child'), section.querySelector('[data-wall]')]
    return areas.some((area) => {
      if (!area) return false
      const box = area.getBoundingClientRect()
      return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
    })
  }, [])

  // The peel's flap is masked by the sticker's own silhouette: have the seven ready before a tap.
  const near = useInViewOnce(sectionRef, 0.01)
  useEffect(() => {
    if (!near) return
    const held = LOOSE.map((food) => {
      const image = new Image()
      image.src = stickerFallbackSrc(food, 'face')
      return image
    })
    return () => {
      for (const image of held) image.src = ''
    }
  }, [near])

  const slotRef = useCallback((food: FoodId, el: HTMLElement | null) => {
    if (el) slots.current.set(food, el)
    else slots.current.delete(food)
  }, [])
  const renderSticker = useCallback(
    (food: FoodId) =>
      // The two carried over from Scan are simply there. The other seven come from the sheet.
      FIXED.includes(food) ? <Sticker id={food} width="100%" tilt={TILT[food]} decorative sizes={SIZES} /> : null,
    [],
  )

  const empty = LOOSE.every((food) => state.landed.includes(food))
  const resettable = canReset(state)
  const cellVars = { '--lb-stick-cell': `${sheet.cell}px` } as CSSProperties

  return (
    <section ref={sectionRef} id={id} aria-labelledby={`${id}-title`} {...sx(styles.root)}>
      <DayPage
        day={day}
        landed={state.landed}
        layout="wide"
        figureSize="clamp(136px, 18.6vw, 268px)"
        slotRef={slotRef}
        renderSticker={renderSticker}
      >
        <div {...sx(styles.words)}>
          <SectionHead id={`${id}-title`} title={STICK_IT_ON.title} />
          <p {...sx(text.body, tone.muted)}>{STICK_IT_ON.body}</p>
        </div>
      </DayPage>

      <div {...sx(styles.band)}>
        <div {...sx(frame.container)}>
          <div ref={railRef} {...sx(styles.rail)} style={cellVars}>
            <div {...sx(styles.bandHead)}>
              {empty ? (
                <p key="empty" {...sx(text.label, tone.ink)}>
                  {STICK_IT_ON.sheetEmpty}
                </p>
              ) : (
                <p key="eyebrow" {...sx(text.eyebrow, tone.muted)}>
                  {STICK_IT_ON.sheetEyebrow}
                </p>
              )}
            </div>
            <div {...sx(styles.bandRow)}>
              <ul {...sx(styles.cells)} aria-label="Food stickers">
                {LOOSE.map((food) => {
                  const box = boxIn(food, sheet.cell)
                  return (
                    <li key={food} {...sx(styles.cell)}>
                      <span {...sx(styles.cellBox)}>
                        <Piece
                          ref={(handle) => {
                            if (handle) pieces.current.set(food, handle)
                            else pieces.current.delete(food)
                          }}
                          id={food}
                          width={box.width}
                          height={box.height}
                          status={statusOf(state, food)}
                          goingTo={intended(state, food)}
                          order={state.landed.indexOf(food)}
                          reduced={reduced}
                          sizes={SIZES}
                          onToggle={onToggle}
                          canGrab={grabbable}
                          onGrab={onGrab}
                          overPage={overPage}
                          onDrop={onDrop}
                        />
                      </span>
                      <span {...sx(text.figureCaption, tone.muted, styles.cellKcal)} aria-hidden="true">
                        {formatFigure(FOODS[food].kcal)} kcal
                      </span>
                    </li>
                  )
                })}
              </ul>
              <span {...sx(styles.reset, !resettable && styles.resetIdle)}>
                <Stamp aria-disabled={!resettable} onClick={() => send({ type: 'reset' })}>
                  {STICK_IT_ON.reset}
                </Stamp>
              </span>
            </div>
          </div>
        </div>
      </div>

      <p {...sx(layout.srOnly)} role="status" aria-live="polite" aria-atomic="true" data-stick-status="">
        {announcement(state.said, day.goal)}
      </p>
    </section>
  )
}

const LARGE = '@media (min-width: 900px)'

const styles = stylex.create({
  root: {
    position: 'relative',
    // The stickers' own stacking stays inside the section.
    isolation: 'isolate',
  },
  words: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    paddingBottom: { default: '40px', [LARGE]: '64px' },
  },
  band: {
    // Above the page, so a sticker carried from its cell to the wall is drawn over the field.
    position: 'relative',
    zIndex: 1,
    backgroundColor: 'var(--lb-paper-deep)',
    borderTopWidth: 'var(--lb-rule)',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--lb-ink)',
    paddingTop: { default: '12px', [LARGE]: '20px' },
    paddingBottom: { default: '32px', [LARGE]: '48px' },
  },
  rail: {
    display: 'flex',
    flexDirection: 'column',
  },
  bandHead: {
    display: 'flex',
    alignItems: 'center',
    // Room for the longer line on two lines, so swapping them moves nothing.
    minHeight: '44px',
  },
  bandRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: '32px',
    rowGap: { default: '20px', [LARGE]: '24px' },
    marginTop: { default: '4px', [LARGE]: '8px' },
  },
  cells: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: { default: 'center', [LARGE]: 'flex-start' },
    columnGap: { default: '4px', [LARGE]: '24px' },
    rowGap: '12px',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
    // Four to a row under 900px (4 + 3), all seven in one row from there.
    width: { default: '100%', [LARGE]: 'auto' },
    maxWidth: {
      default: 'calc(var(--lb-stick-cell) * 4 + 12px)',
      [LARGE]: 'none',
    },
    marginInline: { default: 'auto', [LARGE]: 0 },
  },
  cell: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    width: 'var(--lb-stick-cell)',
  },
  cellBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'var(--lb-stick-cell)',
    height: 'var(--lb-stick-cell)',
  },
  cellKcal: {
    height: '16px',
    whiteSpace: 'nowrap',
  },
  reset: {
    display: 'flex',
    // Under the cells below 900px; at the end of their row from there, if it fits.
    flexBasis: { default: '100%', [LARGE]: 'auto' },
    flexGrow: { default: 1, [LARGE]: 0 },
    justifyContent: { default: 'center', [LARGE]: 'flex-end' },
  },
  resetIdle: { opacity: 0.45 },
})
