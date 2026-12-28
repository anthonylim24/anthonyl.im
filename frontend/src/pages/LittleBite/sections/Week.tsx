import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { WEEK, WEEK_FOODS } from '../content'
import { FOODS } from '../foods'
import { text } from '../tokens.stylex'
import type { Show } from '../useShow'
import { Chapter } from './Chapter'

const CALM = '@media (prefers-reduced-motion: reduce)'
const WIDE = '@media (min-width: 960px)'

/** Seven days of meals. Scrolling eats them in order, and the coat fills in to match. */
export function Week({ show }: { show: Show }) {
  const { eaten, scene } = show
  const count = scene === 'still' ? WEEK_FOODS.length * 3 : eaten
  const today = Math.min(6, Math.floor(Math.max(0, count - 1) / 3))
  return (
    <Chapter id="week" title={WEEK.title} side="right" screens={4}>
      <p {...sx(text.body)}>{WEEK.body}</p>
      <p {...sx(layout.srOnly)}>{WEEK.spoken}</p>
      <ol {...sx(styles.week)}>
        {WEEK_FOODS.map((foods, day) => (
          <li key={WEEK.days[day]} {...sx(styles.day, day === today && styles.today)}>
            <span {...sx(styles.name)}>
              <span aria-hidden="true">{WEEK.days[day].slice(0, 3)}</span>
              <span {...sx(layout.srOnly)}>{WEEK.days[day]}</span>
            </span>
            {foods.map((id, i) => {
              const at = day * 3 + i
              return (
                <span key={id} data-week={at} {...sx(styles.slot)}>
                  <img
                    src={FOODS[id].picture}
                    width={FOODS[id].width}
                    height={FOODS[id].height}
                    alt={FOODS[id].name}
                    loading="lazy"
                    {...sx(styles.food, at >= count && styles.later)}
                  />
                </span>
              )
            })}
          </li>
        ))}
      </ol>
    </Chapter>
  )
}

const styles = stylex.create({
  week: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: { default: '2px', [WIDE]: '6px' }, margin: 0, marginInline: '-8px', padding: 0, listStyle: 'none' },
  day: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: { default: '4px', [WIDE]: '8px' },
    paddingBlock: { default: '8px', [WIDE]: '12px' },
    borderRadius: '18px',
    transitionProperty: 'background-color',
    transitionDuration: '260ms',
  },
  today: { backgroundColor: 'var(--lb-deep)' },
  name: { fontWeight: 700, fontSize: { default: '0.8125rem', [WIDE]: '0.9375rem' }, color: 'var(--lb-ink)' },
  slot: { display: 'grid', placeItems: 'center', width: '88%', aspectRatio: '1' },
  food: {
    maxWidth: '100%',
    maxHeight: '100%',
    width: 'auto',
    height: 'auto',
    transitionProperty: 'opacity, transform',
    transitionDuration: { default: '360ms', [CALM]: '0ms' },
    transitionTimingFunction: 'cubic-bezier(.3, 1.6, .5, 1)',
  },
  later: { opacity: 0.14, transform: 'scale(.72)', filter: 'grayscale(1)' },
})
