import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOODS, SECTION_IDS, STREAK, WIDGETS, sampleWeek } from '../../foundation/content'
import { dayTotals } from '../../foundation/dayMath'
import { formatFigure } from '../../foundation/figures'
import { stagger, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle } from '../../foundation/Sticker'
import type { FoodId } from '../../foundation/stickers'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'
import { tone } from '../../foundation/type.stylex'
import { useVisitorDay } from '../../foundation/visitorDay'
import { CameraDisc } from './CameraDisc'
import {
  LAST_BITE,
  TODAY_MEDIUM,
  WEEK_SIDE,
  appTilt,
  largest,
  monthName,
  placeSizes,
  placeStyle,
  todayPair,
  weekLetters,
  weekStyle,
  type Place,
} from './places'

/*
 * Home Screen (storyboard 7): the app's four widgets as what they are, the page's own fields, at
 * about their real size on a phone and half as large again on a wide screen, laid out as a Home
 * Screen lays them out. Coded recreations of Widgets/*.swift: same places, same type sizes, same
 * crops, every length a share of `--u`, the side of a small widget. Small type on tomato is white
 * where the app sets cream at 74 percent, so it passes AA here.
 *
 * The four the body names, each once, as one block of a Home Screen with straight edges: two
 * mediums and two smalls make three columns by two rows from 600px, two by three on a phone.
 *
 * They print the visitor's own day, the foods they stuck on in Stick it on: Today the number with
 * the latest two stickers; Last bite the last one landed; Seven days one sticker to a day, today's
 * its largest.
 *
 * One beat: when 40 percent of the widgets are in view, the stickers inside them are pressed on
 * in a wave, 60 ms apart. A sticker that arrives later (the day changed) is pressed on the next
 * time the widgets are in view; a figure simply changes. The widgets themselves never move.
 */

/** The widgets' visibility: `seen` once 40 percent has been in view, `inView` while it is. */
interface Shelf {
  seen: boolean
  inView: boolean
}

function useShelf(ref: RefObject<Element | null>, amount: number): Shelf {
  const [shelf, setShelf] = useState<Shelf>(() =>
    typeof IntersectionObserver === 'function' ? { seen: false, inView: false } : { seen: true, inView: true },
  )
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        const inView = entry.isIntersecting && entry.intersectionRatio >= amount
        setShelf((was) => (was.inView === inView ? was : { seen: was.seen || inView, inView }))
      },
      { threshold: [0, amount] },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, amount])
  return shelf
}

/** Turns in the first wave, left to right and top to bottom: Today's two, the last bite, the week's six. */
const TURN = { today: 0, last: 2, week: 3 } as const

export function Widgets() {
  const id = SECTION_IDS.widgets
  const [now] = useState(() => new Date())
  const measure = useRef<HTMLDivElement>(null)
  const shelf = useShelf(measure, 0.4)
  const day = useVisitorDay()
  const totals = dayTotals(day)
  const pair = todayPair(day)
  const last: FoodId | undefined = day[day.length - 1]
  const figure = formatFigure(totals.kcal)
  const long = figure.length > 3

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.section)}>
      <div {...sx(frame.container, styles.layout)}>
        <div {...sx(styles.words)}>
          <SectionHead id={`${id}-title`} title={WIDGETS.title} />
        </div>
        <div ref={measure} {...sx(styles.measure)}>
          <ul {...sx(styles.shelf)}>
            <li {...sx(styles.cell, styles.cellWide)}>
              <div
                {...sx(styles.widget, styles.medium, styles.tomato)}
                role="img"
                aria-label={`${WIDGETS.names.today}, ${monthName(now)}. ${figure} kilocalories${pair.length > 0 ? `: ${pair.map((food) => FOODS[food].name).join(', ')}` : ''}`}
              >
                <Spread foods={pair} places={TODAY_MEDIUM} first={TURN.today} shelf={shelf} />
                <div {...sx(styles.todayText, styles.todayTextWide)}>
                  <p {...sx(styles.eyebrow, styles.onTomato)}>
                    {WIDGETS.todayEyebrow} · {monthName(now)}
                  </p>
                  <p {...sx(styles.figure, styles.figureMedium, long && styles.figureMediumLong)}>{figure}</p>
                  <p {...sx(styles.line, styles.onTomato)}>kcal</p>
                </div>
              </div>
            </li>

            <li {...sx(styles.cell)}>
              <div
                {...sx(styles.widget, styles.small, styles.paper)}
                role="img"
                aria-label={`${WIDGETS.names.last}, ${last ? FOODS[last].name : WIDGETS.lastNone}`}
              >
                {last && (
                  <Placed
                    key={last}
                    id={last}
                    box={placeStyle(last, LAST_BITE)}
                    sizes={placeSizes(last, LAST_BITE.side)}
                    tilt={appTilt(FOODS[last].name)}
                    turn={TURN.last}
                    shelf={shelf}
                  />
                )}
                <div {...sx(styles.lastText)}>
                  <p {...sx(styles.eyebrow, tone.tomato)}>{WIDGETS.names.last}</p>
                  <p {...sx(styles.lastName)}>{last ? FOODS[last].name : WIDGETS.lastNone}</p>
                </div>
              </div>
            </li>

            <li {...sx(styles.cell, styles.orderAdd)}>
              <div {...sx(styles.widget, styles.small, styles.tomato)} role="img" aria-label={WIDGETS.names.add}>
                <span {...sx(styles.disc)}>
                  <CameraDisc />
                </span>
                <p {...sx(styles.addWords)}>{WIDGETS.addFood}</p>
              </div>
            </li>

            <li {...sx(styles.cell, styles.cellWide)}>
              <WeekField now={now} today={largest(day)} shelf={shelf} />
            </li>
          </ul>
        </div>
      </div>
    </section>
  )
}

/**
 * One sticker at its place in a widget. The box is level; the sticker inside it carries the tilt.
 * It is a ghost until its turn: its place in the first wave, or, if it arrived after that wave
 * (the visitor's day changed), the next time the widgets are in view.
 */
function Placed({
  id,
  box,
  sizes,
  tilt,
  turn,
  shelf,
  style,
}: {
  id: FoodId
  /** Where its level box stands and how wide it is; the stylesheet centres it there. */
  box: CSSProperties
  sizes: string
  tilt: number
  turn: number
  shelf: Shelf
  style?: stylex.StyleXStyles
}) {
  const { reduced } = useLbMotion()
  const handle = useRef<StickerHandle>(null)
  const [late] = useState(() => shelf.seen)
  const [down, setDown] = useState(false)

  useEffect(() => {
    const sticker = handle.current
    if (down || reduced || !shelf.inView || !sticker) return
    let live = true
    void Promise.all([sticker.decoded, wait(late ? 0 : turn * stagger.wave)]).then(() => {
      if (!live) return
      setDown(true)
      void sticker.pressOn()
    })
    return () => {
      live = false
    }
  }, [down, reduced, shelf.inView, late, turn])

  return (
    <span {...sx(styles.placed, style)} style={box}>
      <Sticker
        ref={handle}
        id={id}
        width="100%"
        sizes={sizes}
        tilt={tilt}
        state={reduced || down ? 'down' : 'ghost'}
        decorative
      />
    </span>
  )
}

/** A Today widget's two foods at their places, the larger first and on top (`StickerSpread`). */
function Spread({ foods, places, first, shelf }: { foods: readonly FoodId[]; places: readonly Place[]; first: number; shelf: Shelf }) {
  return (
    <>
      {foods.map((id, i) => (
        <Placed
          key={id}
          id={id}
          box={placeStyle(id, places[i])}
          sizes={placeSizes(id, places[i].side)}
          tilt={appTilt(FOODS[id].name)}
          turn={first + i}
          shelf={shelf}
          style={i === 0 ? styles.onTop : undefined}
        />
      ))}
    </>
  )
}

/** Seven days on an ink field, ending on today, which stands on the one tomato mark (`WeekField`). */
function WeekField({ now, today, shelf }: { now: Date; today: FoodId | undefined; shelf: Shelf }) {
  const week = sampleWeek(now).map((day) => (day.current ? { ...day, top: today } : day))
  const letters = weekLetters(now)
  return (
    <div {...sx(styles.widget, styles.medium, styles.ink)} role="img" aria-label={`${WIDGETS.names.week}. ${STREAK_NOTE}`}>
      <div {...sx(styles.weekHead)}>
        <p {...sx(styles.weekTitle)}>{WIDGETS.names.week}</p>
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
              <Placed
                key={day.top}
                id={day.top}
                box={weekStyle(day.top)}
                sizes={placeSizes(day.top, WEEK_SIDE)}
                tilt={0}
                turn={TURN.week + index}
                shelf={shelf}
              />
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

/** From 600px the shelf has three columns; from 900px the words stand beside it, as the page turn's do. */
const THREE = '@media (min-width: 600px)'
const BESIDE = '@media (min-width: 900px)'

const styles = stylex.create({
  section: {
    boxSizing: 'border-box',
    // The streak follows close: two small rewards, read as one run of paper.
    paddingBottom: 'clamp(40px, 4.5vw, 64px)',
    // From 900px the page turn above ends close too (pageTurn.stylex.ts `section`).
    paddingTop: { default: null, [BESIDE]: 'clamp(40px, 4vw, 60px)' },
    // No `content-visibility: auto`: its size estimate is exact at one width only, and where it is
    // off, a browser without scroll anchoring (Safari) jumps when the section renders above the viewport.
  },
  /* Under 900px the head, then the shelf. From 900px the shelf takes columns 1 to 7 and the head
     8 to 12, standing on the shelf's foot: its rule on the line the widgets end on, and on the
     container's right margin. (The page turn before it is the other way round, its head on the
     sheet's top.) */
  layout: {
    display: { default: 'flex', [BESIDE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    columnGap: 'var(--lb-gutter)',
    rowGap: { default: '32px', [THREE]: '40px' },
    alignItems: 'start',
  },
  words: {
    gridColumn: '8 / -1',
    gridRow: '1',
    display: 'flex',
    flexDirection: 'column',
    // Over the block, the head's rule ends where the widgets do; beside it, it ends on their foot.
    alignSelf: { default: 'stretch', [BESIDE]: 'end' },
  },
  // The box the widgets are measured against (`cqi` below), so they scale as one.
  measure: {
    gridColumn: '1 / span 7',
    gridRow: '1',
    width: '100%',
    containerType: 'inline-size',
  },
  /*
   * A Home Screen's grid, filled edge to edge. Two columns of small widgets on a phone (about the
   * 170pt of a real one): Today, then Last bite and Add food, then Seven days. From 600px three
   * columns: Today and Last bite, then Seven days and Add food, so no two fields of one colour
   * touch. From 600px it fills its box exactly: the container's width under the words, columns 1
   * to 7 beside them.
   */
  shelf: {
    '--gap': { default: '16px', [THREE]: '20px', [BESIDE]: '24px' },
    '--u': {
      default: 'min(200px, calc((100cqi - var(--gap)) / 2))',
      [THREE]: 'calc((100cqi - 2 * var(--gap)) / 3)',
    },
    '--m': 'calc(var(--u) * 2 + var(--gap))',
    display: 'grid',
    gridTemplateColumns: { default: 'repeat(2, var(--u))', [THREE]: 'repeat(3, var(--u))' },
    gap: 'var(--gap)',
    justifyContent: { default: 'center', [THREE]: 'start' },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  cell: {
    minWidth: 0,
  },
  cellWide: {
    gridColumn: 'span 2',
  },
  orderAdd: { order: { default: 0, [THREE]: 1 } },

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
  todayTextWide: { width: '60%', boxSizing: 'border-box' },
  eyebrow: {
    margin: 0,
    fontSize: u(11),
    fontWeight: 800,
    letterSpacing: '0.14em',
    lineHeight: 1.2,
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
  },
  // The figure's line keeps one height whatever it reads; a four-digit day is set smaller on its foot.
  figure: {
    display: 'flex',
    alignItems: 'flex-end',
    margin: 0,
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 900,
    fontVariantNumeric: 'lining-nums tabular-nums',
    letterSpacing: '-0.035em',
    lineHeight: 0.98,
    whiteSpace: 'nowrap',
    color: 'var(--lb-cream)',
  },
  // 50 percent of the height.
  figureMedium: { height: 'calc(var(--u) * 0.49)', fontSize: 'calc(var(--u) * 0.5)', marginTop: u(2), marginLeft: u(-3) },
  figureMediumLong: { fontSize: 'calc(var(--u) * 0.4)' },
  line: {
    margin: 0,
    fontSize: u(13),
    fontWeight: 600,
    lineHeight: 1.25,
    whiteSpace: 'nowrap',
  },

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
