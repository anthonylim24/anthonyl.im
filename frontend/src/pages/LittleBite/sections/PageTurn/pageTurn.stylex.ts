import * as stylex from '@stylexjs/stylex'

const LARGE = '@media (min-width: 900px)'

export const styles = stylex.create({
  /* Under 900px: head, sheet, stamps, hint in one column. From 900px: words in columns 1 to 5,
     centred on the sheet, which stands in columns 7 to 11 of a stage that runs from column 6. */
  layout: {
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    gridTemplateRows: '1fr auto auto 1fr',
    columnGap: 'var(--lb-gutter)',
  },
  intro: {
    gridColumn: '1 / span 5',
    gridRow: '2',
  },
  body: {
    marginTop: '20px',
  },

  /* The room the turning page's back may swing through. `clip`, so the back can never reach the
     words or widen the page; the sheet itself never moves. */
  stage: {
    position: 'relative',
    gridColumn: '6 / -1',
    gridRow: '1 / -1',
    display: 'flex',
    justifyContent: 'center',
    overflow: 'clip',
    marginInline: { default: 'calc(-1 * var(--lb-margin))', [LARGE]: 0 },
    marginTop: { default: 0, [LARGE]: '-72px' },
    paddingTop: { default: '56px', [LARGE]: '72px' },
    paddingBottom: '4px',
    // A page's back. On dark paper the deep stock is lost against the ground, so the back is label stock there.
    '--lb-page-back': { default: 'var(--lb-paper-deep)', '@media (prefers-color-scheme: dark)': 'var(--lb-card)' },
  },
  fade: {
    position: 'absolute',
    zIndex: 5,
    pointerEvents: 'none',
  },
  fadeTop: {
    top: 0,
    insetInline: 0,
    height: { default: '56px', [LARGE]: '72px' },
    backgroundImage: 'linear-gradient(to bottom, var(--lb-paper) 8%, transparent)',
  },
  fadeSide: {
    display: { default: 'none', [LARGE]: 'block' },
    insetBlock: 0,
    left: 0,
    width: '72px',
    backgroundImage: 'linear-gradient(to right, var(--lb-paper) 8%, transparent)',
  },

  /* 300 × 620 under 900px; from 900px, 380 × 780 held to 84 percent of the viewport's height. */
  sheet: {
    position: 'relative',
    flexShrink: 0,
    boxSizing: 'border-box',
    width: { default: 'clamp(240px, calc(100vw - 24px), 300px)', [LARGE]: 'auto' },
    height: { default: 'auto', [LARGE]: 'clamp(520px, 84svh, 780px)' },
    aspectRatio: { default: '300 / 620', [LARGE]: '380 / 780' },
    // Vertical travel stays the page's scroll; only a sideways drag is ours.
    touchAction: 'pan-y',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    WebkitTapHighlightColor: 'transparent',
  },
  leaf: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  away: { visibility: 'hidden' },
  page: {
    position: 'relative',
    width: '100%',
    height: '100%',
    borderRadius: '28px',
    overflow: 'hidden',
    contain: 'layout paint',
  },
  /* A sheet's paper is the page's paper: this line is what makes it an object. It is part of
     the page, so it folds away with it. */
  outline: {
    position: 'absolute',
    inset: 0,
    borderRadius: '28px',
    borderWidth: 'var(--lb-rule)',
    borderStyle: 'solid',
    borderColor: 'var(--lb-ink)',
    pointerEvents: 'none',
  },
  grip: {
    position: 'absolute',
    insetBlock: 0,
    width: '33.34%',
    zIndex: 4,
    cursor: 'grab',
  },
  gripEarlier: { right: 0 },
  gripLater: { left: 0 },

  controls: {
    gridColumn: '1 / span 5',
    gridRow: '3',
    display: 'flex',
    flexDirection: 'column',
    alignItems: { default: 'center', [LARGE]: 'flex-start' },
    marginTop: { default: '24px', [LARGE]: '32px' },
  },
  stamps: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 128px))',
    columnGap: '12px',
  },
  hint: {
    marginTop: '14px',
    textAlign: { default: 'center', [LARGE]: 'start' },
  },
})
