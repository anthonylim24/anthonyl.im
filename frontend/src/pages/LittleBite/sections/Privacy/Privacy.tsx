import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PRIVACY, SECTION_IDS } from '../../foundation/content'
import { frame, ground } from '../../foundation/tokens.stylex'
import { Eyebrow, GiantFigure } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/*
 * Private by design (direction, storyboard 5): the quietest thing on the page, on purpose. An
 * ink field, which in the app is a head "that says nothing about time", one giant figure and
 * four rows of type over rules. No stickers: the absence is the point. Nothing here animates;
 * the left column staying put from 900px is layout.
 */

/** 136px on a phone, 320px at 1440. */
const FIGURE_SIZE = 'clamp(136px, 22.23vw, 320px)'

export function Privacy() {
  const id = SECTION_IDS.privacy
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(ground.ink, styles.field)} data-field="ink">
      <div {...sx(frame.container)}>
        <div {...sx(frame.grid, styles.grid)}>
          <div {...sx(styles.lead)}>
            <Eyebrow on="ink">{PRIVACY.eyebrow}</Eyebrow>
            <h2 id={`${id}-title`} {...sx(styles.head)}>
              <span {...sx(styles.figure)}>
                <GiantFigure value={PRIVACY.figure} minCh={1} size={FIGURE_SIZE} />
              </span>
              <span {...sx(text.display, tone.cream, styles.line)}>{PRIVACY.line}</span>
            </h2>
          </div>

          <ul {...sx(styles.rows)} role="list">
            {PRIVACY.rows.map((row) => (
              <li key={row.title} {...sx(styles.row)}>
                <h3 {...sx(text.title, tone.cream, styles.rowTitle)}>{row.title}</h3>
                <p {...sx(text.body, tone.creamSoft, styles.rowDetail)}>{row.detail}</p>
                <div {...sx(frame.rule, frame.ruleOnField, styles.rowRule)} role="presentation" />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

const LARGE = '@media (min-width: 900px)'
/** Sticky only where the whole lead fits under the bar. */
const LARGE_AND_TALL = '@media (min-width: 900px) and (min-height: 720px)'

const styles = stylex.create({
  field: {
    position: 'relative',
    boxSizing: 'border-box',
    width: '100%',
    paddingBlock: 'clamp(96px, 12vw, 180px)',
    // A still section: skipped while it is off screen, at the height it was measured to have.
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
  figure: {
    display: 'block',
    // The 0's bowl is set a little in from its box; this brings its edge to the column's.
    marginLeft: '-0.5cqi',
  },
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
  },
})
