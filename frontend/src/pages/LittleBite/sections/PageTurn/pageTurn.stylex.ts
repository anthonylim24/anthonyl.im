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
    // The pages print a little tighter than the app, so a full day ends on more of its rows and
    // the first one clears today's resting corner.
    '--lb-sheet-eyebrow': '32px',
    '--lb-sheet-row': '25cqi',
    '--lb-sheet-cell': '20.5cqi',
    // A page's back. On dark paper the deep stock is lost against the ground and the ink field, so
    // the back there is label stock lit a little by the cream.
    '--lb-page-back': {
      default: 'var(--lb-paper-deep)',
      '@media (prefers-color-scheme: dark)': 'color-mix(in oklab, var(--lb-card) 86%, var(--lb-cream))',
    },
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

  /* Under 900px: up to 350 wide, 15px clear of the screen's sides, 480 to 620 tall, held short
     enough that the sheet and its buttons share one screen (PHONE_MARGINS, PHONE_RESERVE in
     turn.ts). From 900px: 440 × 800, held clear of the top bar in a shorter viewport
     (WIDE_RESERVE), and at least 340 wide (WIDE_LEAST). turn.ts `sheetSize` is the same arithmetic. */
  sheet: {
    position: 'relative',
    flexShrink: 0,
    boxSizing: 'border-box',
    width: { default: 'min(350px, calc(100vw - 30px))', [LARGE]: 'auto' },
    minWidth: { default: null, [LARGE]: '340px' },
    height: {
      default: 'clamp(480px, calc(100svh - 150px), 620px)',
      [LARGE]: 'clamp(520px, calc(100svh - 100px), 800px)',
    },
    aspectRatio: { default: 'auto', [LARGE]: '440 / 800' },
    // Vertical travel stays the page's scroll; only a sideways drag is ours.
    touchAction: 'pan-y',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    WebkitTapHighlightColor: 'transparent',
  },
  /** A page that can be dragged says so to a mouse. */
  sheetMoves: {
    cursor: { default: 'grab', ':active': 'grabbing' },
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

  controls: {
    gridColumn: '1 / span 5',
    gridRow: '3',
    display: 'flex',
    flexDirection: 'column',
    alignItems: { default: 'center', [LARGE]: 'flex-start' },
    marginTop: { default: '12px', [LARGE]: '32px' },
  },
  stamps: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 128px))',
    columnGap: '12px',
  },
  hint: {
    marginTop: { default: '8px', [LARGE]: '14px' },
    textAlign: { default: 'center', [LARGE]: 'start' },
  },
})
