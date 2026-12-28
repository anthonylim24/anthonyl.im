import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { GOAL, SAMPLE_WEEKS, TRENDS, WEEK } from '../content'
import { text } from '../tokens.stylex'
import type { Show } from '../useShow'
import { Chapter } from './Chapter'
import { Mark } from './Mark'

const CALM = '@media (prefers-reduced-motion: reduce)'
const WIDE = '@media (min-width: 960px)'

const MOST = 3000

/** Three sample weeks to try on. The creature takes on each one, and the finding says what is behind it. */
export function Trends({ show }: { show: Show }) {
  const { week, setWeek } = show
  return (
    <Chapter id="trends" title={TRENDS.title} screens={2}>
      <p {...sx(text.body)}>{TRENDS.body}</p>
      <fieldset {...sx(styles.choices)}>
        <legend {...sx(layout.srOnly)}>{TRENDS.choose}</legend>
        {SAMPLE_WEEKS.map((w) => (
          <label key={w.id} {...sx(styles.choice, w.id === week.id && styles.chosen)}>
            <input type="radio" name="sample-week" checked={w.id === week.id} onChange={() => setWeek(w)} {...sx(layout.srOnly)} />
            {w.name}
          </label>
        ))}
      </fieldset>
      <figure {...sx(styles.figure)}>
        <div role="img" aria-label={TRENDS.chart(week)} {...sx(styles.chart)}>
          <span {...sx(styles.goal)} style={{ bottom: `${(GOAL / MOST) * 100}%` }}>
            <span {...sx(styles.goalName)}>{TRENDS.goal}</span>
          </span>
          {week.kcal.map((kcal, day) => (
            <span key={WEEK.days[day]} {...sx(styles.column)}>
              <span {...sx(styles.bar, week.lit.includes(day) && styles.lit)} style={{ height: `${(kcal / MOST) * 100}%` }}>
                {kcal > GOAL * 1.1 && <span {...sx(styles.over)} style={{ height: `${((kcal - GOAL) / kcal) * 100}%` }} />}
              </span>
            </span>
          ))}
        </div>
        <div aria-hidden="true" {...sx(styles.days)}>
          {WEEK.days.map((day) => (
            <span key={day}>{day[0]}</span>
          ))}
        </div>
        <figcaption aria-live="polite" {...sx(styles.finding)}>
          {week.finding}
        </figcaption>
      </figure>
      <p {...sx(styles.says)}>
        <Mark size={30} />
        {week.line}
      </p>
      <p {...sx(text.fine)}>{TRENDS.promise}</p>
    </Chapter>
  )
}

const styles = stylex.create({
  says: { display: 'flex', alignItems: 'center', gap: '10px', margin: 0, fontWeight: 700, color: 'var(--lb-ink)' },
  choices: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: 0, padding: 0, borderWidth: 0, minWidth: 0 },
  choice: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    paddingInline: { default: '14px', [WIDE]: '18px' },
    borderRadius: '999px',
    backgroundColor: { default: 'var(--lb-deep)', ':hover': 'var(--lb-rule)' },
    color: 'var(--lb-ink)',
    fontWeight: 700,
    fontSize: { default: '0.875rem', [WIDE]: '1rem' },
    cursor: 'pointer',
    outlineStyle: { default: 'none', ':has(:focus-visible)': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-link)',
  },
  chosen: { backgroundColor: 'var(--lb-ink)', color: 'var(--lb-paper)' },
  figure: { margin: 0, display: 'flex', flexDirection: 'column', gap: '6px' },
  chart: { position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', height: { default: '96px', [WIDE]: '168px' } },
  column: { display: 'flex', alignItems: 'flex-end', justifyContent: 'center' },
  bar: {
    position: 'relative',
    overflow: 'hidden',
    width: '68%',
    borderRadius: '10px',
    backgroundColor: 'var(--lb-rule)',
    transitionProperty: 'height, background-color',
    transitionDuration: { default: '520ms', [CALM]: '0ms' },
    transitionTimingFunction: 'cubic-bezier(.3, 1.3, .5, 1)',
  },
  lit: { backgroundColor: { default: '#8FB1F2', '@media (prefers-color-scheme: dark)': '#5C82D6' } },
  over: { position: 'absolute', insetInline: 0, top: 0, backgroundColor: '#E58AA8' },
  goal: { position: 'absolute', insetInline: 0, borderTopWidth: '2px', borderTopStyle: 'dotted', borderTopColor: 'var(--lb-ink)', zIndex: 1 },
  goalName: { position: 'absolute', right: 0, bottom: '4px', fontSize: '0.8125rem', fontWeight: 700, color: 'var(--lb-ink)', lineHeight: 1.2 },
  days: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontSize: '0.8125rem', fontWeight: 700, color: 'var(--lb-soft)' },
  finding: {
    marginTop: { default: '6px', [WIDE]: '14px' },
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontSize: { default: '1.125rem', [WIDE]: '1.5rem' },
    letterSpacing: '-0.02em',
    lineHeight: 1.15,
    textWrap: 'balance',
  },
})
