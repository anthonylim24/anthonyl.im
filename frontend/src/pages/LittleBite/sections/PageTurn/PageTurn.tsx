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
} from 'motion/react'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { Stamp } from '../../foundation/Buttons'
import { PAGE_TURN, SECTION_IDS, TODAY_START, sampleDays, sampleWeek } from '../../foundation/content'
import { DayPage } from '../../foundation/DayPage'
import { dayTotals } from '../../foundation/dayMath'
import { Fold } from '../../foundation/Fold'
import { roundedRectMask } from '../../foundation/foldGeometry'
import { beats, springs, useLbMotion } from '../../foundation/motion'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { styles } from './pageTurn.stylex'
import {
  FOLD_ANGLE,
  HINT_DEPTH,
  PAGE_COUNT,
  PAGE_KEYS,
  TURNED,
  canTurn,
  completesTurn,
  dragDepth,
  dragIntent,
  foldingPage,
  isPageShown,
  leanFor,
  pointerVelocity,
  restDepths,
  restOpacities,
  sheetSize,
  turnSpeed,
  type Direction,
  type Point,
  type Size,
} from './turn'

/*
 * A page for every day (direction, storyboard 6): a phone-proportioned stack of three day pages.
 * The top page folds over from its lower right corner and the day before it lies beneath.
 *
 * All three pages stay mounted, each in its own <Fold>, stacked with today on top. The stack is
 * a function of one number, the day on show: every page above it rests folded away at `TURNED`
 * (and is not drawn), the rest lie flat. A turn animates one page's depth and nothing else, so
 * turning back un-folds the very page that left, and nothing is ever remounted mid-turn.
 */

/** The softer spring the crease's lean rides on, so the free edge trails the hand. */
const LEAN_SPRING = { stiffness: 120, damping: 14 }
/** How long after the sheet last moved the crease is let back to its own angle. */
const LEAN_REST_MS = 80
const HINT_DELAY_MS = 600
const HINT_IN_VIEW = 0.6
const SHEET_RADIUS = 28
const NO_FADE = { duration: 0 }

interface Press {
  id: number
  type: string
  left: number
  top: number
  start: Point
  direction: Direction | null
  page: number
  samples: (Point & { t: number })[]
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
  const pages = useMemo(() => {
    const days = sampleDays(now)
    return PAGE_KEYS.map((key) => {
      const day = days[key]
      const landed = key === 'today' ? TODAY_START : day.meals.flatMap((meal) => meal.foods)
      return {
        day,
        kcal: dayTotals(landed).kcal,
        // Made once: a turn re-renders the stack's wrappers and never a day page.
        sheet: <DayPage day={day} landed={landed} layout="sheet" week={sampleWeek(now, day.key)} />,
      }
    })
  }, [now])

  const sheetRef = useRef<HTMLDivElement>(null)
  const earlierRef = useRef<HTMLElement>(null)
  const laterRef = useRef<HTMLElement>(null)
  const size = useSheetSize(sheetRef)

  /** The day on show. It changes when a turn is committed, not when the page has finished moving. */
  const [index, setIndex] = useState(0)
  /** The page whose fold is moving or held, if any. */
  const [foldingNow, setFolding] = useState<number | null>(null)
  const folding = reduced ? null : foldingNow
  const [announcement, setAnnouncement] = useState('')
  const [depths] = useState(() => PAGE_KEYS.map(() => motionValue(0)))

  const indexRef = useRef(0)
  const run = useRef<{ page: number; controls: AnimationPlaybackControls } | null>(null)
  const seq = useRef(0)
  const press = useRef<Press | null>(null)
  const touched = useRef(false)
  const hintPlayed = useRef(false)
  const inView = useRef(false)

  /** Let go of whatever is moving: the same page keeps its place and speed, another page is laid where it was going. */
  const takeOver = (page: number) => {
    const moving = run.current
    run.current = null
    if (moving) {
      if (moving.page === page) moving.controls.stop()
      else moving.controls.complete()
    }
    seq.current += 1
    setFolding(page)
    return seq.current
  }

  const settle = (page: number, target: number) => {
    const token = takeOver(page)
    const controls = animate(depths[page], target, springs.gentle)
    run.current = { page, controls }
    void controls.then(() => {
      if (seq.current !== token) return
      run.current = null
      setFolding(null)
    })
  }

  const commit = (to: number) => {
    indexRef.current = to
    setIndex(to)
    const { day, kcal } = pages[to]
    setAnnouncement(PAGE_TURN.announce(day.eyebrow, day.weekday, kcal))
  }

  const turn = (direction: Direction) => {
    const from = indexRef.current
    if (!canTurn(from, direction)) return
    touched.current = true
    const to = from + direction
    // A stamp that is about to be disabled hands its focus to the other one.
    const used = direction === 1 ? earlierRef.current : laterRef.current
    const other = direction === 1 ? laterRef.current : earlierRef.current
    if (!canTurn(to, direction) && used && document.activeElement === used) other?.focus()
    commit(to)
    if (!reduced) settle(foldingPage(from, direction), direction === 1 ? TURNED : 0)
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowLeft') turn(1)
    else if (event.key === 'ArrowRight') turn(-1)
    else return
    event.preventDefault()
  }

  /* ── Drag ── */

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reduced || !event.isPrimary || event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    press.current = {
      id: event.pointerId,
      type: event.pointerType,
      left: rect.left,
      top: rect.top,
      start: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      direction: null,
      page: -1,
      samples: [],
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = press.current
    if (!held || held.id !== event.pointerId) return
    const point = { x: event.clientX - held.left, y: event.clientY - held.top }
    if (held.direction === null) {
      const direction = dragIntent(size, held.start, point, held.type, indexRef.current)
      if (direction === null) return
      held.direction = direction
      held.page = foldingPage(indexRef.current, direction)
      touched.current = true
      takeOver(held.page)
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // The pointer is already gone; the release below lays the page back.
      }
    }
    held.samples.push({ ...point, t: event.timeStamp })
    if (held.samples.length > 12) held.samples.shift()
    depths[held.page].set(dragDepth(size, held.start, point, held.direction))
  }

  const release = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const held = press.current
    if (!held || held.id !== event.pointerId) return
    press.current = null
    const { direction, page } = held
    if (direction === null) return
    // The release itself is a sample: a finger that stopped before lifting has no speed.
    held.samples.push({ x: event.clientX - held.left, y: event.clientY - held.top, t: event.timeStamp })
    const speed = turnSpeed(size, pointerVelocity(held.samples), direction)
    const done = !cancelled && completesTurn(depths[page].get(), direction, speed)
    if (done) commit(indexRef.current + direction)
    const forward = direction === 1 ? TURNED : 0
    const back = direction === 1 ? 0 : TURNED
    settle(page, done ? forward : back)
  }

  /* ── The stack follows the motion preference ── */

  useEffect(() => {
    const rest = reduced ? restDepths(0) : restDepths(indexRef.current)
    // Finishing (not stopping) the page in flight lets its own completion clear `folding`.
    run.current?.controls.complete()
    press.current = null
    depths.forEach((depth, page) => depth.jump(rest[page]))
  }, [reduced, depths])

  /* ── The hint: once, and only if it ended in view with nothing touched ── */

  useEffect(() => {
    const el = sheetRef.current
    if (reduced || !el || typeof IntersectionObserver !== 'function') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let live = true

    const play = async () => {
      if (!live || touched.current || hintPlayed.current || run.current || press.current) return
      seq.current += 1
      const token = seq.current
      setFolding(0)
      for (const target of [HINT_DEPTH, 0]) {
        const controls = animate(depths[0], target, springs.gentle)
        run.current = { page: 0, controls }
        await controls
        // Anything that took over (a press, a turn, the motion preference) owns the page now.
        if (seq.current !== token) return
      }
      run.current = null
      setFolding(null)
      if (inView.current) hintPlayed.current = true
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        inView.current = Boolean(entry && entry.isIntersecting && entry.intersectionRatio >= HINT_IN_VIEW)
        clearTimeout(timer)
        if (inView.current && !hintPlayed.current && !touched.current) timer = setTimeout(() => void play(), HINT_DELAY_MS)
      },
      { threshold: [0, HINT_IN_VIEW] },
    )
    observer.observe(el)
    return () => {
      live = false
      clearTimeout(timer)
      observer.disconnect()
    }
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
            {...sx(styles.sheet)}
            role="group"
            aria-label={`${shownDay.eyebrow}, ${shownDay.weekday}`}
            data-turning={folding === null ? undefined : ''}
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
                folding={folding === page}
                shown={reduced || isPageShown(page, index, folding)}
                current={page === index && folding === null}
                opacity={reduced ? opacities[page] : 1}
                fade={reduced}
              >
                {sheet}
              </Leaf>
            ))}
            {!reduced && canEarlier && <div {...sx(styles.grip, styles.gripEarlier)} aria-hidden="true" />}
            {!reduced && canLater && <div {...sx(styles.grip, styles.gripLater)} aria-hidden="true" />}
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
          {/* Under reduced motion there is no corner to drag, so the line is not printed; its room stays. */}
          <p {...sx(text.label, tone.muted, styles.hint, reduced && styles.away)}>{PAGE_TURN.hint}</p>
          <p {...sx(layout.srOnly)} role="status" aria-live="polite" aria-atomic="true">
            {announcement}
          </p>
        </div>
      </div>
    </section>
  )
}
