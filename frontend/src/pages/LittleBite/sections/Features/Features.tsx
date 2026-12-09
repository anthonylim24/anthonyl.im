import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { animate } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FEATURES, GOALS, SECTION_IDS } from '../../foundation/content'
import { formatFigure } from '../../foundation/figures'
import { beats, pressOn, stagger, useInViewOnce, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle } from '../../foundation/Sticker'
import { frame } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'

/*
 * Also in the app (storyboard 3): the still section between Scan and Stick it on. Four facts, each
 * under one small printed object in the app's own vocabulary: a name tag being typed, a favourite
 * stuck on twice, the day's goals as the macro marks, a label for the exported file. Objects are
 * level, except the things the world lets lean: stickers, name tags, labels and stamps.
 *
 * One arrival, once, left to right: when the row is half in view, the name tag's words are typed
 * letter by letter, the two lattes are pressed on in turn, the three macro marks are drawn out to
 * the ticks at their goals, and the file's label is pressed on over its place. The caret stays
 * still, and nothing plays again. Under reduced motion everything is there from the first frame.
 */

const LATTE_TILTS = [-6, 5] as const
/** How long the name takes to type, in ms. */
const TYPE_MS = 600
/** After the name is typed: when the first macro mark starts, and when the label is pressed on. Seconds. */
const GOALS_AT = 0.36
const FILE_AT = 0.78
const WORD = FEATURES.typed

export function Features() {
  const id = SECTION_IDS.features
  const { reduced } = useLbMotion()
  const list = useRef<HTMLUListElement>(null)
  const seen = useInViewOnce(list, 0.5)
  const lattes = useRef<(StickerHandle | null)[]>([])
  const marks = useRef<(HTMLSpanElement | null)[]>([])
  const label = useRef<HTMLSpanElement>(null)
  const [down, setDown] = useState(0)
  const [letters, setLetters] = useState(0)
  const named = letters >= WORD.length

  useEffect(() => {
    if (!seen || reduced) return
    let count = 0
    const timer = setInterval(() => {
      count += 1
      setLetters(count)
      if (count >= WORD.length) clearInterval(timer)
    }, TYPE_MS / WORD.length)
    return () => clearInterval(timer)
  }, [seen, reduced])

  useEffect(() => {
    if (!named || reduced) return
    let live = true
    lattes.current.forEach((handle, index) => {
      if (!handle) return
      void Promise.all([handle.decoded, wait(index * stagger.pair)]).then(() => {
        if (!live) return
        setDown((count) => Math.max(count, index + 1))
        void handle.pressOn()
      })
    })
    // Then the goals, each mark drawn out to its tick, and the file's label pressed on.
    marks.current.forEach((mark, index) => {
      if (mark) animate(mark, { scaleX: [0, 1] }, { ...beats.trace, delay: GOALS_AT + index * stagger.wave * 1.5 })
    })
    void wait(FILE_AT).then(() => {
      if (live) void pressOn(label.current, null, { reduced: false })
    })
    return () => {
      live = false
    }
  }, [named, reduced])

  const [typed, again, goals, file] = FEATURES.rows
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.section)}>
      <div {...sx(frame.container)}>
        <h2 id={`${id}-title`} {...sx(text.title, tone.ink, styles.title)}>
          {FEATURES.title}
        </h2>
        <ul ref={list} {...sx(styles.rows)}>
          <Fact row={typed}>
            <NameTag letters={reduced ? WORD.length : letters} />
          </Fact>
          <Fact row={again}>
            <span {...sx(styles.pair)}>
              {LATTE_TILTS.map((tilt, index) => (
                <span key={tilt} {...sx(styles.latte, index === 1 && styles.latteAgain)}>
                  <Sticker
                    ref={(handle) => {
                      lattes.current[index] = handle
                    }}
                    id="latte"
                    width="100%"
                    sizes="(min-width: 600px) 190px, 100px"
                    tilt={tilt}
                    state={reduced || down > index ? 'down' : 'ghost'}
                    decorative
                  />
                </span>
              ))}
              <span {...sx(text.eyebrow, styles.stamp)}>{FEATURES.again}</span>
            </span>
          </Fact>
          <Fact row={goals}>
            <Goals marks={marks} still={reduced} />
          </Fact>
          <Fact row={file}>
            <FileLabel label={label} still={reduced} />
          </Fact>
        </ul>
      </div>
    </section>
  )
}

/** One fact: its object in a box of fixed height, then its title and detail over a rule. */
function Fact({ row, children }: { row: { title: string; detail: string }; children: ReactNode }) {
  return (
    <li {...sx(styles.row)}>
      <div {...sx(styles.object)} aria-hidden="true">
        {children}
      </div>
      <div {...sx(styles.rowText)}>
        <h3 {...sx(text.title, tone.ink, styles.rowTitle)}>{row.title}</h3>
        <p {...sx(text.body, tone.muted)}>{row.detail}</p>
      </div>
    </li>
  )
}

/**
 * A name tag with no photo under it: the food's place is still its dashed kiss-cut, and the name
 * is being typed. The tag is as wide as the whole name from the first frame; the letters not yet
 * typed hold their room unseen, so the caret walks right and nothing else moves.
 */
function NameTag({ letters }: { letters: number }) {
  return (
    <span {...sx(styles.typed)}>
      <svg {...sx(styles.place)} viewBox="0 0 100 100" focusable="false">
        <circle cx="50" cy="50" r="48" {...sx(styles.placeLine)} vectorEffect="non-scaling-stroke" />
      </svg>
      <span {...sx(styles.tag, styles.typedTag)}>
        <span {...sx(styles.letters)}>{WORD.slice(0, letters)}</span>
        <span {...sx(styles.caret)} />
        <span {...sx(styles.letters, styles.untyped)}>{WORD.slice(letters)}</span>
      </span>
    </span>
  )
}

/**
 * The day's goals as the app prints them: the figure, then each macro's ink running to the tick at
 * its goal. Until the arrival draws them only the ticks are printed (`still`: always drawn).
 */
function Goals({ marks, still }: { marks: RefObject<(HTMLSpanElement | null)[]>; still: boolean }) {
  const macros = [
    { name: FEATURES.macros[0], grams: GOALS.protein, ink: styles.protein },
    { name: FEATURES.macros[1], grams: GOALS.carbs, ink: styles.carbs },
    { name: FEATURES.macros[2], grams: GOALS.fat, ink: styles.fat },
  ]
  return (
    <span {...sx(styles.goals)}>
      <span {...sx(styles.goalKcal)}>
        <span {...sx(text.figureLarge, tone.ink, styles.goalFigure)}>{formatFigure(GOALS.kcal)}</span>
        <span {...sx(text.label, tone.muted, styles.goalUnit)}>kcal</span>
      </span>
      {macros.map((mark, index) => (
        <span key={mark.name} {...sx(styles.goalRow)}>
          <span {...sx(text.label, tone.ink, styles.goalName)}>{mark.name}</span>
          <span {...sx(styles.goalLine)}>
            <span
              ref={(el) => {
                marks.current[index] = el
              }}
              {...sx(styles.goalInk, mark.ink, !still && styles.undrawn)}
            />
            <span {...sx(styles.goalTick)} />
          </span>
          <span {...sx(text.figureCaption, tone.ink, styles.goalGrams)}>{mark.grams} g</span>
        </span>
      ))}
    </span>
  )
}

/**
 * The exported file's label: label stock with a punched hole, the journal's name and today's date.
 * Until it is pressed on, its place is printed as a dashed kiss-cut (`still`: it is always down).
 */
function FileLabel({ label, still }: { label: RefObject<HTMLSpanElement | null>; still: boolean }) {
  const [today] = useState(() => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()))
  return (
    <span {...sx(styles.fileSlot)}>
      <span {...sx(styles.fileGhost)} />
      <span ref={label} {...sx(styles.tag, styles.file, !still && styles.unprinted)}>
        <span {...sx(styles.hole)} />
        <span {...sx(styles.fileText)}>
          <span {...sx(styles.fileName)}>{FEATURES.fileLabel}</span>
          <span {...sx(styles.fileDate)}>{today}</span>
        </span>
      </span>
    </span>
  )
}

const WIDE = '@media (min-width: 1100px)'
const MID = '@media (min-width: 600px)'

// Label stock is printed: the same in both themes, with the ink of a printed label.
const STOCK = '#FDFAF4'
const STOCK_INK = '#17130F'
const STOCK_MUTED = '#5D554C'
// A hairline round the stock and the tight contact shadow under it, as a baked sticker has.
const ON_PAPER = '0 0 0 1px rgba(23, 19, 15, 0.1), 0 1px 1px rgba(23, 19, 15, 0.16), 0 3px 6px rgba(23, 19, 15, 0.1)'

const styles = stylex.create({
  section: {
    boxSizing: 'border-box',
    // No `content-visibility: auto`: its size estimate is exact at one width only, and where it is
    // off, a browser without scroll anchoring (Safari) jumps when the section renders above the viewport.
  },
  // A plain list head, smaller than every other section's name: this is the page's aside.
  title: {
    paddingBottom: { default: '16px', [WIDE]: '20px' },
    borderBottomWidth: 'var(--lb-rule)',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--lb-ink)',
  },
  /*
   * Under 600px one fact to a row, its object on the leading side. From 600px two columns, from
   * 1100px four; the object stands over its words. Every object box is the same height, so the
   * titles line up across the row. From 600px an object is set from its column's width (`cqi` of
   * this list), so the four fill their row at any width: 27px a unit at 1440, at most 28px.
   */
  rows: {
    containerType: 'inline-size',
    '--obj-unit': {
      default: '14px',
      [MID]: 'min(28px, calc((100cqi - var(--lb-gutter)) / 2 / 11.5))',
      [WIDE]: 'min(28px, calc((100cqi - 3 * var(--lb-gutter)) / 4 / 11.5))',
    },
    display: 'grid',
    gridTemplateColumns: {
      default: 'minmax(0, 1fr)',
      [MID]: 'repeat(2, minmax(0, 1fr))',
      [WIDE]: 'repeat(4, minmax(0, 1fr))',
    },
    columnGap: 'var(--lb-gutter)',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  row: {
    display: 'grid',
    gridTemplateColumns: { default: '150px minmax(0, 1fr)', [MID]: 'minmax(0, 1fr)' },
    alignContent: 'start',
    alignItems: 'start',
    columnGap: '18px',
    rowGap: { default: 0, [MID]: '24px' },
    minWidth: 0,
    paddingTop: { default: '24px', [MID]: '36px', [WIDE]: '44px' },
    paddingBottom: { default: '24px', [MID]: '32px', [WIDE]: '8px' },
    borderBottomWidth: { default: 'var(--lb-rule)', [WIDE]: 0 },
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--lb-ink)',
  },
  object: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: { default: 'center', [MID]: 'flex-start' },
    // Every length in an object is a share of its unit: 8.6 units tall.
    fontSize: 'var(--obj-unit)',
    height: '8.6em',
    fontFamily: 'var(--lb-serif)',
    fontSynthesis: 'none',
  },
  rowText: {
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '6px', [MID]: '10px' },
    minWidth: 0,
    maxWidth: '22em',
  },
  rowTitle: {
    textWrap: 'balance',
  },

  /* ── A name tag, on paper ── */
  tag: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    boxSizing: 'border-box',
    backgroundColor: STOCK,
    color: STOCK_INK,
    boxShadow: ON_PAPER,
    whiteSpace: 'nowrap',
  },
  typed: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '7.4em',
    height: '7.4em',
  },
  place: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
  },
  placeLine: {
    fill: 'var(--lb-ink)',
    fillOpacity: 0.05,
    stroke: 'var(--lb-ink)',
    strokeOpacity: 0.3,
    strokeWidth: '1.5px',
    strokeDasharray: '6 5',
  },
  typedTag: {
    gap: '0.08em',
    paddingBlock: '0.34em',
    paddingInline: '0.62em 0.5em',
    borderRadius: '0.4em',
    fontSize: '1.15em',
    fontWeight: 600,
    lineHeight: 1.25,
    transform: 'rotate(-3deg)',
  },
  // A space typed last keeps its width, so the caret never jumps.
  letters: { whiteSpace: 'pre' },
  untyped: { visibility: 'hidden' },
  // Still: nothing on an idle page blinks.
  caret: {
    display: 'block',
    width: '2px',
    height: '1.15em',
    marginLeft: '0.04em',
    backgroundColor: 'var(--lb-tomato)',
  },

  /* ── A favourite, twice ── */
  pair: {
    position: 'relative',
    display: 'block',
    width: '9.2em',
    height: '6.6em',
  },
  latte: {
    position: 'absolute',
    left: 0,
    top: '0.6em',
    display: 'block',
    width: '5.4em',
  },
  latteAgain: {
    left: '3.6em',
    top: 0,
  },
  // A small stamp: its word inside one rule, leaning, in the tomato of "today".
  stamp: {
    position: 'absolute',
    right: '-0.4em',
    bottom: '0.1em',
    zIndex: 1,
    paddingBlock: '0.3em',
    paddingInline: '0.55em',
    borderWidth: 'var(--lb-rule)',
    borderStyle: 'solid',
    borderColor: 'currentColor',
    borderRadius: '0.35em',
    backgroundColor: 'var(--lb-paper)',
    color: 'var(--lb-tomato-text)',
    fontSize: '0.72em',
    transform: 'rotate(4deg)',
  },

  /* ── The goals ── */
  goals: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.42em',
    width: { default: '100%', [MID]: '11em' },
  },
  goalKcal: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '0.35em',
    marginBottom: '0.2em',
  },
  goalFigure: {
    fontSize: '2.2em',
  },
  goalUnit: {
    fontSize: '0.72em',
  },
  goalRow: {
    display: 'grid',
    gridTemplateColumns: '3.9em minmax(0, 1fr) 2.8em',
    alignItems: 'center',
    columnGap: '0.6em',
  },
  goalName: {
    fontSize: '0.86em',
    whiteSpace: 'nowrap',
  },
  // The macro's ink, a data mark, ending on the tick at its goal. The tick is printed first.
  goalLine: {
    position: 'relative',
    display: 'block',
    height: '3px',
  },
  goalInk: {
    position: 'absolute',
    inset: 0,
    display: 'block',
    transformOrigin: '0 50%',
  },
  // Until the arrival draws it. The drawing's own frames, written on the element, take over.
  undrawn: { transform: 'scaleX(0)' },
  goalTick: {
    position: 'absolute',
    right: '-1px',
    top: '-5px',
    width: '2px',
    height: '13px',
    backgroundColor: 'var(--lb-ink)',
  },
  goalGrams: {
    fontSize: '0.78em',
    textAlign: 'end',
    whiteSpace: 'nowrap',
  },
  protein: { backgroundColor: 'var(--lb-protein)' },
  carbs: { backgroundColor: 'var(--lb-carbs)' },
  fat: { backgroundColor: 'var(--lb-fat)' },

  /* ── The file's label ── */
  // The label's place, leaning as the label does: its dashed kiss-cut, then the label over it.
  fileSlot: {
    position: 'relative',
    display: 'inline-flex',
    transform: { default: 'rotate(3deg)', [MID]: 'rotate(2deg)' },
  },
  fileGhost: {
    position: 'absolute',
    inset: 0,
    borderRadius: { default: '0.6em', [MID]: '0.53em' },
    borderWidth: '1.5px',
    borderStyle: 'dashed',
    borderColor: 'color-mix(in srgb, var(--lb-ink) 22%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--lb-ink) 4%, transparent)',
  },
  // Under 600px it stands upright, its hole at the top, so it fits the phone's narrow object column.
  file: {
    flexDirection: { default: 'column', [MID]: 'row' },
    alignItems: { default: 'flex-start', [MID]: 'center' },
    gap: { default: '0.6em', [MID]: '0.8em' },
    paddingBlock: { default: '0.75em 0.9em', [MID]: '0.85em' },
    paddingInline: { default: '0.9em', [MID]: '0.85em 1.2em' },
    borderRadius: '0.6em',
    // Beside the others from 600px it is set a little smaller, so it stands clear of its column's edge.
    fontSize: { default: '1em', [MID]: '0.88em' },
  },
  // Until it is pressed on. The press-on's own frames, written on the element, print it.
  unprinted: { opacity: 0 },
  // Punched through: the paper shows, with the stock's own edge round it.
  hole: {
    flexShrink: 0,
    width: '0.8em',
    height: '0.8em',
    borderRadius: '50%',
    backgroundColor: 'var(--lb-paper)',
    boxShadow: 'inset 0 1px 1.5px rgba(23, 19, 15, 0.3)',
  },
  fileText: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.2em',
    paddingInlineStart: { default: 0, [MID]: '0.8em' },
    paddingTop: { default: '0.6em', [MID]: 0 },
    borderColor: 'rgba(23, 19, 15, 0.3)',
    borderStyle: 'dashed',
    borderWidth: 0,
    borderTopWidth: { default: 'var(--lb-rule)', [MID]: 0 },
    borderInlineStartWidth: { default: 0, [MID]: 'var(--lb-rule)' },
  },
  // The journal's name on two lines, a tag's proportions.
  fileName: {
    maxWidth: '6.5em',
    whiteSpace: 'normal',
    fontSize: '1.05em',
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: 1.2,
  },
  fileDate: {
    fontSize: '0.8em',
    fontWeight: 600,
    lineHeight: 1.2,
    color: STOCK_MUTED,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
})
