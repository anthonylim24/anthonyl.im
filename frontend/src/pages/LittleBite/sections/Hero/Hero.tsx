import { useEffect, useRef, useState, type CSSProperties } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag } from '../../foundation/Buttons'
import { APP_STORE_URL, HERO, SECTION_IDS } from '../../foundation/content'
import { pressOn, useLbMotion, wait } from '../../foundation/motion'
import { Eyebrow } from '../../foundation/Type'
import { frame, ring } from '../../foundation/tokens.stylex'
import { text, tone } from '../../foundation/type.stylex'
import { useHeapTable, type HeapTable } from './heap'
import { bootCover, pageSeen } from './heroLogic'
import { HeroStickers } from './HeroStickers'

/*
 * The hero (direction 3.1): the name as wide as the field, what it is, that it is not out yet (a
 * stamp beside the button), and a heap of stickers standing across the field's lower edge (`heap.ts`).
 *
 * The boot screen (`boot-littlebite` in index.html) paints this same field, eyebrow row and
 * wordmark, so these three must stay in step with it: the field's height, the 56px row under the
 * safe-area inset (the top bar's, so the eyebrow stands where the bar's name will), the page
 * margins and the wordmark's size.
 *
 * The whole hero, heap included, fills the first screen with a little paper under it. The sizes
 * are worked out in CSS from the window alone (the custom properties on `root`), so the boot
 * screen can paint the same field:
 *
 *   under 900px  The heap's box takes the room left under the copy (`--copy-end`, the copy's
 *                foot as the web font sets it) down to the paper's sliver, as wide as its table
 *                allows. The field ends where the box's `edge` falls. A long phone gets a table
 *                about as tall as it is wide, so the room is heap, not empty tomato.
 *   from 900px   The box hangs from the wordmark's baseline, lapping it a little, down to the
 *                sliver, at most 0.6 of the content wide (0.56 under 1100px, so the pancake's
 *                lifted corner stays clear of the stamp). The field ends a short gap under the
 *                wordmark plus the copy, so the heap stands across its edge. Where the box is
 *                held to its width and leaves room under it (a window narrow or tall for its
 *                size), the eyebrow, the wordmark, the box and the copy come down together by that
 *                room (`--heap-drop`): the tomato over the eyebrow grows, the hero fills the first
 *                screen, and the paper under the heap is still a sliver. On a window much taller
 *                than that (`DROP_MOST`) the drop stops, so the group stands high in the screen and
 *                the next section shows under the heap.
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
            <div {...sx(styles.actions)}>
              <span {...sx(styles.button)}>
                <FieldTag href={HERO.buttonHref} on="tomato">
                  {HERO.button}
                </FieldTag>
              </span>
              {APP_STORE_URL === null ? (
                <StatusStamp />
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

/** Once per page load: coming back to the route finds the stamp already down. */
let stampedOnce = false
/** After the page is first seen: the heap's croissant and latte are down before the stamp. Seconds. */
const STAMP_AT = 0.9

/**
 * `Coming soon` as the page's stamp (as `Again` in Also in the app): its word in capitals inside
 * one rule, leaning, pressed on once. Its box is there from the first frame, unseen until the
 * press; under reduced motion it is simply there.
 */
function StatusStamp() {
  const { reduced } = useLbMotion()
  const face = useRef<HTMLSpanElement>(null)
  const [printed] = useState(() => stampedOnce)
  useEffect(() => {
    if (printed || reduced) return
    let live = true
    void pageSeen(bootCover())
      .then(() => wait(STAMP_AT))
      .then(() => {
        if (!live) return
        stampedOnce = true
        void pressOn(face.current, null, { reduced: false })
      })
    return () => {
      live = false
    }
  }, [printed, reduced])
  return (
    <p {...sx(styles.stamp)}>
      <span ref={face} {...sx(text.eyebrow, tone.onTomato, styles.stampFace, !(printed || reduced) && styles.unprinted)}>
        {HERO.status}
      </span>
    </p>
  )
}

/** The display cut over its own metric-matched fallbacks (index.css), so a large setting keeps its width through the swap. */
const DISPLAY_STACK =
  '"Source Serif 4", "Source Serif 4 Display Fallback", "Source Serif 4 Display Fallback Android", "Source Serif 4 Display Fallback Linux", ui-serif, Georgia, serif'

const DESKTOP = '@media (min-width: 900px)'
/** The safe area over the hero's eyebrow row. */
const SAFE = 'env(safe-area-inset-top, 0px)'
/** The subtitle's size: `text.display`'s (type.stylex.ts), so it is the page's display setting. */
const DISPLAY = 'clamp(40px, 5.6vw, 84px)'
/**
 * From 900px: the subtitle's size (the display size, held to a tenth of a short window so the copy
 * leaves the heap room), the copy's foot over the field's edge, and the gap between the wordmark
 * and the copy.
 */
const SUBTITLE_WIDE = `min(${DISPLAY}, 10svh)`
/** The most the heap's drop may be: on a window much taller than its width the group stays high, not at the foot. */
const DROP_MOST = 'max(200px, 16svh)'
const FOOT_WIDE = 'clamp(20px, calc(12svh - 58px), 72px)'
const GAP_WIDE = 'clamp(64px, calc(0.2 * var(--wm)), 88px)'

const styles = stylex.create({
  root: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    // The content box's width, for the heap (whose paper half stands outside the wordmark's container).
    '--hero-box': 'calc(min(100vw, var(--lb-max) + 2 * var(--lb-margin)) - 2 * var(--lb-margin))',
    // Under 900px: where the copy ends, from the top of the page. The eyebrow row, the wordmark, the
    // subtitle's two lines, the button and the margins between them (12px and 16px); under 360px
    // the stamp's own row under the button too (12px and 39px).
    '--copy-end': {
      default: `calc(${SAFE} + 128px + 59.04vw + 1.92 * ${DISPLAY})`,
      '@media (max-width: 359px)': `calc(${SAFE} + 179px + 59.04vw + 1.92 * ${DISPLAY})`,
      '@media (min-width: 600px)': `calc(${SAFE} + 128px + 1.92 * ${DISPLAY} + 0.237 * var(--hero-box))`,
    },
    // From 900px: the wordmark's size (as `wordmark` sets it), where the heap's box hangs from, the
    // room from there down to the sliver, and how far the box comes down when it is held to its width.
    '--wm': { default: null, [DESKTOP]: 'calc(var(--hero-box) / 3.46)' },
    '--heap-top': { default: null, [DESKTOP]: 'calc(56px + 0.72 * var(--wm))' },
    '--heap-room': { default: null, [DESKTOP]: `calc(100svh - 24px - ${SAFE} - var(--heap-top))` },
    '--heap-share': { default: null, [DESKTOP]: '0.56', '@media (min-width: 1100px)': '0.6' },
    '--heap-h': {
      default: 'max(110px, min(calc(min(var(--hero-box), 760px) / var(--heap-a)), calc(100svh - 32px - var(--copy-end))))',
      [DESKTOP]: 'min(var(--heap-room), calc(var(--hero-box) * var(--heap-share) / var(--heap-a)))',
    },
    '--heap-drop': { default: '0px', [DESKTOP]: `min(calc(var(--heap-room) - var(--heap-h)), ${DROP_MOST})` },
    '--heap-w': 'calc(var(--heap-h) * var(--heap-a))',
    '--heap-above': {
      default: 'calc(var(--heap-h) * var(--heap-e))',
      [DESKTOP]: `calc(var(--field) - ${SAFE} - var(--heap-top) - var(--heap-drop))`,
    },
    '--heap-below': 'max(0px, calc(var(--heap-h) - var(--heap-above)))',
    // The field: exactly the boot screen's (index.html, `boot-littlebite`). From 900px: the eyebrow
    // row, the wordmark, the gap, the subtitle's two lines, the button and its 24px margin, the
    // foot, and the heap's drop.
    '--field': {
      default: 'calc(100svh - 24px - var(--heap-below))',
      [DESKTOP]: `calc(${SAFE} + 56px + 0.82 * var(--wm) + ${GAP_WIDE} + 1.92 * ${SUBTITLE_WIDE} + 68px + ${FOOT_WIDE} + var(--heap-drop))`,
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
  // The top bar's height, so the eyebrow is centred where the bar's name will stand. From 900px the
  // heap's drop opens over it, bringing the eyebrow and the wordmark down with the box that hangs
  // from it: the eyebrow always stands on the wordmark.
  eyebrowRow: {
    display: 'flex',
    alignItems: 'center',
    height: '56px',
    flexShrink: 0,
    marginTop: { default: 0, [DESKTOP]: 'var(--heap-drop)' },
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
    // Anchored to what is under it: the heap under 900px (any room left over goes under the
    // wordmark, never between the button and the heap), the field's foot from 900px.
    marginTop: 'auto',
    paddingTop: { default: '12px', [DESKTOP]: 0 },
    paddingBottom: { default: 0, [DESKTOP]: FOOT_WIDE },
    // Columns 1 to 5 of 12 from 900px.
    width: {
      default: '100%',
      '@media (min-width: 900px)': 'calc((100% - 11 * var(--lb-gutter)) * 5 / 12 + 4 * var(--lb-gutter))',
    },
  },
  // `text.display`'s size, held on a short wide window (`SUBTITLE_WIDE`).
  subtitle: {
    fontSize: { default: DISPLAY, [DESKTOP]: SUBTITLE_WIDE },
    // Always two lines, in the web font and in its fallbacks: wider than `Your meals, cut` (6.1em),
    // narrower than the whole line (11.3em). So nothing under it moves when the font arrives.
    maxWidth: '8.5em',
  },
  // The stamp stands beside the button; under it on a phone too narrow for both (under 360px, `--copy-end`).
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: { default: '16px', '@media (min-width: 600px)': '20px' },
    rowGap: '12px',
    marginTop: { default: '16px', [DESKTOP]: '24px' },
  },
  // As wide as the button is in its widest font, so the status beside it does not move when the font arrives.
  button: {
    display: 'flex',
    minWidth: '160px',
    flexShrink: 0,
  },
  // The stamp, leaning; its face is what the press-on scales.
  stamp: {
    margin: 0,
    flexShrink: 0,
    transform: 'rotate(-4deg)',
  },
  // As `Again`'s stamp: capitals inside one rule. The end padding gives back the last letter's tracking.
  stampFace: {
    display: 'inline-block',
    fontSize: '14px',
    paddingBlock: '0.3em',
    paddingInline: '0.55em 0.41em',
    borderWidth: 'var(--lb-rule)',
    borderStyle: 'solid',
    borderColor: 'currentColor',
    borderRadius: '0.35em',
    whiteSpace: 'nowrap',
  },
  // Until it is pressed on. The press-on's own frames, written on the element, print it.
  unprinted: { opacity: 0 },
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
