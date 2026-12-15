import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout as common } from '@/styles/common.stylex'
import { Stamp } from '../../foundation/Buttons'
import { FOOD_ORDER, FOODS, SECTION_IDS, STICK_IT_ON, WALL_SPOTS, sampleDays } from '../../foundation/content'
import { GoalLine, Macros } from '../../foundation/DayPage'
import { cellScale, dayTotals, goalLineText } from '../../foundation/dayMath'
import { formatFigure } from '../../foundation/figures'
import { stagger, useInViewOnce, useLbMotion, wait } from '../../foundation/motion'
import { stickerAspect, stickerBleed, stickerFallbackSrc, type FoodId } from '../../foundation/stickers'
import { GiantFigure, Measure } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'
import { setVisitorDay } from '../../foundation/visitorDay'
import { Piece, type Aim, type Letgo, type PieceHandle } from './Piece'
import { HOME, type Pose } from './pose'
import { clampToWall, stageFloor, stageLayout, wallSize, type Box, type StageLayout } from './stage'
import {
  FIXED,
  canGrab,
  canReset,
  foodsOf,
  heading,
  initialStickState,
  isIdle,
  stackOf,
  statusOf,
  stickReducer,
  whereOf,
  type Move,
  type Point,
  type Release,
  type Said,
  type StickAction,
  type StickState,
  type Where,
} from './stickState'

/*
 * Stick it on (direction 3.4): a playable day page, as one stage a viewport tall. The accent
 * field carries the day's one figure; the wall of nine spots crosses the field's lower edge; the
 * backing sheet with the seven foods not yet on the page lies at the stage's foot. A sticker is
 * stuck on by a tap, by Enter or Space (at its composed spot), or by carrying it onto the page
 * (where it is let go of); the figure counts when it touches down, never before. A sticker on the
 * page can be carried somewhere else, or back to the sheet. What you touch and what answers are
 * always on screen together.
 *
 * Where everything lies is `stage.ts`, a pure function of the stage's size. What is where is
 * `stickState.ts`, a pure reducer. This file measures the stage, carries out the moves the
 * reducer puts in the air (any number at once), reads where the hand lets go, and says what
 * changed once the air is clear.
 */

/** The seven foods on the sheet, in the order of the day. */
const LOOSE: readonly FoodId[] = FOOD_ORDER.filter((id) => !FIXED.includes(id))
const TILT = Object.fromEntries(WALL_SPOTS.small.map((spot) => [spot.id, spot.tilt])) as Record<FoodId, number>
/** A sticker fills this much of its cell's side. */
const FIT = 0.92
/** The least side of a sticker on the sheet: a whole touch target, px. */
const TARGET = 44
/** ms the page rests before the live region says what changed: taps closer together are one word. */
const QUIET = 400
/** ms the page rests before the sections below hear of its day: the press and the count are done. */
const AT_REST = 800

function viewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 900 }
  return { width: document.documentElement.clientWidth, height: window.innerHeight }
}

/**
 * The die-cut's box in a cell: the food's own aspect, fitted to the cell. A long food grows into
 * the cell's margin until its short side is a whole target.
 */
function boxIn(id: FoodId, cell: number): { width: number; height: number } {
  const aspect = stickerAspect(id)
  const side = Math.min(cell, Math.max(cell * FIT, Math.ceil(TARGET * Math.max(aspect, 1 / aspect))))
  return aspect >= 1
    ? { width: Math.round(side), height: Math.round(side / aspect) }
    : { width: Math.round(side * aspect), height: Math.round(side) }
}

/** One file for a sticker wherever it lies, sized for the wall, so nothing is fetched mid-flight. */
function wallSizes(id: FoodId, base: number): string {
  return `${Math.ceil(base * cellScale(id) * (1 + 2 * stickerBleed(id)))}px`
}

/** A food's composed spot in this arrangement of the stage. */
function spotOf(stage: StageLayout, id: FoodId): Point {
  const spots = stage.mode === 'side' ? WALL_SPOTS.large : WALL_SPOTS.small
  return spots.find((spot) => spot.id === id) ?? { x: 0.5, y: 0.5 }
}

const place = (box: Box): CSSProperties => ({ left: box.x, top: box.y, width: box.width, height: box.height })

const inside = (box: DOMRect | undefined, x: number, y: number) =>
  !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom

function announcement(said: Said | null, goal: number): string {
  if (!said) return ''
  const total = dayTotals(said.landed).kcal
  const names = (ids: readonly FoodId[]) => ids.map((food) => FOODS[food].name)
  return STICK_IT_ON.announce({ reset: said.reset, added: names(said.added), removed: names(said.removed) }, total, goalLineText(total, goal))
}

export function StickItOn() {
  const id = SECTION_IDS.stickItOn
  const { reduced } = useLbMotion()
  const [day] = useState(() => sampleDays().todayFull)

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
  const fieldRef = useRef<HTMLDivElement>(null)
  const wallRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const pieces = useRef(new Map<FoodId, PieceHandle>())
  const reducedRef = useRef(reduced)
  useEffect(() => {
    reducedRef.current = reduced
  }, [reduced])

  /* ── The stage ────────────────────────────────────────────── */

  // Its CSS height is 100svh (no less than its floor), which script cannot read: measure the box.
  const [size, setSize] = useState(viewport)
  useLayoutEffect(() => {
    const section = sectionRef.current
    if (!section) return
    const measure = () => {
      const width = section.clientWidth
      const height = section.clientHeight
      setSize((now) => (now.width === width && now.height === height ? now : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(section)
    return () => observer.disconnect()
  }, [])
  const stage = useMemo(() => stageLayout(size.width, size.height), [size])
  const stageRef = useRef(stage)
  useLayoutEffect(() => {
    stageRef.current = stage
  }, [stage])

  /** Where a sticker lies on the page at `at`, as a transform from its home: measured when needed, never per frame. */
  const poseOf = useCallback((food: FoodId, at: Where): Pose => {
    const home = pieces.current.get(food)?.home
    const wall = wallRef.current
    if (!home || !wall) return HOME
    const from = home.getBoundingClientRect()
    const box = wall.getBoundingClientRect()
    if (from.width === 0 || box.width === 0) return HOME
    const point = at === 'spot' ? spotOf(stageRef.current, food) : at
    return {
      x: box.left + point.x * box.width - (from.left + from.width / 2),
      y: box.top + point.y * box.height - (from.top + from.height / 2),
      scale: wallSize(stageRef.current, food).width / from.width,
      rotate: TILT[food],
    }
  }, [])

  // A sticker on the page is held there by a transform from its home: lay it again whenever the
  // stage is laid out anew.
  const relay = useCallback(() => {
    const now = live.current
    for (const stuck of now.landed) {
      if (statusOf(now, stuck.id) === 'wall') pieces.current.get(stuck.id)?.rest(poseOf(stuck.id, stuck.at))
    }
  }, [poseOf])

  useLayoutEffect(() => {
    relay()
  }, [relay, stage])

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
      const target = () => (move.to === 'wall' ? poseOf(move.id, move.at) : HOME)
      if (move.wave && !still) await wait(move.wave * stagger.wave)
      if (!mounted.current) return
      if (piece) await piece.fly(move, target(), still)
      if (!mounted.current) return
      // Touchdown. In this frame the page takes the food, so the figure and its lines count now.
      flushSync(() => send({ type: 'land', n: move.n }))
      // Down and straight off again (the day was started over while it flew): no press.
      if (!piece || statusOf(live.current, move.id) === 'air') return
      piece.rest(target())
      if (move.from === 'hand' && move.to === 'sheet') piece.down()
      else await piece.press()
    },
    [send, poseOf],
  )

  useEffect(() => {
    for (const move of state.air) {
      if (started.current.has(move.n)) continue
      started.current.add(move.n)
      void carry(move)
    }
  }, [state.air, carry])

  // Once the page has been at rest a moment, the live region says what changed, and then the
  // sections below, which print the visitor's day back in landing order, hear of it. Their store
  // re-renders them synchronously, so told in the frame a sticker lands they would hold up its
  // press and the count. Moving a sticker leaves the day as it was.
  const foods = useMemo(() => foodsOf(state.landed), [state.landed])
  const idle = isIdle(state)
  useEffect(() => {
    if (!idle) return
    const word = setTimeout(() => send({ type: 'quiet' }), QUIET)
    const day = setTimeout(() => setVisitorDay(foods), AT_REST)
    return () => {
      clearTimeout(word)
      clearTimeout(day)
    }
  }, [idle, foods, send])

  /* ── What a sticker asks ──────────────────────────────────── */

  const onToggle = useCallback((food: FoodId) => send({ type: 'toggle', id: food }), [send])
  const onGrab = useCallback((food: FoodId) => send({ type: 'grab', id: food }), [send])
  const grabbable = useCallback((food: FoodId) => canGrab(live.current, food), [])

  /** What lies under a point of the viewport: the page (the field, and the wall that crosses its edge), the sheet, or neither. */
  const zoneAt = useCallback((clientX: number, clientY: number): 'page' | 'sheet' | null => {
    const over = (el: HTMLElement | null) => inside(el?.getBoundingClientRect(), clientX, clientY)
    if (over(fieldRef.current) || over(wallRef.current)) return 'page'
    return over(trayRef.current) ? 'sheet' : null
  }, [])

  // In the hand, a sticker takes its size and lean on the page wherever it would land there, and
  // its size on the sheet over the sheet; over neither, those of where it came from.
  const aim = useCallback(
    (food: FoodId, clientX: number, clientY: number): Aim => {
      const now = stageRef.current
      const onPage = { width: wallSize(now, food).width, rotate: TILT[food] }
      if (FIXED.includes(food)) return onPage
      const zone = zoneAt(clientX, clientY)
      const page = zone === 'page' || (zone === null && whereOf(live.current, food) !== null)
      return page ? onPage : { width: boxIn(food, now.sheet.cell).width, rotate: 0 }
    },
    [zoneAt],
  )

  const onDrop = useCallback(
    (food: FoodId, letgo: Letgo) => {
      const wall = wallRef.current?.getBoundingClientRect()
      const zone = zoneAt(letgo.clientX, letgo.clientY)
      // Taken away by the browser, or put down where it lay: back where it was.
      let on: Release = null
      if (!letgo.cancelled && letgo.moved) {
        if (zone === 'page' && wall && wall.width > 0) {
          // Pressed on where its center was let go of, kept whole inside the wall.
          const at = { x: (letgo.centreX - wall.left) / wall.width, y: (letgo.centreY - wall.top) / wall.height }
          on = clampToWall(stageRef.current, food, TILT[food], at)
        } else if (letgo.flicked && whereOf(live.current, food) === null) on = 'spot'
        else if (zone === 'sheet') on = 'sheet'
      }
      send({ type: 'drop', id: food, on })
    },
    [send, zoneAt],
  )

  // An arrow key moves a sticker on the page a step, kept whole inside the wall.
  const onNudge = useCallback(
    (food: FoodId, dx: number, dy: number) => {
      const was = whereOf(live.current, food)
      if (was === null) return
      const now = stageRef.current
      const from = was === 'spot' ? spotOf(now, food) : was
      const at = clampToWall(now, food, TILT[food], { x: from.x + dx / now.wall.width, y: from.y + dy / now.wall.height })
      send({ type: 'nudge', id: food, at })
      if (whereOf(live.current, food) === at) pieces.current.get(food)?.rest(poseOf(food, at))
    },
    [send, poseOf],
  )

  // The peel's flap is masked by the sticker's own silhouette: have all nine ready before a tap.
  const near = useInViewOnce(sectionRef, 0.01)
  useEffect(() => {
    if (!near) return
    const held = FOOD_ORDER.map((food) => {
      const image = new Image()
      image.src = stickerFallbackSrc(food, 'face')
      return image
    })
    return () => {
      for (const image of held) image.src = ''
    }
  }, [near])

  const pieceRef = useCallback(
    (food: FoodId) => (handle: PieceHandle | null) => {
      if (handle) pieces.current.set(food, handle)
      else pieces.current.delete(food)
    },
    [],
  )

  const totals = dayTotals(foods)
  const empty = LOOSE.every((food) => foods.includes(food))
  const stack = stackOf(state)
  // On the page the last pressed on lies on top; in the air, the last to leave.
  const layerOf = (food: FoodId) =>
    statusOf(state, food) === 'air' ? state.air.findIndex((move) => move.id === food) : stack.indexOf(food)
  const resettable = canReset(state)
  // One still invitation: the first sticker on the sheet rests with a corner up until the visitor
  // first reaches for any of them.
  const inviting = state.serial === 0 && state.held === null
  const { sheet } = stage
  const stageVars = { height: '100svh', minHeight: stageFloor(size.width) } as CSSProperties
  const wordsVars = { ...place(stage.words), '--lb-giant': `${stage.figure}px` } as CSSProperties
  const hands = {
    reduced,
    onToggle,
    canGrab: grabbable,
    onGrab,
    aim,
    onDrop,
    onNudge,
  }

  return (
    <section ref={sectionRef} id={id} aria-labelledby={`${id}-title`} {...sx(styles.root)} style={stageVars} data-mode={stage.mode}>
      <h2 id={`${id}-title`} {...sx(common.srOnly)}>
        {STICK_IT_ON.title}
      </h2>

      <div ref={fieldRef} {...sx(styles.field)} style={{ height: stage.edge }} data-stick-field="" />

      <div {...sx(styles.words)} style={wordsVars}>
        <p {...sx(text.eyebrow, styles.eyebrow)} style={{ height: stage.eyebrow }}>
          {day.eyebrow} · {day.weekday}
        </p>
        <div {...sx(styles.figureBlock)}>
          <GiantFigure value={totals.kcal} minCh={0} label={`${formatFigure(totals.kcal)} of ${formatFigure(day.goal)} kilocalories`} />
          <GoalLine kcal={totals.kcal} goal={day.goal} />
          <Macros totals={totals} />
        </div>
      </div>

      <div ref={wallRef} {...sx(styles.wall)} style={place(stage.wall)} data-wall="">
        {/* The two carried over from Scan are simply there, at their spots. The other seven come from the sheet. */}
        {FIXED.map((food) => {
          const spot = spotOf(stage, food)
          const box = wallSize(stage, food)
          return (
            <span
              key={food}
              {...sx(styles.fixedHome)}
              style={{ left: spot.x * stage.wall.width - box.width / 2, top: spot.y * stage.wall.height - box.height / 2 }}
            >
              <Piece
                ref={pieceRef(food)}
                id={food}
                width={box.width}
                height={box.height}
                status={statusOf(state, food)}
                goingTo="wall"
                layer={layerOf(food)}
                sizes={wallSizes(food, stage.base)}
                fixed
                homeTilt={TILT[food]}
                {...hands}
              />
            </span>
          )
        })}
      </div>

      <div ref={trayRef} {...sx(styles.tray)} style={place(stage.tray)}>
        <p key={empty ? 'empty' : 'hint'} {...sx(text.fine, tone.muted, styles.line)} style={place(sheet.line)}>
          {empty ? STICK_IT_ON.sheetEmpty : STICK_IT_ON.hint}
        </p>
        <ul
          {...sx(styles.cells, stage.mode === 'stacked' && styles.cellsCentred)}
          style={{ ...place(sheet.cells), columnGap: sheet.columnGap, rowGap: sheet.rowGap }}
          aria-label="Food stickers"
        >
          {LOOSE.map((food, index) => {
            const box = boxIn(food, sheet.cell)
            return (
              <li key={food} {...sx(styles.cell)} style={{ width: sheet.cell }}>
                <span {...sx(styles.cellBox)} style={{ width: sheet.cell, height: sheet.cell }}>
                  <Piece
                    ref={pieceRef(food)}
                    id={food}
                    width={box.width}
                    height={box.height}
                    status={statusOf(state, food)}
                    goingTo={heading(state, food)}
                    layer={layerOf(food)}
                    sizes={wallSizes(food, stage.base)}
                    invite={inviting && index === 0}
                    {...hands}
                  />
                </span>
                {sheet.caption > 0 && (
                  <span {...sx(text.figureCaption, tone.ink, styles.kcal)} style={{ marginTop: sheet.caption - 16 }} aria-hidden="true">
                    <Measure figure={formatFigure(FOODS[food].kcal)} unit="kcal" />
                  </span>
                )}
              </li>
            )
          })}
        </ul>
        <span {...sx(styles.reset, sheet.resetAlign === 'end' && styles.resetEnd, !resettable && styles.resetIdle)} style={place(sheet.reset)}>
          <Stamp aria-disabled={!resettable} onClick={() => send({ type: 'reset' })}>
            {STICK_IT_ON.reset}
          </Stamp>
        </span>
      </div>

      <p {...sx(common.srOnly)} role="status" aria-live="polite" aria-atomic="true" data-stick-status="">
        {announcement(state.said, day.goal)}
      </p>
    </section>
  )
}

const styles = stylex.create({
  root: {
    position: 'relative',
    // The stickers' own stacking stays inside the section.
    isolation: 'isolate',
    boxSizing: 'border-box',
    // Under 900px the sheet's last row ends 12px over the stage's foot: this much more paper keeps it
    // clear of the ink field that follows. The stage itself keeps its height.
    marginBottom: { default: '12px', '@media (min-width: 900px)': 0 },
  },
  field: {
    position: 'absolute',
    insetInline: 0,
    top: 0,
    backgroundColor: 'var(--lb-accent)',
  },
  words: {
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    color: 'var(--lb-cream)',
    '--lb-field-note': '#FFFFFF',
  },
  eyebrow: {
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
    color: 'var(--lb-field-note)',
    whiteSpace: 'nowrap',
  },
  figureBlock: {
    // The words stand on the field's foot; what the height spares opens above the figure.
    marginTop: 'auto',
  },
  wall: {
    position: 'absolute',
  },
  // The two already on the page live at their spots, level: their lean is their own transform.
  fixedHome: {
    position: 'absolute',
  },
  tray: {
    position: 'absolute',
  },
  line: {
    position: 'absolute',
    display: 'flex',
    alignItems: 'center',
    margin: 0,
    textWrap: 'balance',
  },
  cells: {
    position: 'absolute',
    display: 'flex',
    flexWrap: 'wrap',
    alignContent: 'flex-start',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  // On a phone the row of three sits centered under the row of four.
  cellsCentred: { justifyContent: 'center' },
  cell: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    flexShrink: 0,
  },
  cellBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  kcal: {
    height: '16px',
    whiteSpace: 'nowrap',
  },
  reset: {
    position: 'absolute',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  resetEnd: { justifyContent: 'flex-end' },
  // Nothing to start over: not there, its box kept. Focused (it was just pressed), it stays, grayed.
  resetIdle: { visibility: { default: 'hidden', ':focus-within': 'visible' }, opacity: 0.45 },
})
