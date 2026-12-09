import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOODS, GOALS, SECTION_IDS, STREAK, TODAY_START, WIDGETS, sampleWeek } from '../../foundation/content'
import { dayTotals, goalLineText } from '../../foundation/dayMath'
import { stagger, useInViewOnce, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle, type StickerState } from '../../foundation/Sticker'
import type { FoodId } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { formatFigure } from '../../foundation/figures'
import { text, tone } from '../../foundation/type.stylex'
import { CameraDisc } from './CameraDisc'
import {
  LAST_BITE,
  TODAY_MEDIUM,
  TODAY_SMALL,
  WEEK_SIDE,
  appTilt,
  monthName,
  placeSizes,
  placeStyle,
  weekLetters,
  type Place,
} from './places'

/*
 * Home Screen (storyboard 7): the app's four widgets as what they are, the page's own fields.
 * Coded recreations of Widgets/*.swift: same places, same type sizes, same crops, every length a
 * share of `--u`, the side of a small widget (158px at full size). Small type on tomato is white
 * where the app sets cream at 74 percent, so it passes AA here.
 *
 * One beat: when 40 percent of the widgets are in view, the stickers inside them are pressed on
 * in a wave, 60 ms apart, left to right. The widgets themselves never move.
 */

/** A sticker's turn in the wave, and how the widget that holds it reads its state. */
interface Wave {
  state(index: number): StickerState
  ref(index: number): (handle: StickerHandle | null) => void
}

/** Stickers in the wave: two in each Today widget, the week's six, the last bite. */
const TODAY_FOODS: readonly FoodId[] = TODAY_START
const WAVE = { todaySmall: 0, todayMedium: 2, week: 4 } as const

function usePressWave(start: boolean): Wave {
  const { reduced } = useLbMotion()
  const handles = useRef<(StickerHandle | null)[]>([])
  const pressed = useRef(new Set<number>())
  const [down, setDown] = useState<readonly number[]>([])

  useEffect(() => {
    if (!start || reduced) return
    let live = true
    handles.current.forEach((handle, index) => {
      if (!handle || pressed.current.has(index)) return
      // Its turn comes 60 ms after its neighbour's, or when its picture is ready, whichever is later.
      void Promise.all([handle.decoded, wait(index * stagger.wave)]).then(() => {
        if (!live || pressed.current.has(index)) return
        pressed.current.add(index)
        setDown((list) => [...list, index])
        void handle.pressOn()
      })
    })
    return () => {
      live = false
    }
  }, [start, reduced])

  return {
    state: (index) => (reduced || down.includes(index) ? 'down' : 'ghost'),
    ref: (index) => (handle) => {
      handles.current[index] = handle
    },
  }
}

export function Widgets() {
  const id = SECTION_IDS.widgets
  const [now] = useState(() => new Date())
  const shelf = useRef<HTMLUListElement>(null)
  const wave = usePressWave(useInViewOnce(shelf, 0.4))
  const totals = dayTotals(TODAY_FOODS)

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.section)}>
      <div {...sx(frame.container, styles.stack)}>
        <SectionHead id={`${id}-title`} title={WIDGETS.title} />
        <p {...sx(text.body, tone.ink)}>{WIDGETS.body}</p>
        <div {...sx(styles.measure)}>
          <ul ref={shelf} {...sx(styles.shelf)}>
            <Cell caption={WIDGETS.captions.today} order={styles.orderTodaySmall}>
              <div
                {...sx(styles.widget, styles.small, styles.tomato)}
                role="img"
                aria-label={`Today, ${formatFigure(totals.kcal)} of ${formatFigure(GOALS.kcal)} kilocalories`}
              >
                <Spread places={TODAY_SMALL} first={WAVE.todaySmall} wave={wave} />
                <div {...sx(styles.todayText)}>
                  <p {...sx(styles.eyebrow, styles.onTomato)}>{WIDGETS.todayEyebrow}</p>
                  <p {...sx(styles.figure, styles.figureSmall)}>{formatFigure(totals.kcal)}</p>
                  <p {...sx(styles.line, styles.onTomato)}>of {formatFigure(GOALS.kcal)} kcal</p>
                </div>
              </div>
            </Cell>

            <Cell caption={WIDGETS.captions.today} order={styles.orderTodayMedium} wide>
              <div
                {...sx(styles.widget, styles.medium, styles.tomato)}
                role="img"
                aria-label={`Today, ${formatFigure(totals.kcal)} of ${formatFigure(GOALS.kcal)} kilocalories. ${totals.protein} grams of protein, ${totals.carbs} of carbs, ${totals.fat} of fat`}
              >
                <Spread places={TODAY_MEDIUM} first={WAVE.todayMedium} wave={wave} />
                <div {...sx(styles.todayText, styles.todayTextWide)}>
                  <p {...sx(styles.eyebrow, styles.onTomato)}>
                    {WIDGETS.todayEyebrow} · {monthName(now)}
                  </p>
                  <p {...sx(styles.figure, styles.figureMedium)}>{formatFigure(totals.kcal)}</p>
                  <p {...sx(styles.line, styles.onTomato)}>kcal · {goalLineText(totals.kcal, GOALS.kcal)}</p>
                  <p {...sx(styles.macros, styles.onTomato)}>
                    <b {...sx(styles.heavy)}>{totals.protein}g</b> protein / <b {...sx(styles.heavy)}>{totals.carbs}g</b> carbs /{' '}
                    <b {...sx(styles.heavy)}>{totals.fat}g</b> fat
                  </p>
                </div>
              </div>
            </Cell>

            <Cell caption={WIDGETS.captions.week} order={styles.orderWeek} wide>
              <WeekField now={now} wave={wave} />
            </Cell>

            <Cell caption={WIDGETS.captions.add} order={styles.orderAdd}>
              <div {...sx(styles.widget, styles.small, styles.tomato)} role="img" aria-label={WIDGETS.addFood}>
                <span {...sx(styles.disc)}>
                  <CameraDisc />
                </span>
                <p {...sx(styles.addWords)}>{WIDGETS.addFood}</p>
              </div>
            </Cell>

            <Cell caption={WIDGETS.captions.last} order={styles.orderLast}>
              <div
                {...sx(styles.widget, styles.small, styles.paper)}
                role="img"
                aria-label={`${WIDGETS.captions.last}, ${WIDGETS.lastBite}`}
              >
                <Placed id="latte" place={LAST_BITE} tilt={appTilt(FOODS.latte.name)} index={LAST_INDEX} wave={wave} />
                <div {...sx(styles.lastText)}>
                  <p {...sx(styles.eyebrow, tone.tomato)}>{WIDGETS.captions.last}</p>
                  <p {...sx(styles.lastName)}>{WIDGETS.lastBite}</p>
                </div>
              </div>
            </Cell>
          </ul>
        </div>
      </div>
    </section>
  )
}

/** A widget over its caption. */
function Cell({ caption, order, wide = false, children }: { caption: string; order: stylex.StyleXStyles; wide?: boolean; children: ReactNode }) {
  return (
    <li {...sx(styles.cell, wide && styles.cellWide, order)}>
      <figure {...sx(styles.figureBox)}>
        {children}
        <figcaption {...sx(text.label, tone.muted)}>{caption}</figcaption>
      </figure>
    </li>
  )
}

/** One sticker at its place in a widget. The box is level; the sticker inside it carries the tilt. */
function Placed({
  id,
  place,
  tilt,
  index,
  wave,
  style,
}: {
  id: FoodId
  place: Place
  tilt: number
  index: number
  wave: Wave
  style?: stylex.StyleXStyles
}) {
  return (
    <span {...sx(styles.placed, style)} style={placeStyle(id, place)}>
      <Sticker
        ref={wave.ref(index)}
        id={id}
        width="100%"
        sizes={placeSizes(id, place.side)}
        tilt={tilt}
        state={wave.state(index)}
        decorative
      />
    </span>
  )
}

/** Today's two foods, the largest first and on top (`StickerSpread`). */
function Spread({ places, first, wave }: { places: readonly Place[]; first: number; wave: Wave }) {
  return (
    <>
      {TODAY_FOODS.map((id, i) => (
        <Placed
          key={id}
          id={id}
          place={places[i]}
          tilt={appTilt(FOODS[id].name)}
          index={first + i}
          wave={wave}
          style={i === 0 ? styles.onTop : undefined}
        />
      ))}
    </>
  )
}

const WEEK_PLACE: Place = { x: 0.5, y: 0.5, side: WEEK_SIDE }
/** The last bite's turn: after the week's stickers (one day of the sample week has no food). */
const LAST_INDEX = WAVE.week + 6

/** Seven days on an ink field, ending on today, which stands on the one tomato mark (`WeekField`). */
function WeekField({ now, wave }: { now: Date; wave: Wave }) {
  const week = sampleWeek(now)
  const letters = weekLetters(now)
  let turn = WAVE.week
  return (
    <div
      {...sx(styles.widget, styles.medium, styles.ink)}
      role="img"
      aria-label={`${WIDGETS.captions.week}. ${STREAK_NOTE}`}
    >
      <div {...sx(styles.weekHead)}>
        <p {...sx(styles.weekTitle)}>{WIDGETS.captions.week}</p>
        <p {...sx(styles.weekNote)}>{STREAK_NOTE}</p>
      </div>
      <div {...sx(styles.weekDays)}>
        {week.map((day, index) => (
          <div key={day.key} {...sx(styles.day, day.current && styles.dayToday)}>
            {day.current && <span {...sx(styles.tab)} />}
            <span {...sx(styles.dayLetter, !day.current && styles.quiet, !day.top && !day.current && styles.bare)}>
              {letters[index]}
            </span>
            <span {...sx(styles.dayNumeral, !day.top && !day.current && styles.bare)}>{day.numeral}</span>
            {day.top ? (
              <Placed id={day.top} place={WEEK_PLACE} tilt={0} index={turn++} wave={wave} />
            ) : (
              <span {...sx(styles.dot)} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The streak the Streak section shows, as the widget writes it. */
const STREAK_NOTE = `${STREAK.days[STREAK.earned - 1]}-day streak`

/** A share of `--u`, for a length the app gives in points on a 158pt widget. */
const u = (points: number) => `calc(var(--u) * ${Math.round((points / 158) * 10000) / 10000})`

const TODAY_ROW = '@media (min-width: 760px)'
const ONE_ROW = '@media (min-width: 1280px)'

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
  // The box the widgets are measured against (`cqi` below), so a narrow phone scales them down whole.
  measure: {
    containerType: 'inline-size',
    paddingTop: { default: '20px', '@media (min-width: 900px)': '36px' },
  },
  /*
   * Under 760px: two columns of small widgets, a medium across both. From 760px: four columns.
   * From 1280px: all five in one row.
   */
  shelf: {
    '--gap': { default: '16px', [ONE_ROW]: '24px' },
    '--u': {
      default: 'min(158px, calc((100cqi - 16px) / 2))',
      [TODAY_ROW]: '158px',
      [ONE_ROW]: 'min(158px, calc((100cqi - 96px) / 7.2785))',
    },
    // A medium widget: two small ones and the gap between them (338pt beside 158pt on a phone).
    '--m': {
      default: 'calc(var(--u) * 2 + var(--gap))',
      [ONE_ROW]: 'calc(var(--u) * 2.1392)',
    },
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(2, var(--u))',
      [TODAY_ROW]: 'repeat(4, var(--u))',
      [ONE_ROW]: 'var(--u) var(--m) var(--m) var(--u) var(--u)',
    },
    columnGap: 'var(--gap)',
    rowGap: { default: '20px', [TODAY_ROW]: '28px' },
    justifyContent: { default: 'center', [ONE_ROW]: 'space-between' },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  cell: {
    minWidth: 0,
  },
  cellWide: {
    gridColumn: { default: 'span 2', [ONE_ROW]: 'auto' },
  },
  // Phone: Today + Add food, Today medium, Seven days, Last bite. Wide: Today, Today medium, Seven days, Add food, Last bite.
  orderTodaySmall: { order: 1 },
  orderAdd: { order: { default: 2, [TODAY_ROW]: 3, [ONE_ROW]: 4 } },
  orderTodayMedium: { order: { default: 3, [TODAY_ROW]: 2 } },
  orderWeek: { order: { default: 4, [ONE_ROW]: 3 } },
  orderLast: { order: 5 },
  figureBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    margin: 0,
  },

  /* ── A widget: one flat field with the Home Screen's corners. Level, always. ── */
  widget: {
    position: 'relative',
    boxSizing: 'border-box',
    height: 'var(--u)',
    borderRadius: u(22),
    overflow: 'hidden',
    isolation: 'isolate',
    fontFamily: 'var(--lb-serif)',
    fontSynthesis: 'none',
    textAlign: 'start',
    cursor: 'default',
  },
  small: { width: 'var(--u)' },
  medium: { width: 'var(--m)' },
  tomato: {
    backgroundColor: 'var(--lb-tomato)',
    color: 'var(--lb-cream)',
    '--lb-ghost-ink': 'var(--lb-cream)',
  },
  ink: {
    backgroundColor: 'var(--lb-ink-field)',
    color: 'var(--lb-cream)',
    '--lb-ghost-ink': 'var(--lb-cream)',
  },
  // Bare paper would vanish into the page: the label stock, inside a hairline.
  paper: {
    backgroundColor: 'var(--lb-card)',
    color: 'var(--lb-ink)',
    boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--lb-ink) 12%, transparent)',
  },
  onTomato: { color: 'var(--lb-on-tomato)' },

  placed: {
    position: 'absolute',
    display: 'block',
    transform: 'translate(-50%, -50%)',
    pointerEvents: 'none',
  },
  onTop: { zIndex: 1 },

  /* ── Today ── */
  todayText: {
    position: 'relative',
    zIndex: 2,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    padding: u(16),
  },
  todayTextWide: { width: '58%', boxSizing: 'border-box' },
  eyebrow: {
    margin: 0,
    fontSize: u(11),
    fontWeight: 800,
    letterSpacing: '0.14em',
    lineHeight: 1.2,
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
  },
  figure: {
    margin: 0,
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 900,
    fontVariantNumeric: 'lining-nums tabular-nums',
    letterSpacing: '-0.035em',
    whiteSpace: 'nowrap',
    color: 'var(--lb-cream)',
  },
  // 36 percent of the height, and 50 percent in the medium.
  figureSmall: { fontSize: 'calc(var(--u) * 0.36)', lineHeight: 0.98, marginTop: u(1), marginLeft: u(-2) },
  figureMedium: { fontSize: 'calc(var(--u) * 0.5)', lineHeight: 0.98, marginTop: u(2), marginLeft: u(-3) },
  line: {
    margin: 0,
    fontSize: u(13),
    fontWeight: 600,
    lineHeight: 1.25,
    whiteSpace: 'nowrap',
  },
  macros: {
    margin: 0,
    marginTop: u(8),
    fontSize: u(11),
    fontWeight: 600,
    lineHeight: 1.25,
    whiteSpace: 'nowrap',
  },
  heavy: { fontWeight: 800 },

  /* ── Seven days ── */
  weekHead: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: u(8),
    paddingInline: u(16),
    paddingTop: u(14),
  },
  weekTitle: {
    margin: 0,
    fontSize: u(19),
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
  },
  weekNote: {
    margin: 0,
    fontSize: u(11),
    fontWeight: 600,
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
    color: 'rgba(253, 244, 227, 0.74)',
  },
  weekDays: {
    position: 'absolute',
    top: u(45),
    bottom: 0,
    left: u(8),
    right: u(8),
    display: 'flex',
  },
  day: {
    position: 'relative',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: u(8),
    paddingBottom: u(10),
  },
  // Today's food laps its neighbours from above.
  dayToday: { zIndex: 1, color: 'var(--lb-on-tomato)' },
  // The one tomato mark: a tab rising from the widget's foot.
  tab: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: u(2),
    right: u(2),
    borderTopLeftRadius: u(14),
    borderTopRightRadius: u(14),
    backgroundColor: 'var(--lb-tomato)',
  },
  dayLetter: {
    position: 'relative',
    fontSize: u(11),
    fontWeight: 800,
    lineHeight: 1.2,
  },
  dayNumeral: {
    position: 'relative',
    fontSize: u(15),
    fontWeight: 900,
    lineHeight: 1.2,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  quiet: { opacity: 0.74 },
  // A day with no food is set fainter, so the row keeps its beat.
  bare: { opacity: 0.6 },
  dot: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: u(7),
    height: u(7),
    marginTop: u(-3.5),
    marginLeft: u(-3.5),
    borderRadius: '50%',
    backgroundColor: 'var(--lb-cream)',
    opacity: 0.2,
  },

  /* ── Add food ── */
  addWords: {
    position: 'relative',
    margin: 0,
    padding: u(16),
    paddingTop: u(13),
    // The two words, one to a line.
    width: 'min-content',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontSize: 'calc(var(--u) * 0.19)',
    fontWeight: 900,
    letterSpacing: '-0.02em',
    lineHeight: 1.08,
    color: 'var(--lb-cream)',
  },
  // side = 70 percent of the height; centre at (W - 0.37 side, H - 0.24 side); turned 6 degrees.
  disc: {
    position: 'absolute',
    left: '74.1%',
    top: '83.2%',
    width: '70%',
    height: '70%',
    transform: 'translate(-50%, -50%) rotate(-6deg)',
    color: 'var(--lb-cream)',
  },

  /* ── Last bite ── */
  lastText: {
    position: 'relative',
    zIndex: 2,
    display: 'flex',
    flexDirection: 'column',
    gap: u(2),
    paddingInline: u(16),
    paddingTop: u(14),
  },
  lastName: {
    margin: 0,
    fontSize: u(15),
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
    color: 'var(--lb-ink)',
  },
})
