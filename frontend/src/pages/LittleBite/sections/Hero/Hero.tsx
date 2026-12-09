import { useRef } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag } from '../../foundation/Buttons'
import { APP_STORE_URL, HERO, SECTION_IDS } from '../../foundation/content'
import { Eyebrow } from '../../foundation/Type'
import { frame, ring } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'
import { HeroStickers } from './HeroStickers'

/*
 * The hero (direction 3.1): the name as wide as the field, what it is, that it is not out yet,
 * and two stickers standing across the field's lower edge.
 *
 * The boot screen (`boot-littlebite` in index.html) paints this same field, eyebrow row and
 * wordmark, so these three must stay in step with it: the field's height, the 44px row under the
 * safe-area inset, the page margins and the wordmark's size.
 *
 * The field is a fixed height. The copy is laid over it and may, on a short phone, need more room
 * than the field has left above the stickers: then the stickers are pushed down across the edge
 * rather than up into the words, and the header grows by that much. Nothing in here depends on an
 * image or a font having loaded: every box is reserved.
 */

export function Hero() {
  const id = SECTION_IDS.hero
  const root = useRef<HTMLElement>(null)
  return (
    <header ref={root} id={id} aria-labelledby={`${id}-title`} {...sx(styles.root)}>
      <div {...sx(styles.field)} data-field="tomato" />
      <div {...sx(styles.over)}>
        <div {...sx(frame.container, styles.inner)}>
          <div {...sx(styles.eyebrowRow)}>
            <Eyebrow on="tomato">{HERO.eyebrow}</Eyebrow>
          </div>
          <h1 id={`${id}-title`} aria-label={HERO.wordmarkLabel} {...sx(styles.wordmark)}>
            <span {...sx(styles.word, styles.first)}>little</span>
            <span {...sx(styles.word)}>bite</span>
          </h1>
          <div {...sx(styles.copy)}>
            <p {...sx(text.display, tone.cream, styles.subtitle)}>{HERO.subtitle}</p>
            <p {...sx(text.body, tone.onTomato, styles.body)}>{HERO.body}</p>
            <div {...sx(styles.actions)}>
              <span {...sx(styles.button)}>
                <FieldTag href={HERO.buttonHref} on="tomato">
                  {HERO.button}
                </FieldTag>
              </span>
              {APP_STORE_URL === null ? (
                <p {...sx(text.label, tone.onTomato, styles.status)}>{HERO.status}</p>
              ) : (
                <a href={APP_STORE_URL} target="_blank" rel="noreferrer" {...sx(text.label, tone.onTomato, styles.statusLink, ring.tomato)}>
                  {HERO.statusLive}
                </a>
              )}
            </div>
          </div>
          <HeroStickers bounds={root} />
        </div>
      </div>
      <div {...sx(styles.hang)} aria-hidden="true" />
    </header>
  )
}

/** The display cut over its own metric-matched fallbacks (index.css), so a large setting keeps its width through the swap. */
const DISPLAY_STACK =
  '"Source Serif 4", "Source Serif 4 Display Fallback", "Source Serif 4 Display Fallback Android", "Source Serif 4 Display Fallback Linux", ui-serif, Georgia, serif'

const FIELD_HEIGHT = { default: 'max(78svh, 600px)', '@media (min-width: 900px)': 'clamp(640px, 84svh, 920px)' } as const

const styles = stylex.create({
  root: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    // The content box's width, for the stickers (which stand outside the wordmark's container).
    '--hero-box': 'calc(min(100vw, var(--lb-max) + 2 * var(--lb-margin)) - 2 * var(--lb-margin))',
    '--hero-cw': {
      default: 'calc(var(--hero-box) * 0.65)',
      '@media (min-width: 600px)': 'min(calc(var(--hero-box) * 0.46), 380px)',
      '@media (min-width: 900px)': 'min(calc(var(--hero-box) * 0.396), 520px)',
    },
    '--hero-lw': {
      default: 'calc(var(--hero-cw) * 0.677)',
      '@media (min-width: 600px)': 'calc(var(--hero-cw) * 0.6923)',
    },
  },
  // Printed flat and edge to edge; exactly the boot screen's field.
  field: {
    gridArea: '1 / 1',
    alignSelf: 'start',
    height: FIELD_HEIGHT,
    backgroundColor: 'var(--lb-tomato)',
  },
  over: {
    gridArea: '1 / 1',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    minHeight: FIELD_HEIGHT,
    paddingTop: 'env(safe-area-inset-top, 0px)',
    color: 'var(--lb-cream)',
  },
  inner: {
    position: 'relative',
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
    // The wordmark is sized from this box, so it is as wide as the content whatever the scrollbar takes.
    containerType: 'inline-size',
  },
  eyebrowRow: {
    display: 'flex',
    alignItems: 'center',
    height: '44px',
    flexShrink: 0,
  },
  /*
   * Under 600px: two lines at 36vw. From 600px: one line as wide as the content box. Set in the
   * display cut at 700, the wordmark is 3.443em wide, and its metric-matched fallbacks are
   * narrower, so 100cqw / 3.46 fills the box in the web font and overflows in neither.
   * The box is a fixed height (size × line-height × lines): a font swap changes glyphs only.
   */
  wordmark: {
    margin: 0,
    flexShrink: 0,
    fontFamily: DISPLAY_STACK,
    fontStyle: 'normal',
    fontSynthesis: 'none',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 700,
    fontSize: {
      default: '36vw',
      '@media (min-width: 600px)': 'calc(100cqw / 3.46)',
      // From 900px the copy is anchored to the field's foot: in a short, wide window the name gives it room.
      '@media (min-width: 900px)': 'min(calc(100cqw / 3.46), calc((clamp(640px, 84svh, 920px) - 366px) / 0.82))',
    },
    letterSpacing: '-0.035em',
    lineHeight: 0.82,
    height: { default: '1.64em', '@media (min-width: 600px)': '0.82em' },
    textTransform: 'lowercase',
    whiteSpace: 'nowrap',
    overflow: 'visible',
    color: 'var(--lb-cream)',
  },
  word: {
    display: { default: 'block', '@media (min-width: 600px)': 'inline-block' },
  },
  // On one line the second word starts where the web font puts it (`little` and its space are 1.939em),
  // whichever font is drawn: the swap moves neither word.
  first: {
    width: { default: 'auto', '@media (min-width: 600px)': '1.939em' },
  },
  copy: {
    position: 'relative',
    zIndex: 1,
    flexShrink: 0,
    marginTop: { default: '16px', '@media (min-width: 900px)': 'auto' },
    paddingBottom: { default: 0, '@media (min-width: 900px)': 'clamp(20px, calc(12svh - 58px), 72px)' },
    // Columns 1 to 5 of 12 from 900px.
    width: {
      default: '100%',
      '@media (min-width: 900px)': 'calc((100% - 11 * var(--lb-gutter)) * 5 / 12 + 4 * var(--lb-gutter))',
    },
  },
  subtitle: {
    fontSize: {
      default: 'clamp(34px, 10.26vw, 40px)',
      '@media (min-width: 600px)': '44px',
      '@media (min-width: 900px)': 'clamp(44px, 4.45vw, 64px)',
    },
    fontFamily: DISPLAY_STACK,
    // Always two lines, in the web font and in its fallbacks: wider than `Your meals, cut` (6.1em),
    // narrower than the whole line (11.3em). So nothing under it moves when the font arrives.
    maxWidth: '8.5em',
    textWrap: 'balance',
  },
  body: {
    marginTop: '12px',
    maxWidth: { default: '34em', '@media (min-width: 600px)': '30em' },
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: '16px',
    rowGap: '8px',
    marginTop: '20px',
  },
  // As wide as the button is in its widest font, so the status beside it does not move when the font arrives.
  button: {
    display: 'flex',
    minWidth: '160px',
    flexShrink: 0,
  },
  status: {
    margin: 0,
  },
  statusLink: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    textDecorationLine: 'underline',
    textUnderlineOffset: '3px',
    borderRadius: '6px',
  },
  // The paper the stickers' lower halves stand on.
  hang: {
    gridArea: '2 / 1',
    height: 'calc(var(--hero-cw) * 0.4136 + 24px)',
  },
})
