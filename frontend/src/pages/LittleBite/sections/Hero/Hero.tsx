import { useRef, type CSSProperties } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag } from '../../foundation/Buttons'
import { APP_STORE_URL, HERO, SECTION_IDS } from '../../foundation/content'
import { Eyebrow } from '../../foundation/Type'
import { frame, ring } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'
import { useHeapTable, type HeapTable } from './heap'
import { HeroStickers } from './HeroStickers'

/*
 * The hero (direction 3.1): the name as wide as the field, what it is, that it is not out yet,
 * and a heap of stickers standing across the field's lower edge (`heap.ts`).
 *
 * The boot screen (`boot-littlebite` in index.html) paints this same field, eyebrow row and
 * wordmark, so these three must stay in step with it: the field's height, the 44px row under the
 * safe-area inset, the page margins and the wordmark's size.
 *
 * The whole hero, heap included, stands in the first screen with a little paper under it. The
 * sizes are worked out in CSS from the window alone (the custom properties on `root`), so the boot
 * screen can paint the same field:
 *
 *   under 900px  The heap's box takes the room left under the copy (`--copy-end`, the copy's
 *                foot as the web font sets it) down to the paper's sliver, as wide as its table
 *                allows. The field ends where the box's `edge` falls. On a short phone (a
 *                browser's bars showing) the body sentence is kept for screen readers only, so
 *                the heap keeps about 200px: the heap, the name, the subtitle and the button
 *                are what the first screen must hold.
 *   from 900px   The box hangs from the wordmark's baseline, lapping it a little, down to the
 *                sliver, at most 0.6 of the content wide. The field ends where the copy needs it
 *                to, and no lower than 84svh allows.
 *
 * Should the copy need more room than that (a fallback font, a short window), the field grows
 * with it and the heap is pushed down, never into the words. Nothing in here depends on an image
 * or a font having loaded: every box is reserved.
 */

/** The table's shape, for the sizes on `root`. */
function heapVars(table: HeapTable): CSSProperties {
  return { '--heap-a': table.aspect, '--heap-e': table.edge } as CSSProperties
}

export function Hero() {
  const id = SECTION_IDS.hero
  const root = useRef<HTMLElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const table = useHeapTable()
  return (
    <header ref={root} id={id} aria-labelledby={`${id}-title`} {...sx(styles.root)} style={heapVars(table)}>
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
          <HeroStickers table={table} bounds={root} host={host} />
        </div>
      </div>
      <div {...sx(styles.hang)} aria-hidden="true" />
      <div ref={host} {...sx(styles.vinyl)} aria-hidden="true" />
    </header>
  )
}

/** The display cut over its own metric-matched fallbacks (index.css), so a large setting keeps its width through the swap. */
const DISPLAY_STACK =
  '"Source Serif 4", "Source Serif 4 Display Fallback", "Source Serif 4 Display Fallback Android", "Source Serif 4 Display Fallback Linux", ui-serif, Georgia, serif'

const DESKTOP = '@media (min-width: 900px)'
/** A phone whose first screen cannot hold the body sentence and a full heap. Also in index.html (`boot-littlebite`). */
const SHORT_PHONE = '@media (max-width: 599px) and (max-height: 759px)'
/** The safe area over the hero's eyebrow row. */
const SAFE = 'env(safe-area-inset-top, 0px)'

const styles = stylex.create({
  root: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    // The content box's width, for the heap (whose paper half stands outside the wordmark's container).
    '--hero-box': 'calc(min(100vw, var(--lb-max) + 2 * var(--lb-margin)) - 2 * var(--lb-margin))',
    // Under 900px: where the copy ends, from the top of the page.
    '--copy-end': {
      default: `calc(${SAFE} + 200.5px + 59.04vw + 1.92 * clamp(34px, 10.26vw, 40px))`,
      // Less the body sentence: its three lines at 25.5px and its 8px margin.
      [SHORT_PHONE]: `calc(${SAFE} + 116px + 59.04vw + 1.92 * clamp(34px, 10.26vw, 40px))`,
      '@media (min-width: 600px)': `calc(${SAFE} + 260px + 0.237 * var(--hero-box))`,
    },
    // From 900px: the wordmark's size (as `wordmark` sets it) and where the heap's box hangs from.
    '--wm': { default: null, [DESKTOP]: 'min(calc(var(--hero-box) / 3.46), calc((clamp(640px, 84svh, 920px) - 366px) / 0.82))' },
    '--heap-top': { default: null, [DESKTOP]: 'calc(44px + 0.72 * var(--wm))' },
    '--heap-h': {
      default: 'max(110px, min(calc(min(var(--hero-box), 760px) / var(--heap-a)), calc(100svh - 32px - var(--copy-end))))',
      [DESKTOP]: `min(calc(100svh - 24px - ${SAFE} - var(--heap-top)), calc(var(--hero-box) * 0.6 / var(--heap-a)))`,
    },
    '--heap-w': 'calc(var(--heap-h) * var(--heap-a))',
    '--heap-above': {
      default: 'calc(var(--heap-h) * var(--heap-e))',
      [DESKTOP]: `calc(var(--field) - ${SAFE} - var(--heap-top))`,
    },
    '--heap-below': 'max(0px, calc(var(--heap-h) - var(--heap-above)))',
    // The field: exactly the boot screen's (index.html, `boot-littlebite`).
    '--field': {
      default: 'calc(100svh - 24px - var(--heap-below))',
      [DESKTOP]: `min(clamp(640px, 84svh, 920px), calc(${SAFE} + 44px + 0.82 * var(--wm) + 438px))`,
    },
  },
  // Printed flat and edge to edge; the boot screen's field, longer only when the copy needs it.
  field: {
    gridArea: '1 / 1',
    alignSelf: 'stretch',
    minHeight: 'var(--field)',
    backgroundColor: 'var(--lb-tomato)',
  },
  over: {
    gridArea: '1 / 1',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 'var(--field)',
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
    marginTop: { default: '12px', '@media (min-width: 900px)': 'auto' },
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
      '@media (min-width: 900px)': 'clamp(44px, min(5.2vw, 8.4svh), 76px)',
    },
    fontFamily: DISPLAY_STACK,
    // Always two lines, in the web font and in its fallbacks: wider than `Your meals, cut` (6.1em),
    // narrower than the whole line (11.3em). So nothing under it moves when the font arrives.
    maxWidth: '8.5em',
    textWrap: 'balance',
  },
  body: {
    marginTop: { default: '8px', [SHORT_PHONE]: 0, '@media (min-width: 900px)': '14px' },
    maxWidth: { default: '34em', '@media (min-width: 600px)': '30em' },
    textWrap: 'pretty',
    // On a short phone, read but not shown (as `layout.srOnly`).
    position: { default: null, [SHORT_PHONE]: 'absolute' },
    width: { default: null, [SHORT_PHONE]: '1px' },
    height: { default: null, [SHORT_PHONE]: '1px' },
    overflow: { default: null, [SHORT_PHONE]: 'hidden' },
    clipPath: { default: null, [SHORT_PHONE]: 'inset(50%)' },
    whiteSpace: { default: null, [SHORT_PHONE]: 'nowrap' },
  },
  // The status stands beside the button, on two lines where one does not fit.
  actions: {
    display: 'flex',
    alignItems: 'center',
    columnGap: '16px',
    marginTop: { default: '16px', '@media (min-width: 900px)': '24px' },
  },
  // As wide as the button is in its widest font, so the status beside it does not move when the font arrives.
  button: {
    display: 'flex',
    minWidth: '160px',
    flexShrink: 0,
  },
  // One line: around 900px the copy column is a few px short of the button and this side by side.
  status: {
    margin: 0,
    whiteSpace: 'nowrap',
  },
  statusLink: {
    minWidth: 0,
    textWrap: 'balance',
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '44px',
    textDecorationLine: 'underline',
    textUnderlineOffset: '3px',
    borderRadius: '6px',
  },
  // The paper the heap's lower half stands on.
  hang: {
    gridArea: '2 / 1',
    height: 'calc(var(--heap-below) + 24px)',
  },
  // The vinyl canvas covers the whole hero, so a sticker carried anywhere in it is drawn.
  vinyl: {
    position: 'absolute',
    inset: 0,
    zIndex: 3,
    pointerEvents: 'none',
    overflow: 'hidden',
  },
})
