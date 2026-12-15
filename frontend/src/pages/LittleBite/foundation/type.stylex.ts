import * as stylex from '@stylexjs/stylex'

const base = {
  fontFamily: 'var(--lb-body)',
  fontStyle: 'normal',
  fontSynthesis: 'none',
  margin: 0,
} as const

const displayCut = {
  ...base,
  fontFamily: 'var(--lb-display)',
  fontWeight: 800,
} as const

const textCut = {
  ...base,
  fontOpticalSizing: 'auto',
} as const

export const text = stylex.create({
  /** The one figure. Size comes from `--lb-giant` so a box can be computed from it. */
  giant: {
    ...displayCut,
    fontSize: 'var(--lb-giant, clamp(136px, 21vw, 320px))',
    fontWeight: 800,
    letterSpacing: '-0.005em',
    lineHeight: 0.8,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  giantWord: {
    ...displayCut,
    fontSize: 'var(--lb-giant-word, clamp(96px, 15vw, 240px))',
    fontWeight: 800,
    letterSpacing: '-0.005em',
    lineHeight: 0.84,
  },
  display: {
    ...displayCut,
    fontSize: 'clamp(40px, 5.6vw, 84px)',
    fontWeight: 800,
    letterSpacing: '-0.005em',
    lineHeight: 0.96,
    textWrap: 'balance',
  },
  title: {
    ...displayCut,
    fontSize: 'clamp(24px, 2.4vw, 34px)',
    fontWeight: 800,
    letterSpacing: '-0.005em',
    lineHeight: 1.1,
  },
  figureLarge: {
    ...displayCut,
    fontSize: 'clamp(28px, 3vw, 44px)',
    fontWeight: 800,
    letterSpacing: '-0.014em',
    lineHeight: 1,
    fontVariantNumeric: 'lining-nums tabular-nums',
  },
  body: {
    ...textCut,
    fontSize: 'clamp(17px, 1.25vw, 20px)',
    fontWeight: 500,
    letterSpacing: 0,
    lineHeight: 1.5,
    maxWidth: '34em',
  },
  bodyStrong: {
    ...textCut,
    fontSize: 'clamp(17px, 1.25vw, 20px)',
    fontWeight: 700,
    letterSpacing: 0,
    lineHeight: 1.5,
    maxWidth: '34em',
  },
  /** Controls and name tags. Reading matter at this size is `fine`. */
  label: {
    ...textCut,
    fontSize: '15px',
    fontWeight: 700,
    letterSpacing: 0,
    lineHeight: 1.3,
  },
  /** Fine print: notes, footnotes, credits. Set it in `tone.muted` (`tone.creamSoft` on ink). */
  fine: {
    ...textCut,
    fontSize: '14px',
    fontWeight: 500,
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
    fontWeight: 700,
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
  /** Small type on accent. */
  onAccent: { color: 'var(--lb-on-accent)' },
  /** Body on the ink field: cream at 82 percent. */
  creamSoft: { color: 'rgba(255, 248, 230, 0.82)' },
  /** Accent words on paper. */
  accent: { color: 'var(--lb-accent-text)' },
})
