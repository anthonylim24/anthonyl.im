import { useEffect, useRef } from 'react'
import { animate } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PRIVACY, SECTION_IDS } from '../../foundation/content'
import { beats, pressOn, useInViewOnce, useLbMotion } from '../../foundation/motion'
import { frame, ground } from '../../foundation/tokens.stylex'
import { GiantFigure } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/*
 * Private by design (direction, storyboard 5): the quietest thing on the page, on purpose. An
 * ink field, which in the app is a head "that says nothing about time", one giant figure, and a
 * ledger set like a nutrition label: each thing and where it stays, between rules, a heavy rule
 * at either end and a footnote under. No stickers: the absence is the point.
 *
 * One move, once: when the 0 is mostly in view it is pressed on like a stamp (the page's press-on,
 * on the figure, in the box it already has), and then the ledger's rules are drawn across, top to
 * bottom, a beat apart. A ledger still below the fold is drawn when it comes up. Nothing answers
 * the pointer, and under reduced motion everything is simply there.
 */

/** 136px on a phone, 320px at 1440. */
const FIGURE_SIZE = 'clamp(136px, 22.23vw, 320px)'
/** The line under the 0: the display size, held here so the ledger can be measured from it. */
const LINE_SIZE = 'clamp(40px, 5.6vw, 84px)'
/** After the stamp starts, the first rule starts; then one more every `RULE_GAP`. Seconds. */
const RULE_AFTER = 0.32
const RULE_GAP = 0.09

export function Privacy() {
  const id = SECTION_IDS.privacy
  const { reduced } = useLbMotion()
  const stamp = useRef<HTMLSpanElement>(null)
  const ledger = useRef<HTMLUListElement>(null)
  const rules = useRef<(HTMLDivElement | null)[]>([])
  const seen = useInViewOnce(stamp, 0.6)
  const ledgerSeen = useInViewOnce(ledger, 0.8)
  // When the 0 was pressed on (performance.now(), ms): the rules count their turns from it.
  const clock = useRef<number | null>(null)
  const drawn = useRef(false)
  const stamped = seen && !reduced

  useEffect(() => {
    if (!stamped) return
    clock.current ??= performance.now()
    void pressOn(stamp.current, null, { reduced: false })
  }, [stamped])

  useEffect(() => {
    if (!stamped || !ledgerSeen || drawn.current) return
    drawn.current = true
    // In turn after the stamp; a ledger that comes into view later starts as it arrives.
    const now = performance.now()
    const start = Math.max(0, ((clock.current ?? now) - now) / 1000 + RULE_AFTER)
    rules.current.forEach((rule, index) => {
      if (rule) animate(rule, { scaleX: [0, 1] }, { ...beats.trace, delay: start + index * RULE_GAP })
    })
  }, [stamped, ledgerSeen])

  const last = PRIVACY.rows.length - 1
  // A rule above each row and one under the last: heavy at either end, thin between.
  const rule = (index: number) => (
    <div
      ref={(el) => {
        rules.current[index] = el
      }}
      {...sx(
        frame.rule,
        index === 0 || index > last ? styles.ruleHeavy : [frame.ruleThin, frame.ruleOnField],
        styles.rule,
        index > last && styles.ruleUnder,
        !reduced && styles.undrawn,
      )}
      role="presentation"
    />
  )

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(ground.ink, styles.field)} data-field="ink">
      <div {...sx(frame.container)}>
        <div {...sx(frame.grid, styles.grid)}>
          <h2 id={`${id}-title`} {...sx(styles.head)}>
            <span ref={stamp} {...sx(styles.figure, !reduced && styles.unprinted)}>
              <GiantFigure value={PRIVACY.figure} minCh={1} size={FIGURE_SIZE} />
            </span>
            <span {...sx(text.display, tone.cream, styles.line)}>{PRIVACY.line}</span>
          </h2>

          <div {...sx(styles.side)}>
            <ul ref={ledger} {...sx(styles.ledger)} role="list">
              {PRIVACY.rows.map((row, index) => (
                <li key={row.name} {...sx(styles.row)}>
                  {rule(index)}
                  <span {...sx(styles.entry, styles.name)}>{row.name}</span>
                  <span {...sx(styles.entry, styles.value)}>{row.value}</span>
                  {index === last && rule(index + 1)}
                </li>
              ))}
            </ul>
            <p {...sx(text.fine, tone.creamSoft, styles.note)}>{PRIVACY.note}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

const LARGE = '@media (min-width: 900px)'

const styles = stylex.create({
  /*
   * The field prints in the app's own ink in both themes. At night that is `nightOnDark`, a step
   * lighter than the stock: a darker ink would sink into the night paper and stop reading as a
   * printed field. Its edges are the field's own, hard and straight. Cream on it is 12:1.
   */
  field: {
    position: 'relative',
    boxSizing: 'border-box',
    width: '100%',
    paddingBlock: 'clamp(64px, 9vw, 136px)',
  },
  grid: {
    rowGap: '40px',
    alignItems: 'start',
  },
  head: {
    gridColumn: { default: '1 / -1', [LARGE]: '1 / span 5' },
    margin: 0,
  },
  // As wide as the 0, so the stamp is pressed about the figure's own middle.
  figure: {
    display: 'block',
    width: 'max-content',
    // The 0's bowl is set a little in from its box; this brings its edge to the column's.
    marginLeft: '-0.5cqi',
  },
  // Before its stamp the 0's box is kept and nothing is printed in it. The stamp's own frames
  // (written on the element) print it; under reduced motion this is never set.
  unprinted: { opacity: 0 },
  line: {
    display: 'block',
    marginTop: { default: '20px', [LARGE]: '32px' },
    maxWidth: '9em',
    fontSize: LINE_SIZE,
  },
  /*
   * Side by side, the ledger runs from the top of the 0 to the baseline of `accounts, ads`, and the
   * footnote stands beside `or trackers.`. The 0's bowl stands 0.11em under its box, which is
   * 0.8em tall; the line's first baseline is 0.825em under its top, and the last rule's foot sits
   * on it (the 1px over the 32px gap). Where the rows need more room than that (under about
   * 1050px) they take it.
   */
  side: {
    gridColumn: { default: '1 / -1', [LARGE]: '7 / -1' },
    marginTop: { default: 0, [LARGE]: `calc(${FIGURE_SIZE} * 0.11 - 1px)` },
  },
  ledger: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: { default: 'auto', [LARGE]: `calc(${FIGURE_SIZE} * 0.69 + 33px + ${LINE_SIZE} * 0.825)` },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  /*
   * A name and its value on one baseline, the value set to the trailing edge. When the pair does
   * not fit one line the value drops under the name and keeps to that edge.
   */
  row: {
    position: 'relative',
    flexGrow: 1,
    display: 'flex',
    flexWrap: 'wrap',
    alignContent: 'center',
    alignItems: 'baseline',
    columnGap: '24px',
    paddingBlock: { default: '11px 12px', [LARGE]: 'clamp(12px, 1.1vw, 16px)' },
  },
  entry: {
    fontFamily: 'var(--lb-serif)',
    fontOpticalSizing: 'auto',
    fontSynthesis: 'none',
    fontSize: 'clamp(20px, 1.8vw, 26px)',
    letterSpacing: '-0.005em',
    lineHeight: 1.2,
    color: 'var(--lb-cream)',
  },
  name: { fontWeight: 600 },
  value: {
    marginLeft: 'auto',
    fontWeight: 700,
    textAlign: 'end',
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  rule: {
    position: 'absolute',
    top: 0,
    left: 0,
    transformOrigin: '0 50%',
  },
  // Either end of the ledger: the full cream, the heavier weight.
  ruleHeavy: { backgroundColor: 'var(--lb-cream)' },
  ruleUnder: { top: 'auto', bottom: 0 },
  // A rule until it is drawn. The drawing's own frames, written on the element, take over.
  undrawn: { transform: 'scaleX(0)' },
  note: {
    marginTop: { default: '16px', [LARGE]: '20px' },
    maxWidth: '46ch',
    textWrap: 'pretty',
  },
})
