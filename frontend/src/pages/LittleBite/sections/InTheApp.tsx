import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { lbAsset } from '../assets'
import { APP, SECTION_IDS } from '../content'
import { SCREENS } from '../screens'
import { panel, ring, text, tokens } from '../tokens.stylex'

const WIDE = '@media (min-width: 960px)'
/* A phone on its side: too short for words under the creature, so they stand beside it. The same shape as `SIDEWAYS` in chapters.ts. */
const SIDE = '@media (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'

const SHOWN = SCREENS.some((s) => s.image)

/** The app's places. Each shows its real screenshot once there is one, and says plainly when there is not. */
export function InTheApp() {
  const id = SECTION_IDS.app
  return (
    <section id={id} data-chapter="app" aria-labelledby={`${id}-title`} {...sx(tokens.night, styles.section)}>
      <div {...sx(styles.held)}>
        <div data-panel {...sx(panel.base, styles.panel)}>
          <h2 id={`${id}-title`} {...sx(text.display, text.title)}>
            {APP.title}
          </h2>
          {!SHOWN && <p {...sx(text.body, styles.body)}>{APP.body}</p>}
          <ul aria-label={APP.places} tabIndex={0} {...sx(styles.screens, ring.base)}>
            {SCREENS.map(({ id: key, name, about, image }) => (
              <li key={key} {...sx(styles.screen)}>
                {image ? (
                  <picture>
                    {image.darkFile && <source media="(prefers-color-scheme: dark)" srcSet={lbAsset(`screens/${image.darkFile}`)} />}
                    <img src={lbAsset(`screens/${image.file}`)} width={image.width} height={image.height} alt={image.alt} loading="lazy" {...sx(styles.image)} />
                  </picture>
                ) : (
                  <div {...sx(styles.slot)}>{APP.waiting}</div>
                )}
                <h3 {...sx(styles.name)}>{name}</h3>
                <p {...sx(text.fine)}>{about}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

const styles = stylex.create({
  section: { position: 'relative', pointerEvents: 'none', minHeight: '165svh' },
  held: { position: 'sticky', top: 0, boxSizing: 'border-box', minHeight: '100svh', paddingInline: { default: '12px', [WIDE]: 'var(--lb-side)', [SIDE]: 'var(--lb-side)' }, paddingBlock: { default: '12px', [WIDE]: '32px', [SIDE]: '12px max(12px, env(safe-area-inset-bottom))' } },
  panel: {
    maxWidth: { default: '1180px', [SIDE]: '54vw' },
    marginInline: { default: 'auto', [SIDE]: 0 },
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '12px', [WIDE]: '20px' },
    padding: { default: '24px 22px', [WIDE]: '40px' },
  },
  body: { maxWidth: '52ch' },
  screens: {
    display: 'grid',
    gridAutoFlow: { default: 'column', [WIDE]: 'row' },
    gridAutoColumns: { default: '46%', [WIDE]: 'auto' },
    gridTemplateColumns: { default: null, [WIDE]: 'repeat(4, minmax(0, 1fr))' },
    gap: { default: '14px', [WIDE]: '24px' },
    margin: 0,
    marginInline: { default: '-22px', [WIDE]: 0 },
    marginTop: '8px',
    padding: 0,
    paddingInline: { default: '22px', [WIDE]: 0 },
    listStyle: 'none',
    overflowX: { default: 'auto', [WIDE]: 'visible' },
    scrollSnapType: { default: 'x proximity', [WIDE]: 'none' },
    scrollPaddingInline: '22px',
    scrollbarWidth: 'none',
  },
  screen: { scrollSnapAlign: 'start', minWidth: 0 },
  slot: {
    display: 'grid',
    placeItems: 'center',
    boxSizing: 'border-box',
    padding: { default: '6px', [WIDE]: '16px' },
    aspectRatio: { default: '1.3', [WIDE]: '1.7' },
    borderRadius: '26px',
    backgroundColor: 'var(--lb-deep)',
    color: 'var(--lb-soft)',
    fontWeight: 700,
    fontSize: '0.9375rem',
    lineHeight: 1.3,
    textAlign: 'center',
  },
  image: { display: 'block', width: '100%', height: 'auto', borderRadius: '26px' },
  name: { margin: 0, marginTop: '12px', marginBottom: '2px', fontFamily: 'var(--lb-display)', fontWeight: 800, fontSize: '1.375rem', letterSpacing: '-0.02em' },
})
