import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { lbAsset } from '../assets'
import { APP, SECTION_IDS } from '../content'
import { SCREENS } from '../screens'
import { panel, ring, text, tokens } from '../tokens.stylex'

const WIDE = '@media (min-width: 960px)'
/* A phone on its side: too short for words under the creature, so they stand beside it. The same shape as `SIDEWAYS` in chapters.ts. */
const SIDE = '@media (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'

/** The app's places. Each shows its real screenshot. */
export function InTheApp() {
  const id = SECTION_IDS.app
  return (
    <section id={id} data-chapter="app" aria-labelledby={`${id}-title`} {...sx(tokens.night, styles.section)}>
      <div {...sx(styles.held)}>
        <div data-panel {...sx(panel.base, styles.panel)}>
          <h2 id={`${id}-title`} {...sx(text.display, text.title)}>
            {APP.title}
          </h2>
          <ul aria-label={APP.places} tabIndex={0} {...sx(styles.screens, ring.base)}>
            {SCREENS.map(({ id: key, name, about, image }) => (
              <li key={key} {...sx(styles.screen)}>
                <picture>
                  <source media="(prefers-color-scheme: dark)" srcSet={lbAsset(`screens/${image.darkFile}`)} />
                  <img src={lbAsset(`screens/${image.file}`)} width={image.width} height={image.height} alt={image.alt} loading="lazy" {...sx(styles.image)} />
                </picture>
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
  held: { display: { default: 'block', [WIDE]: 'flex' }, alignItems: 'center', position: 'sticky', top: 0, boxSizing: 'border-box', minHeight: '100svh', paddingInline: { default: '12px', [WIDE]: 'var(--lb-side)', [SIDE]: 'var(--lb-side)' }, paddingBlock: { default: '12px', [WIDE]: '32px', [SIDE]: '12px max(12px, env(safe-area-inset-bottom))' } },
  panel: {
    boxSizing: 'border-box',
    minWidth: 0,
    maxWidth: { default: '1180px', [WIDE]: 'min(66vw, 1080px)', [SIDE]: '54vw' },
    marginInline: { default: 'auto', [WIDE]: 0, [SIDE]: 0 },
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '12px', [WIDE]: '20px' },
    padding: { default: '24px 22px', [WIDE]: '40px' },
  },
  screens: {
    display: 'grid',
    gridAutoFlow: 'column',
    /* All four side by side, until that would make them too small to read. Where Nib stands under them, they are short enough
       to leave it room, and beside it they fit the screen's height. */
    gridAutoColumns: { default: 'max(116px, min(46%, calc(46svh - 184px)))', [WIDE]: 'min(24svh, max(180px, calc((100% - 60px) / 4)))', [SIDE]: '36%' },
    justifyContent: 'space-between',
    gap: { default: '14px', [WIDE]: '20px' },
    margin: 0,
    marginInline: { default: '-22px', [WIDE]: '-40px' },
    marginTop: '8px',
    padding: 0,
    paddingInline: { default: '22px', [WIDE]: '40px' },
    listStyle: 'none',
    overflowX: 'auto',
    scrollSnapType: 'x proximity',
    scrollPaddingInline: { default: '22px', [WIDE]: '40px' },
    /* Reached with Tab, the panel comes all the way up, off the creature's face. */
    scrollMarginBottom: { default: '40svh', [WIDE]: 0, [SIDE]: 0 },
    scrollbarWidth: { default: 'none', [WIDE]: 'thin' },
    scrollbarColor: 'var(--lb-soft) transparent',
  },
  screen: { scrollSnapAlign: 'start', minWidth: 0 },
  image: { display: 'block', width: '100%', height: 'auto', borderRadius: '26px' },
  name: { margin: 0, marginTop: '12px', marginBottom: '2px', fontFamily: 'var(--lb-display)', fontWeight: 800, fontSize: '1.375rem', letterSpacing: '-0.02em' },
})
