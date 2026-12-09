import type { CSSProperties, ReactNode } from 'react'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOODS, GOALS, WALL, WALL_SPOTS, type WallSpot } from './content'
import { useLbMotion } from './motion'
import { Sticker } from './Sticker'
import { STICKERS, stickerSide, type FoodId, type Meal } from './stickers'
import { frame } from './tokens.stylex'
import { text } from './type.stylex'
import { CountText, GiantFigure, formatFigure } from './Type'

/*
 * A day page, as the app prints it (Docs/Design.md, "The day page"): a flat field with the day's
 * name and its kilocalories as one giant figure, the line that says what is left, the three
 * macros over their thin lines, then the meals as type, a figure and a rule with their stickers
 * on bare paper. Where the day has one meal, its name stands on the field and its stickers cross
 * the field's lower edge.
 *
 * The page is laid out from the start for every food of the day: a slot exists for each whether
 * it has landed or not, captions keep their room, and no landing changes a height.
 */

export interface DayData {
  key: string
  tone: 'tomato' | 'ink'
  eyebrow: string
  weekday: string
  goal: number
  meals: { name: Meal; foods: FoodId[] }[]
}

export interface DayPageProps {
  day: DayData
  /** Which foods are on the page, in landing order. Totals derive from this. */
  landed: readonly FoodId[]
  /**
   * 'sheet': a phone-proportioned page. It fills its parent's width (300 to 380px is the design
   * range) and height; give the parent the size, the 28px corners and `overflow: hidden`.
   * 'wide': the full-width field of Stick it on, with the wall of nine spots across its lower edge.
   */
  layout: 'sheet' | 'wide'
  week?: { key: string; numeral: string; top?: FoodId; current?: boolean }[]
  /** CSS font-size of the giant figure. */
  figureSize?: string
  /** A slot exists for every food of the day, landed or not. Called with null on unmount. */
  slotRef?: (id: FoodId, el: HTMLElement | null) => void
  /** Lets a scene own the sticker element in a slot. The slot is the die-cut's level box. */
  renderSticker?: (id: FoodId) => ReactNode
  /** 'wide' only: set on the paper beside (from 900px) or under the wall's lower half. */
  children?: ReactNode
}

/** The sum of the foods on the page. */
export function dayTotals(landed: readonly FoodId[]): { kcal: number; protein: number; carbs: number; fat: number } {
  const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  for (const id of new Set(landed)) {
    const food = FOODS[id]
    if (!food) continue
    totals.kcal += food.kcal
    totals.protein += food.protein
    totals.carbs += food.carbs
    totals.fat += food.fat
  }
  return totals
}

/**
 * The line under the figure. Nothing eaten: `of 2,000 kcal`. Under or at the goal:
 * `1,483 left of 2,000`. Past it: `369 over` (set in black weight) + `the 2,000 kcal goal`.
 */
export function goalLine(kcal: number, goal: number): { strong?: string; rest: string } {
  const eaten = Math.round(kcal)
  const target = Math.round(goal)
  if (eaten <= 0) return { rest: `of ${formatFigure(target)} kcal` }
  if (eaten > target) return { strong: `${formatFigure(eaten - target)} over`, rest: `the ${formatFigure(target)} kcal goal` }
  return { rest: `${formatFigure(target - eaten)} left of ${formatFigure(target)}` }
}

/** `goalLine` as one string, for labels and live regions. */
export function goalLineText(kcal: number, goal: number): string {
  const line = goalLine(kcal, goal)
  return line.strong ? `${line.strong} ${line.rest}` : line.rest
}

/** A meal's rows: the fewest that hold it at three a row, filled evenly, longer rows first. */
export function mealRows<T>(items: readonly T[], perRow = 3): T[][] {
  const rowCount = Math.ceil(items.length / perRow)
  const rows: T[][] = []
  let at = 0
  for (let row = 0; row < rowCount; row += 1) {
    const size = Math.ceil((items.length - at) / (rowCount - row))
    rows.push(items.slice(at, at + size))
    at += size
  }
  return rows
}

/** No sticker on a meal's row is taller than this many base units (the app's ceiling on a tall food). */
const ROW_CEILING = 1.2

/** A food's width on a meal's row, in base units: its area follows its kilocalories, in its own aspect. */
export function cellScale(id: FoodId): number {
  const meta = STICKERS[id]
  const aspect = meta.w / meta.h
  const side = stickerSide(FOODS[id].kcal, 1)
  const width = Math.min(side * Math.sqrt(aspect), ROW_CEILING * aspect)
  return Math.round(width * 1000) / 1000
}

const SHEET_SIZES = '(min-width: 900px) 180px, 45vw'
const WALL_SIZES = '(min-width: 900px) 260px, 50vw'

export function DayPage(props: DayPageProps) {
  return props.layout === 'wide' ? <WidePage {...props} /> : <SheetPage {...props} />
}

/* ── Shared parts ────────────────────────────────────────────── */

function useDay(day: DayData, landed: readonly FoodId[]) {
  const foods = day.meals.flatMap((meal) => meal.foods)
  const down = landed.filter((id) => foods.includes(id))
  return { foods, down, totals: dayTotals(down) }
}

function GoalLine({ kcal, goal }: { kcal: number; goal: number }) {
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

function Macros({ totals }: { totals: { protein: number; carbs: number; fat: number } }) {
  return (
    <div {...sx(styles.macros)}>
      <MacroCell name="Protein" grams={totals.protein} goal={GOALS.protein} />
      <MacroCell name="Carbs" grams={totals.carbs} goal={GOALS.carbs} />
      <MacroCell name="Fat" grams={totals.fat} goal={GOALS.fat} />
    </div>
  )
}

function WeekStrip({ week }: { week: NonNullable<DayPageProps['week']> }) {
  return (
    <ol {...sx(styles.week)} aria-hidden="true">
      {week.map((day) => (
        <li key={day.key} {...sx(styles.weekDay)}>
          <span {...sx(styles.weekTop)}>
            {day.top ? (
              <Sticker id={day.top} width="100%" tilt={STICKERS[day.top].tilt / 2} decorative sizes="40px" />
            ) : (
              <span {...sx(styles.weekDot)} />
            )}
          </span>
          <span {...sx(text.figureCaption, styles.weekNumeral, day.current && styles.weekCurrent)}>{day.numeral}</span>
        </li>
      ))}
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
  xstyle,
}: {
  id: FoodId
  down: boolean
  tilt: number
  sizes: string
  slotRef?: DayPageProps['slotRef']
  renderSticker?: DayPageProps['renderSticker']
  style?: CSSProperties
  xstyle?: Parameters<typeof sx>[0]
}) {
  const meta = STICKERS[id]
  return (
    <div
      ref={slotRef ? (el) => slotRef(id, el) : undefined}
      {...sx(styles.slot, xstyle)}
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

function MealHead({ name, kcal, onField }: { name: Meal; kcal: number; onField?: boolean }) {
  return (
    <div {...sx(styles.mealHead, onField && styles.mealHeadOnField)}>
      <div {...sx(styles.mealHeadRow)}>
        <h3 {...sx(text.title, styles.mealName)}>{name}</h3>
        {/* No figure until the meal's first sticker is down; its room is kept. */}
        <p {...sx(text.label, styles.mealKcal, kcal <= 0 && styles.away)}>
          <CountText value={kcal} /> <span {...sx(styles.mealUnit)}>kcal</span>
        </p>
      </div>
      {!onField && <div {...sx(frame.rule)} role="presentation" />}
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
                  <p {...sx(styles.caption, !landed && styles.away)}>
                    <span {...sx(text.label, styles.captionName, tall && styles.captionNameTall)}>
                      <span>{food.name}</span>
                    </span>
                    <span {...sx(text.figureCaption, styles.captionKcal)}>{formatFigure(food.kcal)} kcal</span>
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

function SheetPage({ day, landed, week, figureSize, slotRef, renderSticker }: DayPageProps) {
  const { down, totals } = useDay(day, landed)
  const single = day.meals.length === 1
  const vars = { '--lb-giant': figureSize ?? 'min(36cqi, 136px)' } as CSSProperties
  const mealKcal = (foods: FoodId[]) => dayTotals(down.filter((id) => foods.includes(id))).kcal

  return (
    <div {...sx(styles.sheet)} style={vars} data-day-page={day.key} data-layout="sheet" data-tone={day.tone}>
      <div {...sx(styles.sheetField, day.tone === 'tomato' ? styles.tomato : styles.ink)}>
        <div {...sx(styles.eyebrowRow)}>
          <p {...sx(text.eyebrow, styles.note)}>{day.eyebrow}</p>
        </div>
        <p {...sx(styles.weekday)}>{day.weekday}</p>
        {week && <WeekStrip week={week} />}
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

/* ── The wide field and its wall ─────────────────────────────── */

function WallSlot({
  small,
  large,
  order,
  down,
  slotRef,
  renderSticker,
}: {
  small: WallSpot
  large: WallSpot
  order: number
  down: boolean
  slotRef?: DayPageProps['slotRef']
  renderSticker?: DayPageProps['renderSticker']
}) {
  const place = {
    '--lb-x-s': `${small.x * 100}%`,
    '--lb-y-s': `${small.y * 100}%`,
    '--lb-x-l': `${large.x * 100}%`,
    '--lb-y-l': `${large.y * 100}%`,
    width: `calc(var(--lb-wall-base) * ${cellScale(small.id)})`,
    zIndex: down ? 1 + order : 0,
  } as CSSProperties
  return (
    <Slot
      id={small.id}
      down={down}
      tilt={small.tilt}
      sizes={WALL_SIZES}
      slotRef={slotRef}
      renderSticker={renderSticker}
      style={place}
      xstyle={styles.wallSlot}
    />
  )
}

function WidePage({ day, landed, figureSize, slotRef, renderSticker, children }: DayPageProps) {
  const { foods, down, totals } = useDay(day, landed)
  const vars = { '--lb-giant': figureSize ?? 'clamp(136px, 17vw, 260px)' } as CSSProperties
  const wallVars = {
    '--lb-wall-aspect-s': String(WALL.small.aspect),
    '--lb-wall-aspect-l': String(WALL.large.aspect),
    '--lb-wall-base-s': `${WALL.small.base * 100}cqi`,
    '--lb-wall-base-l': `${WALL.large.base * 100}cqi`,
  } as CSSProperties

  return (
    <div {...sx(styles.wide)} style={vars} data-day-page={day.key} data-layout="wide" data-tone={day.tone}>
      <div {...sx(styles.wideField, day.tone === 'tomato' ? styles.tomato : styles.ink)}>
        <div {...sx(frame.container, styles.wideContent)}>
          <div {...sx(styles.eyebrowRow)}>
            <p {...sx(text.eyebrow, styles.note)}>
              {day.eyebrow} · {day.weekday}
            </p>
          </div>
          <div {...sx(styles.wideFigure)}>
            <GiantFigure value={totals.kcal} minCh={0} label={`${formatFigure(totals.kcal)} of ${formatFigure(day.goal)} kilocalories`} />
            <GoalLine kcal={totals.kcal} goal={day.goal} />
            <Macros totals={totals} />
          </div>
        </div>
        <div {...sx(styles.wallEdge)}>
          <div {...sx(frame.container, styles.wallRail)}>
            <div {...sx(styles.wall)} style={wallVars} data-wall="">
              {WALL_SPOTS.small
                .filter((spot) => foods.includes(spot.id))
                .map((spot) => (
                  <WallSlot
                    key={spot.id}
                    small={spot}
                    large={WALL_SPOTS.large.find((other) => other.id === spot.id) ?? spot}
                    order={down.indexOf(spot.id)}
                    down={down.includes(spot.id)}
                    slotRef={slotRef}
                    renderSticker={renderSticker}
                  />
                ))}
            </div>
          </div>
        </div>
      </div>
      <div {...sx(styles.widePaper)}>
        <div {...sx(frame.container)}>
          <div {...sx(styles.wideChildren)}>{children}</div>
        </div>
      </div>
    </div>
  )
}

const LARGE = '@media (min-width: 900px)'

const styles = stylex.create({
  tomato: {
    backgroundColor: 'var(--lb-tomato)',
    '--lb-field-note': '#FFFFFF',
  },
  ink: {
    backgroundColor: 'var(--lb-ink-field)',
    '--lb-field-note': 'rgba(253, 244, 227, 0.86)',
    '--lb-ghost-ink': '#FDF4E3',
  },
  note: { color: 'var(--lb-field-note)' },
  away: { visibility: 'hidden' },

  eyebrowRow: {
    display: 'flex',
    alignItems: 'center',
    minHeight: '44px',
  },
  weekday: {
    fontFamily: 'var(--lb-serif)',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 700,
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
  goalStrong: { fontWeight: 900, color: 'var(--lb-field-note)' },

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
    fontWeight: 900,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  macroGoal: {
    fontWeight: 600,
    fontSize: '12px',
  },
  macroLine: {
    position: 'relative',
    display: 'block',
    height: '3px',
    marginTop: '7px',
    marginBottom: '5px',
    backgroundColor: 'rgba(253, 244, 227, 0.3)',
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
  weekTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'min(30px, 78%)',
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
    color: '#17130F',
  },

  slot: {
    position: 'relative',
    flexShrink: 0,
    maxWidth: 'none',
  },

  /* Sheet */
  sheet: {
    containerType: 'inline-size',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    backgroundColor: 'var(--lb-paper)',
    backgroundImage: 'var(--lb-paper-tile)',
    backgroundSize: '256px 256px',
    color: 'var(--lb-ink)',
    textAlign: 'start',
    '--lb-cell-base': '22cqi',
    '--lb-row-h': '28cqi',
    '--lb-sheet-pad': 'clamp(16px, 5.4cqi, 22px)',
  },
  sheetField: {
    flexShrink: 0,
    paddingInline: 'var(--lb-sheet-pad)',
    paddingTop: '10px',
    color: 'var(--lb-cream)',
  },
  figureBlock: {
    marginTop: '16px',
  },
  fieldFoot: { height: '22px' },
  straddleRoom: { height: 'calc(var(--lb-row-h) / 2)' },
  sheetPaper: {
    flexGrow: 1,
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
    fontWeight: 900,
    fontVariantNumeric: 'lining-nums tabular-nums',
    whiteSpace: 'nowrap',
    color: 'var(--lb-field-note, inherit)',
  },
  mealUnit: { fontWeight: 600 },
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
  captionNameTall: { height: '34px' },
  captionKcal: {
    color: 'var(--lb-ink-muted)',
    fontSize: '12.5px',
    whiteSpace: 'nowrap',
  },

  /* Wide */
  wide: {
    containerType: 'inline-size',
    position: 'relative',
    width: '100%',
    textAlign: 'start',
  },
  wideField: {
    position: 'relative',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    color: 'var(--lb-cream)',
    paddingTop: { default: '12px', [LARGE]: '32px' },
    paddingBottom: {
      default: 'calc(100cqi / 2.6 + 12px)',
      [LARGE]: '56px',
    },
    minHeight: { default: 0, [LARGE]: 'max(56svh, 460px)' },
  },
  wideContent: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1,
  },
  wideFigure: {
    marginTop: { default: '8px', [LARGE]: 'auto' },
    paddingTop: { default: 0, [LARGE]: '24px' },
    width: { default: '100%', [LARGE]: '50%' },
  },
  wallEdge: {
    position: 'absolute',
    insetInline: 0,
    bottom: 0,
    height: 0,
    zIndex: 1,
  },
  wallRail: {
    position: 'relative',
    height: 0,
  },
  wall: {
    containerType: 'inline-size',
    position: 'absolute',
    top: 0,
    right: { default: 0, [LARGE]: 'var(--lb-margin)' },
    width: { default: '100%', [LARGE]: 'min(760px, 56%)' },
    aspectRatio: { default: 'var(--lb-wall-aspect-s)', [LARGE]: 'var(--lb-wall-aspect-l)' },
    transform: 'translateY(-50%)',
    '--lb-wall-base': { default: 'var(--lb-wall-base-s)', [LARGE]: 'var(--lb-wall-base-l)' },
  },
  wallSlot: {
    position: 'absolute',
    left: { default: 'var(--lb-x-s)', [LARGE]: 'var(--lb-x-l)' },
    top: { default: 'var(--lb-y-s)', [LARGE]: 'var(--lb-y-l)' },
    transform: 'translate(-50%, -50%)',
  },
  widePaper: {
    boxSizing: 'border-box',
    paddingTop: { default: 'calc(100cqi / 2.6 + 32px)', [LARGE]: '48px' },
    minHeight: { default: 0, [LARGE]: 'calc(min(760px, 56cqi) * 0.2764 + 48px)' },
  },
  wideChildren: {
    width: { default: '100%', [LARGE]: 'calc(41.666% - 12px)' },
  },
})
