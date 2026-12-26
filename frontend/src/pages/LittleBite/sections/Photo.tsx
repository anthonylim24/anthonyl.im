import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { lbAsset } from '../assets'
import { PHOTO, PHOTO_FOODS } from '../content'
import { button, ring, text } from '../tokens.stylex'
import type { Show } from '../useShow'
import { Chapter } from './Chapter'

const CALM = '@media (prefers-reduced-motion: reduce)'
const WIDE = '@media (min-width: 960px)'

const TOTAL = PHOTO_FOODS.reduce((n, f) => n + f.kcal, 0)

/** The scan, played by the scene. The panel keeps the score: which step it is on, what was found, and what is eaten. */
export function Photo({ show }: { show: Show }) {
  const { photo, asked, tasted, scene, feedPhoto, replayPhoto } = show
  const taken = asked || photo === 'feed'
  const step = photo === null || photo === 'look' ? 0 : photo === 'lift' || photo === 'serve' || photo === 'ready' ? 1 : 2
  const found = photo !== null && photo !== 'look'
  return (
    <Chapter id="photo" title={PHOTO.title} screens={2}>
      {scene === 'still' && <img src={lbAsset('scan/photo.webp')} width={1000} height={750} alt={PHOTO.alt} loading="lazy" {...sx(styles.photo)} />}
      <ol {...sx(styles.steps)}>
        {PHOTO.steps.map((words, i) => (
          <li key={words} {...sx(styles.step, i === step && styles.now)} aria-current={i === step ? 'step' : undefined}>
            <span aria-hidden="true" {...sx(styles.count, i <= step && styles.reached)}>
              {i + 1}
            </span>
            {words}
          </li>
        ))}
      </ol>
      <ul aria-label={PHOTO.found} tabIndex={found ? 0 : undefined} {...sx(styles.foods, !found && styles.still, ring.base)}>
        {PHOTO_FOODS.map(({ id, name, kcal }, i) => (
          <li key={id} {...sx(styles.food, !found && styles.unseen, tasted.includes(id) && styles.eaten)} style={{ transitionDelay: found ? `${i * 70}ms` : '0ms' }}>
            <img src={lbAsset(`scan/${id}-1.webp`)} width={48} height={48} alt="" loading="lazy" {...sx(styles.picture)} />
            <span>
              {name} <span {...sx(styles.kcal)}>~{kcal}</span>
            </span>
          </li>
        ))}
      </ul>
      <div {...sx(styles.foot)}>
        {photo === 'done' ? (
          <button type="button" onClick={replayPhoto} {...sx(button.base, button.soft, ring.base)}>
            {PHOTO.again}
          </button>
        ) : (
          <button type="button" onClick={feedPhoto} aria-disabled={taken || undefined} {...sx(button.base, button.main, ring.base, taken && styles.taken)}>
            {photo === 'feed' ? PHOTO.eating : asked ? PHOTO.soon : PHOTO.feed}
            <span {...sx(styles.total)}>{PHOTO.total(TOTAL)}</span>
          </button>
        )}
        <p {...sx(text.fine, styles.note)}>{PHOTO.note}</p>
      </div>
    </Chapter>
  )
}

const styles = stylex.create({
  photo: { width: '100%', height: 'auto', borderRadius: '20px' },
  steps: { display: 'flex', flexDirection: 'column', gap: { default: '6px', [WIDE]: '10px' }, margin: 0, padding: 0, listStyle: 'none', fontWeight: 700 },
  step: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    color: 'var(--lb-soft)',
    fontSize: { default: '1rem', [WIDE]: '1.125rem' },
    lineHeight: 1.3,
    transitionProperty: 'color',
    transitionDuration: '240ms',
  },
  now: { color: 'var(--lb-ink)' },
  count: {
    flex: 'none',
    display: 'grid',
    placeItems: 'center',
    width: '28px',
    height: '28px',
    borderRadius: '999px',
    backgroundColor: 'var(--lb-deep)',
    color: 'var(--lb-ink)',
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontSize: '0.9375rem',
  },
  reached: { backgroundColor: 'var(--lb-ink)', color: 'var(--lb-paper)' },
  foods: {
    borderRadius: '20px',
    display: 'flex',
    flexWrap: { default: 'nowrap', [WIDE]: 'wrap' },
    gap: '6px 8px',
    margin: 0,
    marginInline: { default: '-22px', [WIDE]: 0 },
    padding: 0,
    paddingInline: { default: '22px', [WIDE]: 0 },
    listStyle: 'none',
    overflowX: { default: 'auto', [WIDE]: 'visible' },
    scrollbarWidth: 'none',
  },
  still: { overflowX: { default: 'hidden', [WIDE]: 'visible' } },
  food: {
    flex: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    paddingBlock: '4px',
    paddingInline: '6px 14px',
    borderRadius: '999px',
    backgroundColor: 'var(--lb-deep)',
    fontWeight: 700,
    fontSize: '0.9375rem',
    transitionProperty: 'opacity, transform',
    transitionDuration: { default: '320ms', [CALM]: '0ms' },
    transitionTimingFunction: 'cubic-bezier(.3, 1.5, .5, 1)',
  },
  unseen: { opacity: 0, transform: 'scale(.8)' },
  eaten: { backgroundColor: 'transparent' },
  picture: { width: '34px', height: '34px', objectFit: 'contain' },
  kcal: { fontWeight: 500, color: 'var(--lb-soft)' },
  foot: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '10px' },
  taken: { opacity: 0.6, cursor: 'default' },
  total: { fontFamily: 'var(--lb-body)', fontWeight: 700, fontSize: '0.9375rem', letterSpacing: 0 },
  note: { textAlign: 'center' },
})
