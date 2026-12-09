import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FEATURES, SECTION_IDS } from '../../foundation/content'
import { frame } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'

/*
 * What it does (storyboard 3): the still section between Scan and Stick it on. Type over rules and
 * nothing else: no stickers, no reveal, no animation. The only colour is the three macro marks
 * beside "Daily goals.", the one place the macro inks appear outside a day page.
 */

/** The row the macro marks stand beside. */
const GOALS_ROW = 2

const MARKS = [
  { name: FEATURES.macros[0], ink: 'protein' },
  { name: FEATURES.macros[1], ink: 'carbs' },
  { name: FEATURES.macros[2], ink: 'fat' },
] as const

export function Features() {
  const id = SECTION_IDS.features
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.section)}>
      <div {...sx(frame.container)}>
        <div {...sx(frame.grid, styles.head)}>
          <h2 id={`${id}-title`} {...sx(text.display, tone.ink, styles.title)}>
            {FEATURES.title}
          </h2>
        </div>
        <ul {...sx(styles.rows)}>
          {FEATURES.rows.map((row, index) => (
            <li key={row.title} {...sx(styles.row)}>
              <div {...sx(styles.rowBody)}>
                <div {...sx(styles.rowText)}>
                  <h3 {...sx(text.title, tone.ink)}>{row.title}</h3>
                  <p {...sx(text.body, tone.muted)}>{row.detail}</p>
                </div>
                {index === GOALS_ROW && (
                  <ul {...sx(styles.marks)} aria-hidden="true">
                    {MARKS.map((mark) => (
                      <li key={mark.name} {...sx(styles.mark)}>
                        <span {...sx(styles.markRule, styles[mark.ink])} />
                        <span {...sx(text.label, tone.ink)}>{mark.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const styles = stylex.create({
  section: {
    boxSizing: 'border-box',
    // No `content-visibility: auto`: its size estimate is exact at one width only, and where it is
    // off, a browser without scroll anchoring (Safari) jumps when the section renders above the viewport.
    // Two vivid sections never share a viewport.
    minHeight: '60svh',
  },
  title: {
    gridColumn: { default: '1 / -1', '@media (min-width: 900px)': '1 / span 8' },
    paddingBottom: { default: '20px', '@media (min-width: 900px)': '28px' },
  },
  // Rules are borders, which the browser snaps to whole device pixels: every rule prints at one weight.
  // The head's rule is the first row's upper rule.
  head: {
    borderBottomWidth: 'var(--lb-rule)',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--lb-ink)',
  },
  rows: {
    display: 'grid',
    gridTemplateColumns: { default: 'minmax(0, 1fr)', '@media (min-width: 900px)': 'repeat(2, minmax(0, 1fr))' },
    columnGap: 'var(--lb-gutter)',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  // A cell is as tall as its row of the grid, and its rule stands at its foot, so rules line up across columns.
  row: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    borderBottomWidth: 'var(--lb-rule)',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--lb-ink)',
  },
  rowBody: {
    display: 'flex',
    flexGrow: 1,
    flexDirection: { default: 'column', '@media (min-width: 600px)': 'row' },
    alignItems: { default: 'stretch', '@media (min-width: 600px)': 'flex-start' },
    justifyContent: 'space-between',
    gap: { default: '16px', '@media (min-width: 600px)': '24px' },
    paddingTop: { default: '24px', '@media (min-width: 900px)': '32px' },
    paddingBottom: { default: '28px', '@media (min-width: 900px)': '44px' },
  },
  rowText: {
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '8px', '@media (min-width: 900px)': '12px' },
    minWidth: 0,
    maxWidth: '26em',
  },
  // Under the detail on a phone, in one line; a column at the row's trailing edge from 600px.
  marks: {
    display: 'flex',
    flexDirection: { default: 'row', '@media (min-width: 600px)': 'column' },
    flexWrap: 'wrap',
    flexShrink: 0,
    gap: { default: '8px 20px', '@media (min-width: 600px)': '10px' },
    listStyleType: 'none',
    margin: 0,
    padding: 0,
    // Level with the title's cap height.
    paddingTop: { default: 0, '@media (min-width: 600px)': '6px' },
  },
  mark: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    whiteSpace: 'nowrap',
  },
  markRule: {
    display: 'block',
    flexShrink: 0,
    width: '28px',
    height: '3px',
  },
  protein: { backgroundColor: 'var(--lb-protein)' },
  carbs: { backgroundColor: 'var(--lb-carbs)' },
  fat: { backgroundColor: 'var(--lb-fat)' },
})
