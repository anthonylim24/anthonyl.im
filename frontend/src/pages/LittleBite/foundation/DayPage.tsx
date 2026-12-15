import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOODS, GOALS } from './content'
import { useLbMotion } from './motion'
import { Sticker } from './Sticker'
import { cellScale, dayTotals, goalLine, mealRows } from './dayMath'
import { STICKERS, stickerAspect, type FoodId, type Meal } from './stickers'
import { frame, ring } from './tokens.stylex'
import { text, tone } from './type.stylex'
import { CountText, GiantFigure, Measure } from './Type'
import { formatFigure } from './figures'
import { fitPage, type Heap, type Point } from './heap'
import { layout } from '@/styles/common.stylex'

/*
 * A day page, as the app prints it (Docs/Design.md, "The day page"): a flat field with the day's
 * name and its kilocalories as one giant figure, the line that says what is left, the three
 * macros over their thin lines, then the meals as type, a figure and a rule with their stickers
 * on bare paper. Where the day has one meal, its name stands on the field and its stickers cross
 * the field's lower edge.
 *
 * The page is laid out from the start for every food of the day: a slot exists for each whether
 * it has landed or not, captions keep their room, and no landing changes a height.
 *
 * With `heap`, the paper is one heap of the day's foods sized to the paper the sheet has
 * (heap.ts) instead of rows under each meal: the field ends on the meals and their totals, and
 * comes down to the line through the heap's first row.
 */

export interface DayData {
  key: string
  tone: 'accent' | 'ink'
  eyebrow: string
  weekday: string
  goal: number
  meals: { name: Meal; foods: FoodId[] }[]
}

export interface DayPageProps {
  day: DayData
  /** Which foods are on the page, in landing order. Totals derive from this. */
  landed: readonly FoodId[]
  /** The week strip. A day with a `label` is a button when `onDay` is given; the label names it. */
  week?: { key: string; numeral: string; top?: FoodId; current?: boolean; label?: string }[]
  /** Called with a day's key when its place in the week strip is pressed. */
  onDay?: (key: string) => void
  /** CSS font-size of the giant figure. */
  figureSize?: string
  /** A slot exists for every food of the day, landed or not. Called with null on unmount. */
  slotRef?: (id: FoodId, el: HTMLElement | null) => void
  /** Lets a scene own the sticker element in a slot. The slot is the die-cut's level box. */
  renderSticker?: (id: FoodId) => ReactNode
  /** The day's foods as one heap sized to the paper, in place of rows under each meal. */
  heap?: HeapOptions
}

export interface HeapOptions {
  /** Triangles of the sheet, in px from its top left corner, that nothing printed comes near. */
  avoid?: readonly (readonly Point[])[]
  /**
   * The giant figure in px: `base` as a rule, up to `max` (and the sheet's width) where the food
   * leaves the paper room to spare, down to `min` before the food shrinks.
   */
  figure: { min: number; base: number; max: number }
  /** The line under a heap the paper could not hold whole: `and 2 more`. */
  more: (count: number) => string
  /** A short sheet: the field's words are set closer, so the paper has more room. */
  dense?: boolean
}

const SHEET_SIZES = '(min-width: 900px) 180px, 45vw'
/** Px the figure gap keeps at its least, and on a dense page. */
const FIGURE_GAP = { roomy: 16, dense: 8 } as const
/** Px between the field's words and the highest sticker, and on a dense page. */
const HEAP_GAP = { roomy: 12, dense: 8 } as const
/** Px of paper under the heap. */
const HEAP_FOOT = 14
/** Px a heap that leaves foods off keeps under it for the line that counts them, which sits in the paper's foot. */
const MORE_ROOM = 10

/** The line under the figure. Needs `--lb-giant` and `--lb-field-note` from the field it is on. */
export function GoalLine({ kcal, goal }: { kcal: number; goal: number }) {
  const line = goalLine(kcal, goal)
  // Keyed, so the old line leaves and the new one arrives: text never cross-fades.
  return (
    <p {...sx(text.label, styles.goal)} key={line.strong ? 'over' : kcal <= 0 ? 'none' : 'left'} aria-hidden="true">
      {line.strong && <strong {...sx(styles.goalStrong)}>{line.strong} </strong>}
      {line.rest}
    </p>
  )
}

function MacroCell({ name, grams, goal }: { name: string; grams: number; goal: number }) {
  const { spring } = useLbMotion()
  const share = goal > 0 ? Math.min(grams / goal, 1) : 0
  const past = goal > 0 && grams > goal ? goal / grams : null
  const transition = spring('smooth')
  return (
    <div {...sx(styles.macro)} role="img" aria-label={`${name}, ${grams} of ${goal} grams`}>
      <span {...sx(text.eyebrow, styles.macroName)}>{name}</span>
      <span {...sx(styles.macroFigures)}>
        <span {...sx(text.label, styles.macroGrams)}>
          <CountText value={grams} format={(value) => String(Math.round(value))} />
        </span>
        <span {...sx(text.figureCaption, styles.macroGoal)}>/{goal} g</span>
      </span>
      <span {...sx(styles.macroLine)}>
        <motion.span {...sx(styles.macroFill)} initial={false} animate={{ scaleX: share }} transition={transition} />
        {/* Past its goal the line is the whole amount eaten: a tick where the goal fell, heavier past it. */}
        <motion.span
          {...sx(styles.macroPast)}
          initial={false}
          animate={{ scaleX: past === null ? 0 : 1 - past, opacity: past === null ? 0 : 1 }}
          transition={transition}
        />
        <motion.span
          {...sx(styles.macroTickTrack)}
          initial={false}
          animate={{ x: `${(past ?? 1) * 100}%`, opacity: past === null ? 0 : 1 }}
          transition={transition}
        >
          <span {...sx(styles.macroTick)} />
        </motion.span>
      </span>
    </div>
  )
}

export function Macros({ totals, dense }: { totals: { protein: number; carbs: number; fat: number }; dense?: boolean }) {
  return (
    <div {...sx(styles.macros, dense && styles.macrosDense)}>
      <MacroCell name="Protein" grams={totals.protein} goal={GOALS.protein} />
      <MacroCell name="Carbs" grams={totals.carbs} goal={GOALS.carbs} />
      <MacroCell name="Fat" grams={totals.fat} goal={GOALS.fat} />
    </div>
  )
}

/**
 * For each day of the strip that can be pressed: its place `j` in its run of neighbors that can
 * be, and the run's length `k`. A strip day can be narrower than a 44px target; the buttons of a
 * run then tile a block 44px a day, centered on the run, reaching into the plain days beside it,
 * while each day's face stays over its own column.
 */
function hitRuns(pressable: readonly boolean[]): ({ j: number; k: number } | null)[] {
  const runs: ({ j: number; k: number } | null)[] = pressable.map(() => null)
  let at = 0
  while (at < pressable.length) {
    if (!pressable[at]) {
      at += 1
      continue
    }
    let end = at
    while (end < pressable.length && pressable[end]) end += 1
    for (let i = at; i < end; i += 1) runs[i] = { j: i - at, k: end - at }
    at = end
  }
  return runs
}

function WeekStrip({
  week,
  tone,
  onDay,
  dense,
}: {
  week: NonNullable<DayPageProps['week']>
  tone: DayData['tone']
  onDay?: DayPageProps['onDay']
  dense?: boolean
}) {
  const runs = hitRuns(week.map((day) => Boolean(onDay && day.label)))
  return (
    <ol {...sx(styles.week, dense && styles.weekDense)} aria-hidden={onDay ? undefined : 'true'}>
      {week.map((day, index) => {
        const run = runs[index]
        // Where some days are buttons, a day with no page to turn to is printed quieter.
        const quiet = Boolean(onDay) && !run
        const face = (
          <>
            <span {...sx(styles.weekTop, dense && styles.weekTopDense, quiet && styles.weekTopQuiet)}>
              {day.top ? (
                // A tall food stands no taller than its box is wide, so the row reads even.
                <Sticker
                  id={day.top}
                  width={`${Math.min(1, stickerAspect(day.top)) * 100}%`}
                  tilt={STICKERS[day.top].tilt / 2}
                  decorative
                  sizes="40px"
                />
              ) : (
                <span {...sx(styles.weekDot)} />
              )}
            </span>
            <span
              {...sx(text.figureCaption, styles.weekNumeral, day.current && styles.weekCurrent, quiet && styles.weekNumeralQuiet)}
            >
              {day.numeral}
            </span>
          </>
        )
        if (!onDay || !run) {
          return (
            <li
              key={day.key}
              {...sx(styles.weekDay, dense && styles.weekDayDense, quiet && styles.weekDayQuiet)}
              aria-hidden={onDay ? 'true' : undefined}
            >
              {face}
            </li>
          )
        }
        const hit = { '--lb-hit-l': String(run.j - run.k / 2), '--lb-hit-r': String(run.k / 2 - run.j - 1) } as CSSProperties
        return (
          <li key={day.key} {...sx(styles.weekDay, styles.weekDayPressable)}>
            <button
              type="button"
              {...sx(styles.weekButton, tone === 'accent' ? ring.accent : ring.ink)}
              style={hit}
              aria-label={day.label}
              aria-current={day.current ? 'date' : undefined}
              data-week-day={day.key}
              onClick={() => onDay(day.key)}
            >
              <span {...sx(styles.weekDay, dense && styles.weekDayDense, styles.weekFace)}>{face}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function Slot({
  id,
  down,
  tilt,
  sizes,
  slotRef,
  renderSticker,
  style,
}: {
  id: FoodId
  down: boolean
  tilt: number
  sizes: string
  slotRef?: DayPageProps['slotRef']
  renderSticker?: DayPageProps['renderSticker']
  style?: CSSProperties
}) {
  const meta = STICKERS[id]
  return (
    <div
      ref={slotRef ? (el) => slotRef(id, el) : undefined}
      {...sx(styles.slot)}
      style={{ aspectRatio: `${meta.w} / ${meta.h}`, ...style }}
      data-slot={id}
      data-landed={down ? '' : undefined}
    >
      {renderSticker ? (
        renderSticker(id)
      ) : (
        <Sticker id={id} width="100%" state={down ? 'down' : 'ghost'} tilt={tilt} decorative sizes={sizes} />
      )}
    </div>
  )
}

/* ── The sheet ───────────────────────────────────────────────── */

function MealHead({ name, kcal, onField, dense }: { name: Meal; kcal: number; onField?: boolean; dense?: boolean }) {
  return (
    <div {...sx(styles.mealHead, onField && styles.mealHeadOnField, dense && styles.mealHeadDense)}>
      <div {...sx(styles.mealHeadRow)}>
        <h3 {...sx(text.title, styles.mealName)}>{name}</h3>
        {/* No figure until the meal's first sticker is down; its room is kept. */}
        <p {...sx(text.label, styles.mealKcal, kcal <= 0 && styles.away)}>
          <CountText value={kcal} /> <span {...sx(styles.mealUnit)}>kcal</span>
        </p>
      </div>
      {!onField && <div {...sx(frame.rule, frame.ruleThin)} role="presentation" />}
    </div>
  )
}

function MealRows({
  foods,
  down,
  straddle,
  slotRef,
  renderSticker,
}: {
  foods: FoodId[]
  down: readonly FoodId[]
  straddle?: boolean
  slotRef?: DayPageProps['slotRef']
  renderSticker?: DayPageProps['renderSticker']
}) {
  const rows = mealRows(foods)
  const columns = Math.max(...rows.map((row) => row.length), 1)
  return (
    <div {...sx(styles.rows, straddle && styles.rowsStraddle)}>
      {rows.map((row, rowIndex) => {
        // One block of name lines per row: as tall as its longest name needs.
        const tall = row.some((id) => FOODS[id].name.length > 13)
        return (
          <ul
            key={row.join(' ')}
            {...sx(styles.row)}
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            data-meal-row={rowIndex}
          >
            {row.map((id) => {
              const food = FOODS[id]
              const landed = down.includes(id)
              return (
                <li key={id} {...sx(styles.cell)} style={{ zIndex: landed ? 1 + down.indexOf(id) : 0 }}>
                  <div {...sx(styles.cellSticker)}>
                    <Slot
                      id={id}
                      down={landed}
                      tilt={food.pageTilt}
                      sizes={SHEET_SIZES}
                      slotRef={slotRef}
                      renderSticker={renderSticker}
                      style={{ width: `calc(var(--lb-cell-base) * ${cellScale(id)})` }}
                    />
                  </div>
                  {/* The caption is printed as the sticker is pressed; its room is there from the start. */}
                  <p {...sx(styles.caption, !landed && styles.away)} data-caption="">
                    <span {...sx(text.label, styles.captionName, tall && styles.captionNameTall)}>
                      <span>{food.name}</span>
                    </span>
                    <span {...sx(text.figureCaption, tone.ink, styles.captionKcal)}>
                      <Measure figure={formatFigure(food.kcal)} unit="kcal" />
                    </span>
                  </p>
                </li>
              )
            })}
          </ul>
        )
      })}
    </div>
  )
}

/** The meals of a day of several, each with its total, on one quiet line that wraps between meals. */
function MealsLine({ meals, dense }: { meals: { name: Meal; kcal: number }[]; dense?: boolean }) {
  return (
    <ul {...sx(text.label, styles.mealsLine, dense && styles.mealHeadDense)}>
      {meals.map((meal) => (
        <li key={meal.name} {...sx(styles.mealsItem)}>
          {meal.name} <span {...sx(styles.mealsKcal)}>{formatFigure(meal.kcal)}</span> kcal
        </li>
      ))}
    </ul>
  )
}

interface Laid {
  heap: Heap
  figure: number
}

/**
 * Where the heap lies and how large the figure stands, from the sheet as CSS laid it out. The
 * field's words are measured with the figure gap at its least; they grow by 0.9 px for each px of
 * figure (its box is 0.8 of it, the line under it 0.1 further down). Everything is read from the
 * layout as it stands, the figure's size included, so a measure taken before the last answer has
 * reached the layout still agrees with itself. `ruler` prints the day's total at the figure's size:
 * the figure on show may still be counting to it.
 */
function useHeap(
  pageRef: RefObject<HTMLDivElement | null>,
  fieldRef: RefObject<HTMLDivElement | null>,
  gapRef: RefObject<HTMLDivElement | null>,
  tailRef: RefObject<HTMLDivElement | null>,
  rulerRef: RefObject<HTMLSpanElement | null>,
  foods: readonly FoodId[],
  heap: HeapOptions | undefined,
): Laid | null {
  const [laid, setLaid] = useState<Laid | null>(null)
  const key = foods.join(' ')
  useLayoutEffect(() => {
    const page = pageRef.current
    const field = fieldRef.current
    const gap = gapRef.current
    const tail = tailRef.current
    const ruler = rulerRef.current
    if (!heap || !page || !field || !gap || !tail || !ruler) return
    const measure = () => {
      const width = page.clientWidth
      const height = page.clientHeight
      // The size the layout used: under reduced motion every change still runs a 0.01ms transition,
      // so for a frame the figure (and all that hangs off it) is at its last size, not `--lb-giant`.
      const shown = parseFloat(getComputedStyle(ruler).fontSize)
      if (width <= 0 || height <= 0 || !(shown > 0)) return
      const pad = parseFloat(getComputedStyle(field).paddingLeft) || 0
      const spacing = heap.dense ? 'dense' : 'roomy'
      const words = tail.offsetTop - (gap.offsetHeight - FIGURE_GAP[spacing]) - 0.9 * shown
      // The figure is never wider than the field's words.
      const digits = ruler.offsetWidth
      const widest = digits > 0 ? ((width - 2 * pad) * shown) / digits : Infinity
      const next = fitPage(
        key.split(' ') as FoodId[],
        { left: pad, right: width - pad, bottom: height - HEAP_FOOT, avoid: heap.avoid, more: MORE_ROOM, top: (figure) => words + 0.9 * figure + HEAP_GAP[spacing] },
        { ...heap.figure, max: Math.min(heap.figure.max, Math.floor(widest)) },
      )
      setLaid(next)
    }
    measure()
    let live = true
    void document.fonts?.ready.then(() => {
      if (live) measure()
    })
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(page)
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [pageRef, fieldRef, gapRef, tailRef, rulerRef, key, heap])
  return heap ? laid : null
}

function HeapLayer({ laid, more }: { laid: Laid; more: HeapOptions['more'] }) {
  const { stickers, rest, captioned } = laid.heap
  return (
    <div {...sx(styles.heap)} data-heap="" aria-hidden="true">
      {stickers.map((sticker) => (
        <div
          key={sticker.id}
          {...sx(styles.heapSticker)}
          style={{ left: sticker.x - sticker.w / 2, top: sticker.y - sticker.h / 2, width: sticker.w, height: sticker.h }}
          data-food={sticker.id}
        >
          <Sticker id={sticker.id} width={sticker.w} tilt={sticker.tilt} decorative />
        </div>
      ))}
      {captioned &&
        stickers.map((sticker) => (
          <p key={sticker.id} {...sx(styles.heapCaption)} style={{ left: sticker.x, top: sticker.captionY }} data-caption="">
            <span {...sx(text.label, styles.heapCaptionName)}>{FOODS[sticker.id].name}</span>
            <span {...sx(text.figureCaption, tone.ink, styles.captionKcal)}>
              <Measure figure={formatFigure(FOODS[sticker.id].kcal)} unit="kcal" />
            </span>
          </p>
        ))}
      {rest.length > 0 && <p {...sx(text.figureCaption, styles.heapMore)}>{more(rest.length)}</p>}
    </div>
  )
}

export function DayPage({ day, landed, week, onDay, figureSize, slotRef, renderSticker, heap }: DayPageProps) {
  const foods = day.meals.flatMap((meal) => meal.foods)
  const down = landed.filter((id) => foods.includes(id))
  const totals = dayTotals(down)
  const single = day.meals.length === 1
  const mealKcal = (mealFoods: FoodId[]) => dayTotals(down.filter((id) => mealFoods.includes(id))).kcal

  const pageRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLDivElement>(null)
  const gapRef = useRef<HTMLDivElement>(null)
  const tailRef = useRef<HTMLDivElement>(null)
  const rulerRef = useRef<HTMLSpanElement>(null)
  const laid = useHeap(pageRef, fieldRef, gapRef, tailRef, rulerRef, down, heap)
  const giant = heap ? `${laid?.figure ?? heap.figure.base}px` : (figureSize ?? 'min(36cqi, 136px)')
  const vars = { '--lb-giant': giant } as CSSProperties

  if (heap) {
    // The field comes down to the line through the heap's first row; its words end over the heap.
    const fieldStyle = laid ? { height: laid.heap.edge, flexGrow: 0 } : undefined
    const dense = heap.dense === true
    const tail = laid ? laid.heap.edge - laid.heap.top + HEAP_GAP[dense ? 'dense' : 'roomy'] : 0
    return (
      <div ref={pageRef} {...sx(styles.sheet)} style={vars} data-day-page={day.key} data-tone={day.tone}>
        <div ref={fieldRef} {...sx(styles.sheetField, styles.heapField, day.tone === 'accent' ? styles.accent : styles.ink)} style={fieldStyle}>
          <div {...sx(styles.eyebrowRow, dense && styles.eyebrowRowDense)}>
            <p {...sx(text.eyebrow, styles.note)}>{day.eyebrow}</p>
          </div>
          <p {...sx(styles.weekday)}>{day.weekday}</p>
          {week && <WeekStrip week={week} tone={day.tone} onDay={onDay} dense={dense} />}
          <div ref={gapRef} {...sx(styles.figureGap, dense && styles.figureGapDense)} />
          <div {...sx(styles.figureBlock)}>
            <GiantFigure value={totals.kcal} minCh={0} label={`${formatFigure(totals.kcal)} of ${formatFigure(day.goal)} kilocalories`} />
            <GoalLine kcal={totals.kcal} goal={day.goal} />
            <Macros totals={totals} dense={dense} />
          </div>
          {single ? (
            <MealHead name={day.meals[0].name} kcal={mealKcal(day.meals[0].foods)} onField dense={dense} />
          ) : (
            <MealsLine meals={day.meals.map((meal) => ({ name: meal.name, kcal: mealKcal(meal.foods) }))} dense={dense} />
          )}
          <div ref={tailRef} {...sx(styles.heapTail)} style={{ height: tail }} />
        </div>
        <div {...sx(styles.heapPaper)} />
        {/* What the heap shows, for assistive tech: each food under its meal. */}
        <ul {...sx(layout.srOnly)}>
          {down.map((id) => (
            <li key={id}>
              {FOODS[id].meal}: {FOODS[id].name}, {formatFigure(FOODS[id].kcal)} kcal
            </li>
          ))}
        </ul>
        {laid && <HeapLayer laid={laid} more={heap.more} />}
        <span ref={rulerRef} {...sx(text.giant, styles.figureRuler)} aria-hidden="true">
          {formatFigure(totals.kcal)}
        </span>
      </div>
    )
  }

  return (
    <div {...sx(styles.sheet)} style={vars} data-day-page={day.key} data-tone={day.tone}>
      <div {...sx(styles.sheetField, day.tone === 'accent' ? styles.accent : styles.ink)}>
        <div {...sx(styles.eyebrowRow)}>
          <p {...sx(text.eyebrow, styles.note)}>{day.eyebrow}</p>
        </div>
        <p {...sx(styles.weekday)}>{day.weekday}</p>
        {week && <WeekStrip week={week} tone={day.tone} onDay={onDay} />}
        {/* 16px; and where a scene lets the field grow (--lb-sheet-field-grow), the figure goes down to the meal. */}
        <div {...sx(styles.figureGap)} />
        <div {...sx(styles.figureBlock)}>
          <GiantFigure value={totals.kcal} minCh={0} label={`${formatFigure(totals.kcal)} of ${formatFigure(day.goal)} kilocalories`} />
          <GoalLine kcal={totals.kcal} goal={day.goal} />
          <Macros totals={totals} />
        </div>
        {single && <MealHead name={day.meals[0].name} kcal={mealKcal(day.meals[0].foods)} onField />}
        {/* The field comes down to the middle line of the meal's first row. */}
        {single ? <div {...sx(styles.straddleRoom)} /> : <div {...sx(styles.fieldFoot)} />}
      </div>
      <div {...sx(styles.sheetPaper)}>
        {single ? (
          <MealRows foods={day.meals[0].foods} down={down} straddle slotRef={slotRef} renderSticker={renderSticker} />
        ) : (
          day.meals.map((meal) => (
            <section key={meal.name} {...sx(styles.meal)} aria-label={meal.name}>
              <MealHead name={meal.name} kcal={mealKcal(meal.foods)} />
              <MealRows foods={meal.foods} down={down} slotRef={slotRef} renderSticker={renderSticker} />
            </section>
          ))
        )}
      </div>
    </div>
  )
}

const styles = stylex.create({
  accent: {
    backgroundColor: 'var(--lb-accent)',
    '--lb-field-note': '#FFFFFF',
  },
  ink: {
    backgroundColor: 'var(--lb-ink-field)',
    '--lb-field-note': 'rgba(255, 248, 230, 0.86)',
    '--lb-ghost-ink': '#FFF8E6',
  },
  note: { color: 'var(--lb-field-note)' },
  away: { visibility: 'hidden' },

  // A scene may set --lb-sheet-eyebrow on an ancestor to give the meal rows more room.
  eyebrowRow: {
    display: 'flex',
    alignItems: 'center',
    minHeight: 'var(--lb-sheet-eyebrow, 44px)',
  },
  weekday: {
    fontFamily: 'var(--lb-display)',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 800,
    fontSize: 'clamp(28px, 9.6cqi, 38px)',
    letterSpacing: '-0.022em',
    lineHeight: 1,
    height: '1em',
    margin: 0,
    marginTop: '-4px',
    whiteSpace: 'nowrap',
    color: 'var(--lb-cream)',
  },

  goal: {
    margin: 0,
    // Clear of a comma's tail, which hangs under the figure's fixed box.
    marginTop: 'calc(var(--lb-giant) * 0.1 + 4px)',
    height: '20px',
    whiteSpace: 'nowrap',
    color: 'var(--lb-field-note)',
  },
  goalStrong: { fontWeight: 800, color: 'var(--lb-field-note)' },

  macros: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    columnGap: '12px',
    marginTop: '14px',
    maxWidth: '440px',
  },
  macro: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
  },
  macroName: {
    fontSize: '10.5px',
    letterSpacing: '0.1em',
    color: 'var(--lb-field-note)',
    whiteSpace: 'nowrap',
  },
  macroFigures: {
    display: 'flex',
    alignItems: 'baseline',
    marginTop: '2px',
    height: '22px',
    whiteSpace: 'nowrap',
    color: 'var(--lb-field-note)',
  },
  macroGrams: {
    fontSize: '17px',
    fontWeight: 800,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  macroGoal: {
    fontWeight: 700,
    fontSize: '12px',
  },
  macroLine: {
    position: 'relative',
    display: 'block',
    height: '3px',
    marginTop: '7px',
    marginBottom: '5px',
    backgroundColor: 'rgba(255, 248, 230, 0.3)',
  },
  macroFill: {
    position: 'absolute',
    inset: 0,
    backgroundColor: 'var(--lb-cream)',
    transformOrigin: '0 50%',
  },
  macroPast: {
    position: 'absolute',
    insetInline: 0,
    top: '-2px',
    height: '7px',
    backgroundColor: 'var(--lb-cream)',
    transformOrigin: '100% 50%',
    opacity: 0,
  },
  macroTickTrack: {
    position: 'absolute',
    insetInline: 0,
    top: '-5px',
    height: '13px',
    opacity: 0,
    pointerEvents: 'none',
  },
  macroTick: {
    position: 'absolute',
    left: '-1px',
    top: 0,
    width: '2px',
    height: '100%',
    backgroundColor: 'var(--lb-cream)',
  },

  week: {
    containerType: 'inline-size',
    // Above the giant figure, whose line box can reach up over the strip's buttons.
    position: 'relative',
    zIndex: 1,
    display: 'grid',
    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
    listStyleType: 'none',
    margin: 0,
    marginTop: '12px',
    padding: 0,
  },
  weekDay: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '4px',
  },
  // A share of the column (the strip is the query container), not of its parent: a day that is a
  // button sits in a box as wide as its face, and a percentage there would shrink its sticker.
  weekTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'min(30px, 78cqi / 7)',
    height: '30px',
  },
  weekDot: {
    width: '5px',
    height: '5px',
    borderRadius: '50%',
    backgroundColor: 'var(--lb-field-note)',
    opacity: 0.7,
  },
  weekNumeral: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderRadius: '50%',
    color: 'var(--lb-field-note)',
  },
  weekCurrent: {
    backgroundColor: 'var(--lb-cream)',
    color: '#1135AE',
  },
  // A day the strip cannot turn to: smaller, fainter, and not something to grab.
  weekDayQuiet: { cursor: 'default' },
  weekTopQuiet: { opacity: 0.5, transform: 'scale(0.7)' },
  weekNumeralQuiet: { fontWeight: 500, opacity: 0.8 },
  /* A day that has a page is a button at least 44px wide. Where its column is narrower, the
     buttons of a run share a block 44px a day centered on the run (hitRuns places each through
     --lb-hit-l / -r) and each face is moved back over its own column. The strip is the query
     container, so a column is 100cqi / 7. */
  weekDayPressable: {
    alignItems: 'stretch',
    '--lb-hit-extra': 'max(0px, 44px - 100cqi / 7)',
  },
  weekButton: {
    display: 'flex',
    justifyContent: 'center',
    minHeight: '44px',
    marginBlock: 0,
    marginLeft: 'calc(var(--lb-hit-l, -0.5) * var(--lb-hit-extra))',
    marginRight: 'calc(var(--lb-hit-r, -0.5) * var(--lb-hit-extra))',
    padding: 0,
    borderWidth: 0,
    borderRadius: '10px',
    backgroundColor: 'transparent',
    color: 'inherit',
    font: 'inherit',
    cursor: 'pointer',
    appearance: 'none',
    WebkitTapHighlightColor: 'transparent',
    touchAction: 'manipulation',
    // Focused from the keyboard, it is scrolled clear of the fixed top bar.
    scrollMarginTop: '96px',
  },
  weekFace: {
    position: 'relative',
    left: 'calc((var(--lb-hit-r, -0.5) - var(--lb-hit-l, -0.5)) * var(--lb-hit-extra) / 2)',
  },

  slot: {
    position: 'relative',
    flexShrink: 0,
    maxWidth: 'none',
  },

  /* Sheet */
  sheet: {
    containerType: 'inline-size',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    backgroundColor: 'var(--lb-paper)',
    backgroundImage: 'var(--lb-paper-tile)',
    backgroundSize: '512px 512px',
    color: 'var(--lb-ink)',
    textAlign: 'start',
    // A scene may set --lb-sheet-cell / --lb-sheet-row on an ancestor to give the meal rows more room.
    '--lb-cell-base': 'var(--lb-sheet-cell, 22cqi)',
    '--lb-row-h': 'var(--lb-sheet-row, 28cqi)',
    '--lb-sheet-pad': 'clamp(16px, 5.4cqi, 22px)',
  },
  /* The paper under the field takes a tall sheet's spare height, unless a scene sets
     --lb-sheet-field-grow: 1 on an ancestor; then the field does, and its figure stands on the meal. */
  sheetField: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 'var(--lb-sheet-field-grow, 0)',
    flexShrink: 0,
    paddingInline: 'var(--lb-sheet-pad)',
    paddingTop: '10px',
    color: 'var(--lb-cream)',
  },
  figureGap: {
    flexGrow: 1,
    flexShrink: 0,
    minHeight: '16px',
  },
  figureBlock: {
    flexShrink: 0,
  },
  fieldFoot: { flexShrink: 0, height: '22px' },
  straddleRoom: { flexShrink: 0, height: 'calc(var(--lb-row-h) / 2)' },
  sheetPaper: {
    flexGrow: 'calc(1 - var(--lb-sheet-field-grow, 0))',
    flexShrink: 0,
    paddingInline: 'var(--lb-sheet-pad)',
    paddingBottom: '20px',
  },
  meal: {
    paddingTop: '18px',
  },
  mealHead: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  mealHeadOnField: {
    marginTop: '20px',
    color: 'var(--lb-cream)',
  },
  mealHeadRow: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: '12px',
  },
  mealName: {
    fontSize: 'clamp(22px, 7cqi, 27px)',
    lineHeight: 1.1,
    color: 'inherit',
  },
  mealKcal: {
    margin: 0,
    fontWeight: 800,
    fontVariantNumeric: 'lining-nums tabular-nums',
    whiteSpace: 'nowrap',
    color: 'var(--lb-field-note, inherit)',
  },
  mealUnit: { fontWeight: 700 },
  rows: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    paddingTop: '6px',
  },
  rowsStraddle: {
    paddingTop: 0,
    marginTop: 'calc(var(--lb-row-h) / -2)',
  },
  row: {
    display: 'grid',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  cell: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    minWidth: 0,
  },
  cellSticker: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: 'var(--lb-row-h)',
  },
  caption: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1px',
    margin: 0,
    marginTop: '4px',
    width: '100%',
    textAlign: 'center',
    color: 'var(--lb-ink)',
  },
  captionName: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    fontSize: '13.5px',
    lineHeight: '17px',
    height: '17px',
    textWrap: 'balance',
  },
  // Two lines for a long name, unless the page is wide enough to print every name on one.
  captionNameTall: { height: { default: '34px', '@container (min-width: 420px)': '17px' } },
  // The figure in ink at 700, its unit muted at 600 (Measure), as on Stick it on's sheet.
  captionKcal: {
    fontSize: '12.5px',
    whiteSpace: 'nowrap',
  },

  /* The heap (`heap`): the field is as tall as the layout says and the paper takes the rest. */
  heapField: { flexGrow: 1 },
  heapTail: { flexShrink: 0 },
  heapPaper: { flexGrow: 1 },
  mealsLine: {
    display: 'flex',
    flexWrap: 'wrap',
    columnGap: '16px',
    rowGap: '2px',
    listStyleType: 'none',
    margin: 0,
    marginTop: '18px',
    padding: 0,
    color: 'var(--lb-field-note)',
  },
  mealsItem: { whiteSpace: 'nowrap' },

  /* A dense page (a short sheet): the field's words closer together, never smaller. */
  eyebrowRowDense: { minHeight: '26px' },
  weekDense: { marginTop: '8px' },
  weekDayDense: { gap: '2px' },
  weekTopDense: { width: 'min(24px, 78cqi / 7)', height: '24px' },
  figureGapDense: { minHeight: '8px' },
  macrosDense: { marginTop: '10px' },
  mealHeadDense: { marginTop: '12px' },
  mealsKcal: {
    fontWeight: 800,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  heap: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
  },
  heapSticker: { position: 'absolute' },
  // The day's total at the figure's size, never seen: how wide the figure will stand.
  figureRuler: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 'max-content',
    whiteSpace: 'nowrap',
    visibility: 'hidden',
    pointerEvents: 'none',
  },
  heapCaption: {
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1px',
    margin: 0,
    transform: 'translateX(-50%)',
    textAlign: 'center',
    whiteSpace: 'nowrap',
    color: 'var(--lb-ink)',
  },
  heapCaptionName: {
    fontSize: '13.5px',
    lineHeight: '17px',
  },
  heapMore: {
    position: 'absolute',
    left: 'var(--lb-sheet-pad)',
    bottom: '5px',
    lineHeight: '16px',
    margin: 0,
    color: 'var(--lb-ink-muted)',
    whiteSpace: 'nowrap',
  },
})
