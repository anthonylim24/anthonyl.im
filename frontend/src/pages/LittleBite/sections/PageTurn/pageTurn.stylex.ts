import * as stylex from '@stylexjs/stylex'

const LARGE = '@media (min-width: 900px)'

/**
 * From 900px the sheet is as wide as columns 9 to 12 of the container (the 100%), as Scan's page
 * is, and never under 340px (WIDE_LEAST in turn.ts). Read where 100% is the container's width.
 */
const SHEET_W = 'max(340px, calc((100% - 11 * var(--lb-gutter)) / 3 + 3 * var(--lb-gutter)))'
/**
 * The room over the sheet the turning page's back swings through: 56px under 900px; from 900px
 * 72px, but never more than the section's own top padding (frame.paperSection), so nothing the
 * stage holds ever reaches the section above.
 */
const ROOM_TOP_SMALL = '56px'
const ROOM_TOP = 'min(72px, clamp(56px, 7vw, 112px))'
/**
 * From 900px, where the room on the sheet's left begins (100% is the container's width): 360px
 * short of the head's column end, and never over the stamps under the head (2 × 128 + 12, and 32
 * to spare). The words keep to the left of it.
 */
const ROOM_LEFT = `max(300px, calc(100% - ${SHEET_W} - var(--lb-gutter) - 360px))`
/** The room fades in over this much, so a page leaving it goes softly. */
const FADE = '72px'

export const styles = stylex.create({
  /* From 900px the widgets follow close: the sheet's foot to their top is about 120px (with the
     widgets' own top room, Widgets.tsx). */
  section: {
    paddingBottom: { default: null, [LARGE]: 'clamp(40px, 4vw, 60px)' },
  },
  /* Under 900px: head, sheet, stamps in one column. From 900px: the sheet on columns 9 to 12, and
     the column beside it held at both ends: the head level with the sheet's top, its rule running
     to the sheet, and the stamps standing on the sheet's foot. */
  layout: {
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: `minmax(0, 1fr) ${SHEET_W}`,
    gridTemplateRows: 'auto 1fr',
    columnGap: 'var(--lb-gutter)',
  },
  intro: {
    gridColumn: '1',
    gridRow: '1',
    // Two lines, `A page for / every day.`, however wide the column.
    '--lb-head-measure': '8em',
    // From 900px the head's cap line, not its line box, is level with the sheet's top edge: the
    // display cut's caps start 0.16em under the box (text.display's size and 0.96 line height).
    marginTop: { default: null, [LARGE]: 'calc(-0.16 * clamp(40px, 5.6vw, 84px))' },
  },

  /* The room the turning page's back may swing through: from 900px over the whole container, so
     the back may cross into the head's column, though never as far as the words. `clip`, so it
     can never widen the page; the room's own edges are masked, so it leaves softly. The stage
     answers no pointer: only the sheet does. The sheet itself never moves. */
  stage: {
    position: 'relative',
    gridColumn: '1 / -1',
    gridRow: '1 / -1',
    overflow: 'clip',
    pointerEvents: 'none',
    marginInline: { default: 'calc(-1 * var(--lb-margin))', [LARGE]: 0 },
    marginTop: { default: 0, [LARGE]: `calc(-1 * ${ROOM_TOP})` },
    maskImage: {
      default: `linear-gradient(to bottom, transparent, #000 ${ROOM_TOP_SMALL})`,
      [LARGE]: `linear-gradient(to bottom, transparent, #000 ${ROOM_TOP})`,
    },
    WebkitMaskImage: {
      default: `linear-gradient(to bottom, transparent, #000 ${ROOM_TOP_SMALL})`,
      [LARGE]: `linear-gradient(to bottom, transparent, #000 ${ROOM_TOP})`,
    },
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
  /* Inside the stage: from 900px its left edge is masked, a page leaving there fading out before
     the words. (Nested, not a second layer of one mask, so no mask-composite is needed.) */
  room: {
    display: 'flex',
    justifyContent: { default: 'center', [LARGE]: 'flex-end' },
    paddingTop: { default: ROOM_TOP_SMALL, [LARGE]: ROOM_TOP },
    paddingBottom: '4px',
    maskImage: { default: 'none', [LARGE]: `linear-gradient(to right, transparent ${ROOM_LEFT}, #000 calc(${ROOM_LEFT} + ${FADE}))` },
    WebkitMaskImage: {
      default: 'none',
      [LARGE]: `linear-gradient(to right, transparent ${ROOM_LEFT}, #000 calc(${ROOM_LEFT} + ${FADE}))`,
    },
  },

  /* Under 900px: up to 350 wide, 15px clear of the screen's sides, 480 to 620 tall, held short
     enough that the sheet and its buttons share one screen (PHONE_MARGINS, PHONE_RESERVE in
     turn.ts). From 900px: columns 9 to 12 and at least 340 wide (WIDE_LEAST), 33:20 tall
     (WIDE_ASPECT), held clear of the top bar in a shorter viewport (WIDE_RESERVE). turn.ts
     `sheetSize` is the same arithmetic. */
  sheet: {
    position: 'relative',
    flexShrink: 0,
    boxSizing: 'border-box',
    pointerEvents: 'auto',
    width: { default: 'min(350px, calc(100vw - 30px))', [LARGE]: SHEET_W },
    height: { default: 'clamp(480px, calc(100svh - 124px), 620px)', [LARGE]: 'auto' },
    maxHeight: { default: null, [LARGE]: 'clamp(520px, calc(100svh - 100px), 800px)' },
    aspectRatio: { default: 'auto', [LARGE]: '20 / 33' },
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
  /* A sheet's paper is the page's paper: this fine line is what makes it an object, the same line
     as round Scan's page (scan.sheetEdge). It is part of the page, so it folds away with it. */
  outline: {
    position: 'absolute',
    inset: 0,
    borderRadius: '28px',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: 'var(--lb-ink)',
    opacity: 0.16,
    pointerEvents: 'none',
  },

  controls: {
    gridColumn: '1',
    gridRow: '2',
    alignSelf: { default: 'start', [LARGE]: 'end' },
    display: 'flex',
    flexDirection: 'column',
    alignItems: { default: 'center', [LARGE]: 'flex-start' },
    marginTop: { default: '12px', [LARGE]: 0 },
    marginBottom: { default: 0, [LARGE]: '4px' },
  },
  stamps: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 128px))',
    columnGap: '12px',
  },
})
