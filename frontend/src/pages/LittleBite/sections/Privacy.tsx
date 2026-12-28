import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PRIVACY } from '../content'
import { ring, text } from '../tokens.stylex'
import { Chapter } from './Chapter'

const WIDE = '@media (min-width: 960px)'

/** Night. The creature is asleep, and nothing it was told goes anywhere. */
export function Privacy() {
  return (
    <Chapter id="privacy" title={PRIVACY.title} night>
      <p {...sx(text.body)}>{PRIVACY.body}</p>
      <dl {...sx(styles.rows)}>
        {PRIVACY.rows.map(({ name, value }) => (
          <div key={name} {...sx(styles.row)}>
            <dt {...sx(text.strong, styles.name)}>{name}</dt>
            <dd {...sx(styles.value)}>{value}</dd>
          </div>
        ))}
      </dl>
      <a href="/littlebite/privacy" {...sx(styles.link, ring.base)}>
        {PRIVACY.policy}
      </a>
    </Chapter>
  )
}

const styles = stylex.create({
  rows: { margin: 0, display: 'flex', flexDirection: 'column', gap: { default: '8px', [WIDE]: '14px' } },
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    columnGap: '12px',
    fontSize: { default: '0.875rem', [WIDE]: '1.0625rem' },
    lineHeight: 1.35,
  },
  name: { flex: { default: '0 0 7.5rem', [WIDE]: '0 0 11rem' } },
  value: { flex: '1 1 10rem', minWidth: 0, margin: 0, color: 'var(--lb-soft)' },
  link: {
    alignSelf: 'flex-start',
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    borderRadius: '8px',
    color: 'var(--lb-link)',
    fontWeight: 700,
    textDecorationLine: 'underline',
    textDecorationThickness: '2px',
    textUnderlineOffset: '4px',
  },
})
