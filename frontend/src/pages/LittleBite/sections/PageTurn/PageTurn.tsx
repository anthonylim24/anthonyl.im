import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  animate,
  motion,
  motionValue,
  useMotionValue,
  useMotionValueEvent,
  useSpring,
  type AnimationPlaybackControls,
  type MotionValue,
  type Transition,
} from 'motion/react'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { useLatestCallback } from '@/hooks/useLatestCallback'
import { Stamp } from '../../foundation/Buttons'
import { PAGE_TURN, SECTION_IDS, sampleDays, sampleWeek, visitorToday } from '../../foundation/content'
import { DayPage, type HeapOptions } from '../../foundation/DayPage'
import { dayTotals } from '../../foundation/dayMath'
import { Fold } from '../../foundation/Fold'
import { roundedRectMask } from '../../foundation/foldGeometry'
import { beats, springs, useLbMotion } from '../../foundation/motion'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { useVisitorDay } from '../../foundation/visitorDay'
import { styles } from './pageTurn.stylex'
import {
  FOLD_ANGLE,
  PAGE_COUNT,
  PAGE_KEYS,
  TURNED,
  canTurn,
  completesTurn,
  dragDepth,
  dragFold,
  dragIntent,
  inviteCorner,
  isPageShown,
  leanFor,
  pointerVelocity,
  restDepths,
  restOpacities,
  sheetSize,
  sweep,
  swipeShare,
  turnPlan,
  turnSpeed,
  type Direction,
  type Fold as FoldPlan,
  type Point,
  type Size,
} from './turn'

/*
 * A page for every day (direction, storyboard 6): a phone-proportioned stack of three day pages.
 * The top page folds over from its lower right corner and the day before it lies beneath. Today
 * is the visitor's own day, as they left it in Stick it on; the two days before are the sample's.
 *
 * All three pages stay mounted, each in its own <Fold>, stacked with today on top. The stack is
 * a function of one number, the day on show: every page above it rests folded away at `TURNED`
 * (and is not drawn), the rest lie flat. A turn animates one page's depth and nothing else, so
 * turning back un-folds the very page that left, and nothing is ever remounted mid-turn.
 *
 * Until the sheet is first used, today's corner rests a little lifted. That is the invitation;
 * nothing plays by itself.
 */

/** The softer spring the crease's lean rides on, so the free edge trails the hand. */
const LEAN_SPRING = { stiffness: 120, damping: 14 }
/** How long after the sheet last moved the crease is let back to its own angle. */
const LEAN_REST_MS = 80
const SHEET_RADIUS = 28
const NO_FADE = { duration: 0 }
/**
 * A page's giant figure, px: as a rule 32 percent of the sheet's width up to 136; on a page whose
 * food leaves room it grows up to the larger of these, and on a short sheet it gives way, down to
 * the least, before the food does.
 */
const FIGURE = { min: 56, base: 136, grown: 240, grownShare: 0.62, baseShare: 0.32 } as const
/** A sheet shorter than this sets its field's words closer, so a full day keeps its food. */
const DENSE_BELOW = 560

interface Press {
  id: number
  type: string
  left: number
  top: number
  start: Point
  direction: Direction | null
  fold: FoldPlan | null
  /** Where the folding page lay when the drag took it. */
  rest: number
  samples: (Point & { t: number })[]
}

/** A turn by a button, a key or the week strip: one timed sweep from wherever the page is. */
function sweepTo(depth: MotionValue<number>, target: number) {
  const { keyframes, ...timing } = sweep(depth.get(), target)
  return animate(depth, keyframes, timing)
}

/** The sheet's box as CSS laid it out. The first render uses the same arithmetic, so nothing resizes. */
function useSheetSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>(() => sheetSize(window.innerWidth, window.innerHeight))
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const rect = el.getBoundingClientRect()
      const w = Math.round(rect.width * 100) / 100
      const h = Math.round(rect.height * 100) / 100
      if (w > 0 && h > 0) setSize((now) => (now.w === w && now.h === h ? now : { w, h }))
    }
    read()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return size
}

/** One page of the stack in its fold. */
function Leaf({
  page,
  size,
  depth,
  folding,
  shown,
  current,
  opacity,
  fade,
  children,
}: {
  page: number
  size: Size
  depth: MotionValue<number>
  folding: boolean
  shown: boolean
  current: boolean
  opacity: number
  fade: boolean
  children: ReactNode
}) {
  const lean = useMotionValue(FOLD_ANGLE)
  const angle = useSpring(lean, LEAN_SPRING)
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useMotionValueEvent(depth, 'change', () => {
    if (!folding) return
    lean.set(leanFor(depth.getVelocity()))
    clearTimeout(rest.current)
    rest.current = setTimeout(() => lean.set(FOLD_ANGLE), LEAN_REST_MS)
  })
  useEffect(() => () => clearTimeout(rest.current), [])
  const mask = useMemo(() => roundedRectMask(size.w, size.h, SHEET_RADIUS), [size.w, size.h])

  return (
    <motion.div
      {...sx(styles.leaf, !shown && styles.away)}
      style={{ zIndex: PAGE_COUNT - page }}
      initial={false}
      animate={{ opacity }}
      transition={fade ? beats.fade : NO_FADE}
      inert={!current}
      data-page={page}
    >
      <Fold width={size.w} height={size.h} depth={depth} angle={angle} mask={mask} back="var(--lb-page-back)">
        <div {...sx(styles.page)}>
          {children}
          <div {...sx(styles.outline)} aria-hidden="true" />
        </div>
      </Fold>
    </motion.div>
  )
}

export function PageTurn() {
  const id = SECTION_IDS.pageTurn
  const { reduced } = useLbMotion()
  const [now] = useState(() => new Date())

  const sheetRef = useRef<HTMLDivElement>(null)
  const earlierRef = useRef<HTMLElement>(null)
  const laterRef = useRef<HTMLElement>(null)
  const size = useSheetSize(sheetRef)

  /** The day on show. It changes when a turn is committed, not when the page has finished moving. */
  const [index, setIndex] = useState(0)
  /** The page whose fold is moving or held, and the page under it, if any. */
  const [foldNow, setFold] = useState<FoldPlan | null>(null)
  const fold = reduced ? null : foldNow
  const [announcement, setAnnouncement] = useState('')
  // Today's corner starts lifted: the first frame already holds the invitation.
  const [depths] = useState(() => restDepths(0, !reduced).map((depth) => motionValue(depth)))

  const indexRef = useRef(0)
  const run = useRef<{ page: number; controls: AnimationPlaybackControls } | null>(null)
  const seq = useRef(0)
  const press = useRef<Press | null>(null)
  /** The sheet has been used: the invitation is over. */
  const used = useRef(false)
  /** A day picked in the week strip whose button takes the focus on the new page. */
  const focusDay = useRef<string | null>(null)

  /** Let go of whatever is moving, and lay every other page where the day on show has it. */
  const takeOver = (next: FoldPlan) => {
    const moving = run.current
    run.current = null
    if (moving) {
      if (moving.page === next.page) moving.controls.stop()
      else moving.controls.complete()
    }
    used.current = true
    const rest = restDepths(indexRef.current)
    depths.forEach((depth, page) => {
      if (page !== next.page) depth.jump(rest[page])
    })
    seq.current += 1
    setFold(next)
    return seq.current
  }

  /** Move `next.page` to `target`: on a spring that keeps the hand's speed, or in one timed sweep. */
  const settle = (next: FoldPlan, target: number, transition: Transition | 'sweep') => {
    const token = takeOver(next)
    const depth = depths[next.page]
    const controls = transition === 'sweep' ? sweepTo(depth, target) : animate(depth, target, transition)
    run.current = { page: next.page, controls }
    void controls.then(() => {
      if (seq.current !== token) return
      run.current = null
      setFold(null)
    })
  }

  /** The three days, today first, with what each has landed. */
  const visitor = useVisitorDay()
  const days = useMemo(() => {
    const sample = { ...sampleDays(now), today: visitorToday(now, visitor) }
    return PAGE_KEYS.map((key) => {
      const day = sample[key]
      const landed = day.meals.flatMap((meal) => meal.foods)
      return { day, landed, kcal: dayTotals(landed).kcal }
    })
  }, [now, visitor])

  const commit = (to: number) => {
    indexRef.current = to
    setIndex(to)
    const { day, kcal } = days[to]
    setAnnouncement(PAGE_TURN.announce(day.eyebrow, day.weekday, kcal))
  }

  /** To any day, by a button, a key or the week strip: one slow sweep, however far. */
  const goTo = (to: number) => {
    const from = indexRef.current
    if (to === from || to < 0 || to >= PAGE_COUNT) return
    // A stamp that is about to be disabled hands its focus to the other one.
    const active = document.activeElement
    if (to === 0 && active === laterRef.current) earlierRef.current?.focus()
    if (to === PAGE_COUNT - 1 && active === earlierRef.current) laterRef.current?.focus()
    commit(to)
    if (reduced) return
    const plan = turnPlan(from, to)
    settle(plan, plan.target, 'sweep')
  }

  const turn = (direction: Direction) => {
    if (canTurn(indexRef.current, direction)) goTo(indexRef.current + direction)
  }

  const pickDay = useLatestCallback((key: string) => {
    const to = days.findIndex((page) => page.day.key === key)
    if (to < 0) return
    focusDay.current = key
    goTo(to)
  })

  // Each page prints its day's foods as one heap sized to its paper. Until the sheet is first used
  // today's corner rests lifted: today prints nothing where its flap lies or where the crease would
  // cut it, and yesterday nothing where it shows under the corner, so what the corner uncovers is
  // clean paper.
  const heaps = useMemo((): HeapOptions[] => {
    const { flap, under } = inviteCorner(size)
    const figure = {
      min: FIGURE.min,
      base: Math.min(Math.round(size.w * FIGURE.baseShare), FIGURE.base),
      max: Math.min(Math.round(size.w * FIGURE.grownShare), FIGURE.grown),
    }
    const dense = size.h < DENSE_BELOW
    return [[flap, under], [under], []].map((avoid) => ({ avoid, figure, more: PAGE_TURN.more, dense }))
  }, [size])

  const pages = useMemo(() => {
    const byKey = new Map(days.map(({ day }) => [day.key, day]))
    return days.map(({ day, landed }, at) => {
      // Each page's week strip: the days that have a page are buttons to them.
      const week = sampleWeek(now, day.key, visitor).map((weekDay) => {
        const page = byKey.get(weekDay.key)
        return page ? { ...weekDay, label: PAGE_TURN.dayLabel(page.eyebrow, page.weekday, weekDay.numeral) } : weekDay
      })
      return {
        day,
        // A turn re-renders the stack's wrappers and never a day page.
        sheet: <DayPage day={day} landed={landed} week={week} onDay={pickDay} heap={heaps[at]} />,
      }
    })
  }, [now, days, visitor, pickDay, heaps])

  // The week strip's button for the day picked, on the page that now lies on top.
  useLayoutEffect(() => {
    const key = focusDay.current
    focusDay.current = null
    if (key === null) return
    const button = sheetRef.current?.querySelector<HTMLElement>(`[data-page="${index}"] [data-week-day="${key}"]`)
    button?.focus({ preventScroll: true })
  }, [index])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowLeft') turn(1)
    else if (event.key === 'ArrowRight') turn(-1)
    else return
    event.preventDefault()
  }

  /* ── Drag ── */

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    press.current = {
      id: event.pointerId,
      type: event.pointerType,
      left: rect.left,
      top: rect.top,
      start: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      direction: null,
      fold: null,
      rest: 0,
      samples: [],
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = press.current
    if (!held || held.id !== event.pointerId) return
    const point = { x: event.clientX - held.left, y: event.clientY - held.top }
    if (held.direction === null || held.fold === null) {
      // Under reduced motion only a sideways swipe counts, and nothing follows it.
      const direction = dragIntent(size, held.start, point, reduced ? 'touch' : held.type, indexRef.current)
      if (direction === null) return
      held.direction = direction
      held.fold = dragFold(indexRef.current, direction)
      held.rest = direction === 1 ? depths[held.fold.page].get() : TURNED
      if (!reduced) takeOver(held.fold)
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // The pointer is already gone; the release below lays the page back.
      }
    }
    held.samples.push({ ...point, t: event.timeStamp })
    if (held.samples.length > 12) held.samples.shift()
    if (!reduced) depths[held.fold.page].set(dragDepth(size, held.start, point, held.direction, held.rest))
  }

  const release = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const held = press.current
    if (!held || held.id !== event.pointerId) return
    press.current = null
    const { direction, fold: moving } = held
    if (direction === null || moving === null) return
    // The release itself is a sample: a finger that stopped before lifting has no speed.
    const point = { x: event.clientX - held.left, y: event.clientY - held.top }
    held.samples.push({ ...point, t: event.timeStamp })
    const speed = turnSpeed(size, pointerVelocity(held.samples), direction)
    const share = swipeShare(size, held.start, point, direction)
    if (reduced) {
      // The page did not move with the hand: the swipe alone decides, and the pages fade.
      if (!cancelled && completesTurn(direction === 1 ? 0 : TURNED, direction, speed, share)) goTo(indexRef.current + direction)
      return
    }
    const done = !cancelled && completesTurn(depths[moving.page].get(), direction, speed, share)
    if (done) commit(indexRef.current + direction)
    const forward = direction === 1 ? TURNED : 0
    const back = direction === 1 ? 0 : TURNED
    settle(moving, done ? forward : back, springs.gentle)
  }

  /* ── The stack follows the motion preference ── */

  useEffect(() => {
    const rest = reduced ? restDepths(0) : restDepths(indexRef.current, !used.current)
    // Finishing (not stopping) the page in flight lets its own completion clear the fold.
    run.current?.controls.complete()
    press.current = null
    depths.forEach((depth, page) => depth.jump(rest[page]))
  }, [reduced, depths])

  const opacities = restOpacities(index)
  const shownDay = pages[index].day
  const canEarlier = canTurn(index, 1)
  const canLater = canTurn(index, -1)

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection)}>
      <div {...sx(frame.container, styles.layout)}>
        <div {...sx(styles.intro)}>
          <SectionHead id={`${id}-title`} title={PAGE_TURN.title} />
          <p {...sx(text.body, tone.muted, styles.body)}>{PAGE_TURN.body}</p>
        </div>

        <div {...sx(styles.stage)}>
          <div
            ref={sheetRef}
            {...sx(styles.sheet, !reduced && styles.sheetMoves)}
            role="group"
            aria-label={`${shownDay.eyebrow}, ${shownDay.weekday}`}
            data-turning={fold === null ? undefined : ''}
            onKeyDown={onKeyDown}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => release(event, false)}
            onPointerCancel={(event) => release(event, true)}
            onLostPointerCapture={(event) => {
              // A finger starts out captured by the element it landed on; taking the capture here
              // fires this for that child. Only the sheet losing its own capture ends the drag.
              if (event.target === event.currentTarget) release(event, true)
            }}
            onDragStart={(event) => event.preventDefault()}
          >
            {pages.map(({ day, sheet }, page) => (
              <Leaf
                key={day.key}
                page={page}
                size={size}
                depth={depths[page]}
                folding={fold?.page === page}
                shown={reduced || isPageShown(page, index, fold)}
                current={page === index}
                opacity={reduced ? opacities[page] : 1}
                fade={reduced}
              >
                {sheet}
              </Leaf>
            ))}
          </div>
          {/* The turned page's back swings out past the sheet; it leaves through these, never over the words. */}
          <div {...sx(styles.fade, styles.fadeTop)} aria-hidden="true" />
          <div {...sx(styles.fade, styles.fadeSide)} aria-hidden="true" />
        </div>

        {/* The arrow keys are a shortcut for the two real buttons inside. */}
        <div {...sx(styles.controls)} onKeyDown={onKeyDown}>
          <div {...sx(styles.stamps)}>
            <Stamp ref={earlierRef} onClick={() => turn(1)} disabled={!canEarlier}>
              {PAGE_TURN.earlier}
            </Stamp>
            <Stamp ref={laterRef} onClick={() => turn(-1)} disabled={!canLater}>
              {PAGE_TURN.later}
            </Stamp>
          </div>
          <p {...sx(text.label, tone.muted, styles.hint)}>{reduced ? PAGE_TURN.hintStill : PAGE_TURN.hint}</p>
          <p {...sx(layout.srOnly)} role="status" aria-live="polite" aria-atomic="true">
            {announcement}
          </p>
        </div>
      </div>
    </section>
  )
}
