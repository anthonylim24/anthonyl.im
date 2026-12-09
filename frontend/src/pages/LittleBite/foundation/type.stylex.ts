import * as stylex from '@stylexjs/stylex'

/*
 * The type roles of the direction (2.2). One family, Source Serif 4: its
 * display cut (`opsz` 60) for the big settings, its text cut for reading.
 * Compose a role with a tone: {...sx(text.display, tone.ink)}.
 *
 * The two giant settings need a fixed box (2.6): use <GiantFigure> and
 * <GiantWord> from Type.tsx, or give your own box
 * `height: calc(<font-size> * <line-height> * <lines>)`.
 */

const base = {
  fontFamily: 'var(--lb-serif)',
  fontStyle: 'normal',
  fontSynthesis: 'none',
  margin: 0,
} as const

const displayCut = {
  ...base,
  fontFamily: 'var(--lb-serif-display)',
  fontOpticalSizing: 'none',
  fontVariationSettings: '"opsz" 60',
} as const

const textCut = {
  ...base,
  fontOpticalSizing: 'auto',
} as const

export const text = stylex.create({
  /** Hero wordmark. Two lines at 36vw under 900px; one line from 900px. Box height is the Hero's. */
  wordmark: {
    ...displayCut,
    fontSize: { default: '36vw', '@media (min-width: 900px)': 'min(18vw, 300px)' },
    fontWeight: 700,
    letterSpacing: '-0.035em',
    lineHeight: 0.82,
    textTransform: 'lowercase',
  },
  /** The one figure. Size comes from `--lb-giant` so a box can be computed from it. */
  giant: {
    ...displayCut,
    fontSize: 'var(--lb-giant, clamp(136px, 21vw, 320px))',
    fontWeight: 900,
    letterSpacing: '-0.037em',
    lineHeight: 0.8,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  giantWord: {
    ...displayCut,
    fontSize: 'var(--lb-giant-word, clamp(96px, 15vw, 240px))',
    fontWeight: 700,
    letterSpacing: '-0.032em',
    lineHeight: 0.84,
  },
  display: {
    ...displayCut,
    fontSize: 'clamp(40px, 5.6vw, 84px)',
    fontWeight: 700,
    letterSpacing: '-0.025em',
    lineHeight: 0.96,
    textWrap: 'balance',
  },
  title: {
    ...textCut,
    fontSize: 'clamp(24px, 2.4vw, 34px)',
    fontWeight: 700,
    letterSpacing: '-0.015em',
    lineHeight: 1.1,
  },
  figureLarge: {
    ...textCut,
    fontSize: 'clamp(28px, 3vw, 44px)',
    fontWeight: 900,
    letterSpacing: '-0.014em',
    lineHeight: 1,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  body: {
    ...textCut,
    fontSize: 'clamp(17px, 1.25vw, 20px)',
    fontWeight: 400,
    letterSpacing: 0,
    lineHeight: 1.5,
    maxWidth: '34em',
  },
  bodyStrong: {
    ...textCut,
    fontSize: 'clamp(17px, 1.25vw, 20px)',
    fontWeight: 600,
    letterSpacing: 0,
    lineHeight: 1.5,
    maxWidth: '34em',
  },
  /** Controls and name tags. Reading matter at this size is `fine`. */
  label: {
    ...textCut,
    fontSize: '15px',
    fontWeight: 600,
    letterSpacing: 0,
    lineHeight: 1.3,
  },
  /** Fine print: notes, footnotes, credits. Set it in `tone.muted` (`tone.creamSoft` on ink). */
  fine: {
    ...textCut,
    fontSize: '14px',
    fontWeight: 400,
    letterSpacing: 0,
    lineHeight: 1.45,
    maxWidth: '60ch',
  },
  figureCaption: {
    ...textCut,
    fontSize: '13px',
    fontWeight: 700,
    letterSpacing: 0,
    lineHeight: 1.2,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  eyebrow: {
    ...textCut,
    fontSize: '12px',
    fontWeight: 800,
    letterSpacing: '0.14em',
    lineHeight: 1.2,
    textTransform: 'uppercase',
  },
})

/** What a setting is printed in. */
export const tone = stylex.create({
  ink: { color: 'var(--lb-ink)' },
  muted: { color: 'var(--lb-ink-muted)' },
  /** Large type on a field. */
  cream: { color: 'var(--lb-cream)' },
  /** Small type on tomato. */
  onTomato: { color: 'var(--lb-on-tomato)' },
  /** Body on the ink field: cream at 82 percent. */
  creamSoft: { color: 'rgba(253, 244, 227, 0.82)' },
  /** Tomato words on paper. */
  tomato: { color: 'var(--lb-tomato-text)' },
})
