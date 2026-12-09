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
          <Fact line={typed}>
            <NameTag letters={reduced ? WORD.length : letters} />
          </Fact>
          <Fact line={again}>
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
          <Fact line={goals}>
            <Goals marks={marks} still={reduced} />
          </Fact>
          <Fact line={file}>
            <FileLabel label={label} still={reduced} />
          </Fact>
        </ul>
      </div>
    </section>
  )
}

/** A line's sentences: `Export your journal.`, `Restore it on any iPhone.` */
const sentences = (line: string) => line.split(/(?<=\.)\s+/)

/**
 * One fact: its object standing on the bottom of a box of fixed height, then its line. A line of
 * two sentences breaks between them, and only there.
 */
function Fact({ line, children }: { line: string; children: ReactNode }) {
  return (
    <li {...sx(styles.row)}>
      <div {...sx(styles.object)} aria-hidden="true">
        {children}
      </div>
      <p {...sx(styles.line)}>
        {sentences(line).map((sentence) => (
          <span key={sentence} {...sx(styles.sentence)}>
            {sentence}
          </span>
        ))}
      </p>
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
          <span {...sx(text.label, tone.muted, styles.goalName)}>{mark.name}</span>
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
  // A plain list head, smaller than every other section's name: this is the page's aside. Still the
  // largest words here: never under 28px, and an object's largest type is 1 unit (28px at most from
  // 1100px, 23px two to a row, 16px one to a row), at most 0.85 of the head.
  title: {
    fontSize: 'clamp(28px, 2.6vw, 34px)',
    paddingBottom: { default: '16px', [WIDE]: '20px' },
    borderBottomWidth: 'var(--lb-rule)',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--lb-ink)',
  },
  /*
   * One fact to a row under 600px, two from 600px, four from 1100px: each object standing on the
   * bottom of its box, so a row's objects share one baseline, and its line under it, so a line of two
   * sentences has the width to keep each whole. From 1100px the four stand on the page's grid,
   * columns 1, 4, 7 and 10, three columns each. An object is set from the list's width (`cqi`): 28px
   * a unit at most, and 23px two to a row, where the head is smallest.
   */
  rows: {
    containerType: 'inline-size',
    '--obj-unit': {
      default: '16px',
      [MID]: 'min(23px, calc((100cqi - var(--lb-gutter)) / 2 / 11.5))',
      [WIDE]: 'min(28px, calc((100cqi - 3 * 56px) / 40))',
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
  // 28px between an object and its line, so the line never reads as one more row of the object.
  row: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    alignContent: 'start',
    alignItems: 'start',
    rowGap: { default: '20px', [MID]: '28px' },
    minWidth: 0,
    paddingBlock: { default: '32px 4px', [MID]: '36px 8px', [WIDE]: '48px 0' },
  },
  object: {
    position: 'relative',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    // Every length in an object is a share of its unit. Side by side, its box is 7.6 units tall, the
    // tallest object's height, so the objects share a baseline; one to a row, it is the object's own.
    fontSize: 'var(--obj-unit)',
    height: { default: 'auto', [MID]: '7.6em' },
    fontFamily: 'var(--lb-serif)',
    fontSynthesis: 'none',
  },
  // One line a fact, a step under the list head (34px): ink, the text cut at 600.
  line: {
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontOpticalSizing: 'auto',
    fontStyle: 'normal',
    fontSynthesis: 'none',
    fontSize: 'clamp(19px, 1.6vw, 23px)',
    fontWeight: 600,
    letterSpacing: '-0.01em',
    lineHeight: 1.25,
    color: 'var(--lb-ink)',
    maxWidth: { default: '16em', [WIDE]: '12em' },
    textWrap: 'balance',
  },
  sentence: { display: 'block' },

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
    fontSize: '1em',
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
  // Short of its column by more than a gutter, so it never crowds the label beside it.
  goals: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.42em',
    width: '10.2em',
  },
  goalKcal: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '0.35em',
    marginBottom: '0.2em',
  },
  // As large as the typed name (1em), the largest type in any object, and at the head's weight, so
  // the list head stays the largest words here at every width.
  goalFigure: {
    fontSize: '1em',
    fontWeight: 700,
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
  // The quiet half of a row (the grams lead), so the three never read as more lines of copy.
  goalName: {
    fontSize: '0.86em',
    fontWeight: 400,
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
    transform: 'rotate(2deg)',
  },
  fileGhost: {
    position: 'absolute',
    inset: 0,
    borderRadius: '0.5em',
    borderWidth: '1.5px',
    borderStyle: 'dashed',
    borderColor: 'color-mix(in srgb, var(--lb-ink) 22%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--lb-ink) 4%, transparent)',
  },
  // Set a little smaller than its unit, so its name stays under the line beneath it.
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '0.8em',
    paddingBlock: '0.85em',
    paddingInline: '0.85em 1.2em',
    borderRadius: '0.6em',
    fontSize: '0.82em',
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
    paddingInlineStart: '0.8em',
    borderColor: 'rgba(23, 19, 15, 0.3)',
    borderStyle: 'dashed',
    borderWidth: 0,
    borderInlineStartWidth: 'var(--lb-rule-thin)',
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
