import { useEffect, useRef, type RefObject } from 'react'
import { animate } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PRIVACY, SECTION_IDS } from '../../foundation/content'
import { beats, pressOn, useInViewOnce, useLbMotion } from '../../foundation/motion'
import { frame, ground } from '../../foundation/tokens.stylex'
import { Eyebrow, GiantFigure } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/*
 * Private by design (direction, storyboard 5): the quietest thing on the page, on purpose. An
 * ink field, which in the app is a head "that says nothing about time", one giant figure and
 * four rows of type over rules. No stickers: the absence is the point. The left column staying
 * put from 900px is layout.
 *
 * One move, once: when the 0 is mostly in view it is pressed on like a stamp (the page's press-on,
 * on the figure, in the box it already has), and then each row's rule is drawn across, a beat
 * apart; a rule still below the fold is drawn when it comes up. Nothing answers the pointer, and
 * under reduced motion everything is simply there.
 */

/** 136px on a phone, 320px at 1440. */
const FIGURE_SIZE = 'clamp(136px, 22.23vw, 320px)'
/** After the stamp starts, the first rule starts; then one more every `RULE_GAP`. Seconds. */
const RULE_AFTER = 0.32
const RULE_GAP = 0.09

export function Privacy() {
  const id = SECTION_IDS.privacy
  const { reduced } = useLbMotion()
  const stamp = useRef<HTMLSpanElement>(null)
  const seen = useInViewOnce(stamp, 0.6)
  // When the 0 was pressed on (performance.now(), ms): the rules count their turns from it.
  const clock = useRef<number | null>(null)
  const stamped = seen && !reduced

  useEffect(() => {
    if (!stamped) return
    clock.current ??= performance.now()
    void pressOn(stamp.current, null, { reduced: false })
  }, [stamped])

  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(ground.ink, styles.field)} data-field="ink">
      <div {...sx(frame.container)}>
        <div {...sx(frame.grid, styles.grid)}>
          <div {...sx(styles.lead)}>
            <Eyebrow on="ink">{PRIVACY.eyebrow}</Eyebrow>
            <h2 id={`${id}-title`} {...sx(styles.head)}>
              <span ref={stamp} {...sx(styles.figure, !reduced && styles.unprinted)}>
                <GiantFigure value={PRIVACY.figure} minCh={1} size={FIGURE_SIZE} />
              </span>
              <span {...sx(text.display, tone.cream, styles.line)}>{PRIVACY.line}</span>
            </h2>
          </div>

          <ul {...sx(styles.rows)} role="list">
            {PRIVACY.rows.map((row, index) => (
              <Row key={row.title} row={row} index={index} stamped={stamped} clock={clock} reduced={reduced} />
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

/** A row over its rule. The rule is drawn from the leading edge once the 0 is down and the row is in view. */
function Row({
  row,
  index,
  stamped,
  clock,
  reduced,
}: {
  row: { title: string; detail: string }
  index: number
  stamped: boolean
  clock: RefObject<number | null>
  reduced: boolean
}) {
  const item = useRef<HTMLLIElement>(null)
  const rule = useRef<HTMLDivElement>(null)
  // The whole row in view, so its rule is too (the rule itself has no area until it is drawn).
  const seen = useInViewOnce(item, 1)
  const drawn = useRef(false)

  useEffect(() => {
    const el = rule.current
    if (!stamped || !seen || drawn.current || !el) return
    drawn.current = true
    // In turn after the stamp; a rule that comes into view later is drawn as it arrives.
    const now = performance.now()
    const start = (clock.current ??= now)
    const delay = Math.max(0, (start - now) / 1000 + RULE_AFTER + index * RULE_GAP)
    animate(el, { scaleX: [0, 1] }, { ...beats.trace, delay })
  }, [stamped, seen, clock, index])

  return (
    <li ref={item} {...sx(styles.row)}>
      <h3 {...sx(text.title, tone.cream, styles.rowTitle)}>{row.title}</h3>
      <p {...sx(text.body, tone.creamSoft, styles.rowDetail)}>{row.detail}</p>
      <div ref={rule} {...sx(frame.rule, frame.ruleOnField, styles.rowRule, !reduced && styles.undrawn)} role="presentation" />
    </li>
  )
}

const LARGE = '@media (min-width: 900px)'
/** Sticky only where the whole lead fits under the bar. */
const LARGE_AND_TALL = '@media (min-width: 900px) and (min-height: 720px)'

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
    paddingBlock: 'clamp(80px, 9vw, 136px)',
  },
  grid: {
    rowGap: '56px',
    alignItems: 'start',
  },
  lead: {
    gridColumn: { default: '1 / -1', [LARGE]: '1 / span 5' },
    position: { default: 'static', [LARGE_AND_TALL]: 'sticky' },
    top: '120px',
  },
  head: {
    margin: 0,
    marginTop: { default: '28px', [LARGE]: '40px' },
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
  },
  rows: {
    gridColumn: { default: '1 / -1', [LARGE]: '7 / -1' },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  row: {
    display: 'flex',
    flexDirection: 'column',
    paddingTop: { default: '28px', ':first-child': 0, [LARGE]: { default: '40px', ':first-child': 0 } },
  },
  rowTitle: {
    maxWidth: '18em',
    textWrap: 'balance',
  },
  rowDetail: {
    marginTop: '12px',
    maxWidth: '32em',
    textWrap: 'pretty',
  },
  rowRule: {
    marginTop: { default: '28px', [LARGE]: '40px' },
    transformOrigin: '0 50%',
  },
  // Likewise a rule until it is drawn.
  undrawn: { transform: 'scaleX(0)' },
})
