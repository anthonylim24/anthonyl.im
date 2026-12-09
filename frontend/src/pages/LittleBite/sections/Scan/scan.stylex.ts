import * as stylex from '@stylexjs/stylex'

/*
 * Scan (direction 3.2). A tall track holds a sticky stage under the top bar. On the stage: the
 * step (one display line in a fixed box, its folio at the right on the same baseline), the photo
 * print and the page sheet, with the flight layer over all three.
 *
 * From 900px the stage is the 12-column grid. Columns 1 to 7 hold the lead: the step over the
 * photo, as large as the stage's height allows. Columns 9 to 12 hold the page sheet, its top on
 * the step's, at least as tall as the lead, with the note under it. The stage is as tall as what it
 * holds and rests centred under the bar, so the step follows the hero closely and still stands in
 * the middle once it is pinned.
 * Under 900px it is one column filling the screen under the bar: the step, the photo, then the
 * sheet running off the stage's foot.
 */

const LARGE = '@media (min-width: 900px)'
/** From 900px, a stage with room to spare round the lead; and one without. */
const TALL = '@media (min-width: 900px) and (min-height: 821px)'
const SHORT = '@media (min-width: 900px) and (max-height: 820px)'

/** The fixed top bar the stage must clear. */
const BAR = 'calc(56px + env(safe-area-inset-top, 0px))'
/** The step's line. Under 900px its box is two lines and 16px over the photo. */
const STEP = 'clamp(36px, 4.2vw, 60px)'
const HEAD = `calc(2 * ${STEP} + 16px)`
/**
 * From 900px every step is one line: STEP, or less where the lead (100cqw) is too narrow for the
 * longest step (11.4em in the display cut's widest fallback) beside the folio and its gap (52px).
 */
const STEP_WIDE = `min(${STEP}, (100cqw - 52px) / 11.5)`
/** From 900px, the most the one-line box can be. */
const HEAD_WIDE = `(${STEP} + 16px)`
/**
 * From 900px: the bar, the stage's padding over the lead and under it (which holds the note under
 * the sheet), and the step over the photo.
 */
const CHROME_TALL = `(56px + 24px + 56px + ${HEAD_WIDE})`
const CHROME_SHORT = `(56px + 14px + 42px + ${HEAD_WIDE})`
/** From 900px the page sheet is never narrower than the page turn's (WIDE_LEAST in PageTurn/turn.ts). */
const SHEET_LEAST = '340px'

export const scan = stylex.create({
  section: {
    position: 'relative',
    paddingTop: 'clamp(72px, 10vw, 160px)',
    paddingBottom: 'clamp(56px, 7vw, 112px)',
  },
  /**
   * With the stage. From 900px the step's line stands 72px under the hero's foot (the section's
   * padding and the stage's), and the stage's own foot is the section's; the note is on the stage.
   */
  sectionTrack: {
    paddingTop: { default: '16px', [TALL]: '48px', [SHORT]: '58px' },
    paddingBottom: { default: 'clamp(56px, 7vw, 112px)', [TALL]: '48px', [SHORT]: '58px' },
  },
  /** Measures 100svh, which no media query can ask for. */
  probe: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 0,
    height: '100svh',
    visibility: 'hidden',
    pointerEvents: 'none',
  },
  track: {
    position: 'relative',
    // svh, so a collapsing URL bar never resizes the stage mid-scroll.
    height: { default: '280svh', [LARGE]: '320svh' },
  },
  // Pinned under the bar. Under 900px it fills the screen below it; from 900px it is as tall as
  // what it holds and rests centred in that room (`--lb-scan-h`, its height, set by Scan.tsx).
  stage: {
    position: 'sticky',
    top: {
      default: BAR,
      [LARGE]: `max(${BAR}, calc(${BAR} + (100svh - ${BAR} - var(--lb-scan-h, 100svh)) / 2))`,
    },
    boxSizing: 'border-box',
    height: { default: `calc(100svh - ${BAR})`, [LARGE]: 'auto' },
    overflow: 'clip',
  },
  stageBox: {
    height: { default: '100%', [LARGE]: 'auto' },
  },
  inner: {
    position: 'relative',
    boxSizing: 'border-box',
    height: { default: '100%', [LARGE]: 'auto' },
    width: { default: 'min(100%, 460px)', [LARGE]: '100%' },
    marginInline: 'auto',
    paddingTop: { default: '8px', [TALL]: '24px', [SHORT]: '14px' },
    paddingBottom: { default: 0, [TALL]: '56px', [SHORT]: '42px' },
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    gridTemplateRows: 'auto',
    columnGap: 'var(--lb-gutter)',
    alignItems: 'stretch',
    // From 900px: the screen's height less the bar, this padding and the step over the photo.
    '--lb-scan-chrome': { default: '0px', [TALL]: `calc${CHROME_TALL}`, [SHORT]: `calc${CHROME_SHORT}` },
    // From 900px the lead keeps a gutter clear of the sheet, which may reach left of column 9 (`side`).
    containerType: { default: null, [LARGE]: 'inline-size' },
  },

  /**
   * From 900px the step over the photo, as wide as the height left for the photo allows, its top on
   * the sheet's. Under, no box.
   */
  lead: {
    display: { default: 'contents', [LARGE]: 'flex' },
    flexDirection: 'column',
    gridColumn: '1 / span 7',
    gridRow: 1,
    justifySelf: 'start',
    alignSelf: 'start',
    width: {
      default: 'auto',
      [LARGE]: `min(100%, calc((100svh - var(--lb-scan-chrome)) * 1024 / 771), calc(100cqw - ${SHEET_LEAST} - var(--lb-gutter)))`,
    },
    // The step is fitted to it from 900px (`STEP_WIDE`).
    containerType: { default: null, [LARGE]: 'inline-size' },
  },
  /**
   * From 900px the sheet, at least as tall as the lead, and the note hung under it. Under, no box.
   * Never under `SHEET_LEAST` wide: where columns 9 to 12 are narrower it reaches left, and the lead
   * gives way to keep a gutter clear of it.
   */
  side: {
    position: 'relative',
    display: { default: 'contents', [LARGE]: 'flex' },
    flexDirection: 'column',
    gridColumn: '9 / span 4',
    gridRow: 1,
    justifySelf: 'end',
    width: { default: null, [LARGE]: `max(${SHEET_LEAST}, 100%)` },
    minHeight: 0,
  },

  /* The step */
  // One fixed box, so swapping the step moves nothing: two lines under 900px, one from 900px.
  steps: {
    position: 'relative',
    zIndex: 2,
    flexShrink: 0,
    '--lb-step': { default: STEP, [LARGE]: STEP_WIDE },
    height: { default: HEAD, [LARGE]: 'calc(var(--lb-step) + 16px)' },
    // From 900px the step's cap line, not its line box, is level with the sheet's top edge: at a line
    // height of 1 the display cut's caps start 0.2em under the box.
    marginTop: { default: null, [LARGE]: 'calc(-0.2 * var(--lb-step))' },
    width: '100%',
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  // Only the active step shows, faded in: its last line on the box's foot, and its folio at the
  // right on that line's baseline, so the folio stands in one place whatever the step's length.
  step: {
    position: 'absolute',
    insetInline: 0,
    top: 0,
    bottom: '16px',
    margin: 0,
    padding: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    columnGap: { default: '16px', [LARGE]: '24px' },
    alignContent: 'end',
    alignItems: 'last baseline',
    opacity: 0,
    transitionProperty: 'opacity',
    transitionDuration: '0.3s',
    transitionTimingFunction: 'ease-in-out',
  },
  stepActive: {
    opacity: 1,
  },
  folio: {
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontOpticalSizing: 'auto',
    fontSynthesis: 'none',
    fontSize: '13px',
    fontWeight: 700,
    lineHeight: '16px',
    letterSpacing: '0.02em',
    fontVariantNumeric: 'lining-nums tabular-nums',
    whiteSpace: 'nowrap',
    color: 'var(--lb-tomato-text)',
  },
  stepTitle: {
    margin: 0,
    fontFamily: 'var(--lb-serif-display)',
    fontStyle: 'normal',
    fontSynthesis: 'none',
    fontOpticalSizing: 'none',
    fontVariationSettings: '"opsz" 60',
    fontWeight: 700,
    fontSize: `var(--lb-step, ${STEP})`,
    lineHeight: 1,
    letterSpacing: '-0.025em',
    textWrap: 'balance',
    color: 'var(--lb-ink)',
  },

  /* The photo's place on the stage */
  photoSpot: {
    position: 'relative',
    zIndex: 1,
    flexShrink: 0,
    // From 900px, where the sheet is a little taller than the step and the photo, its foot is the
    // photo's: Scan.tsx opens the gap over the photo by that much (`--lb-scan-gap`).
    marginTop: { default: 0, [LARGE]: 'var(--lb-scan-gap, 0px)' },
    // Under 900px a short stage prints the photo smaller, so on the last step, with the page come up
    // over its foot (a quarter of it at most: `COVER` in Scan.tsx), the page and its captions stand
    // under it. What it may take is the stage less the bar, its padding, the step, the gap and the
    // page down to its captions (measured: 172px, three tenths of the page's width and nine tenths
    // of its figure) and 8px of paper; three quarters of the photo's height.
    width: {
      default: `min(100%, calc((100svh - 56px - 8px - ${HEAD} - 12px - 172px - 8px - 0.3 * 100% - 0.9 * clamp(72px, (100svh - 520px) * 0.4, 104px)) / 0.75 * 1024 / 771))`,
      [LARGE]: '100%',
    },
    alignSelf: 'center',
  },

  /* The sheet's place on the stage */
  // Under 900px a short stage brings it up over the photo's foot.
  sheetSpot: {
    position: 'relative',
    zIndex: 2,
    flexShrink: 0,
    flexGrow: { default: 0, [LARGE]: 1 },
    containerType: 'inline-size',
    overflow: 'hidden',
    width: '100%',
    // Under 900px it runs off the stage's foot, which cuts it. From 900px it is as tall as the lead.
    height: { default: '600px', [LARGE]: 'auto' },
    minHeight: 0,
    marginTop: { default: '12px', [LARGE]: 0 },
    borderRadius: { default: '28px 28px 0 0', [LARGE]: '28px' },
    '--lb-scan-figure': {
      default: 'clamp(72px, calc((100svh - 520px) * 0.4), 104px)',
      [LARGE]: 'min(56cqi, 236px, 25svh)',
    },
    // From 900px the stickers land large: the meal's row is half again as tall, and the field
    // takes the sheet's spare height, so the figure stands just over the landing.
    '--lb-sheet-row': { default: null, [LARGE]: 'min(40cqi, 18svh)' },
    '--lb-sheet-cell': { default: null, [LARGE]: 'min(31.5cqi, 14.2svh)' },
    '--lb-sheet-field-grow': { default: null, [LARGE]: '1' },
  },
  /** Under 900px the sheet starts at its figure: the day's name is above the cut. */
  sheetLift: {
    height: { default: '720px', [LARGE]: '100%' },
    marginTop: { default: 'calc(-50px - clamp(28px, 9.6cqi, 38px) * 1.3)', [LARGE]: 0 },
  },
  /** A fine line round the sheet, so paper on paper still reads as an object. */
  sheetEdge: {
    position: 'absolute',
    inset: 0,
    borderRadius: 'inherit',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: 'var(--lb-ink)',
    borderBottomWidth: { default: 0, [LARGE]: '1.5px' },
    opacity: 0.16,
    pointerEvents: 'none',
  },

  flight: {
    position: 'absolute',
    inset: 0,
    zIndex: 3,
    pointerEvents: 'none',
  },
  flyer: {
    position: 'absolute',
    top: 0,
    left: 0,
    transformOrigin: '50% 50%',
    opacity: 0,
  },
  flyerSticker: {
    position: 'absolute',
  },

  note: {
    margin: 0,
    paddingTop: { default: '20px', [LARGE]: '28px' },
  },
  /** With the stage, from 900px the note is printed under the sheet instead. */
  noteBelowTrack: {
    display: { default: 'block', [LARGE]: 'none' },
  },
  noteOnStage: {
    display: { default: 'none', [LARGE]: 'block' },
    position: 'absolute',
    top: '100%',
    insetInline: 0,
    margin: 0,
    paddingTop: { default: 0, [TALL]: '12px', [SHORT]: '8px' },
  },

  /* The still version: three panels, no track */
  panels: {
    listStyleType: 'none',
    margin: 0,
    padding: 0,
    paddingTop: { default: '32px', [LARGE]: '56px' },
    display: 'flex',
    flexDirection: 'column',
    rowGap: { default: '56px', [LARGE]: '88px' },
  },
  panel: {
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    rowGap: '20px',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    columnGap: 'var(--lb-gutter)',
    alignItems: { default: 'stretch', [LARGE]: 'center' },
  },
  // The step under its folio, as on the stage.
  panelText: {
    gridColumn: '1 / span 5',
    display: 'flex',
    flexDirection: 'column',
    rowGap: '6px',
  },
  panelPhoto: {
    gridColumn: '7 / span 6',
    width: { default: 'min(100%, 460px)', [LARGE]: '100%' },
  },
  panelSheet: {
    position: 'relative',
    gridColumn: '7 / span 6',
    width: 'min(380px, 100%)',
    height: '560px',
    borderRadius: '28px',
    overflow: 'hidden',
  },
})

export const print = stylex.create({
  root: {
    position: 'relative',
    width: '100%',
    aspectRatio: '1024 / 771',
    borderRadius: '22px',
    overflow: 'hidden',
    // The reserved box, before the photo is there.
    backgroundColor: 'var(--lb-paper-deep)',
    isolation: 'isolate',
  },
  fill: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    display: 'block',
    maxWidth: 'none',
  },
  photo: {
    objectFit: 'cover',
  },
  dim: {
    backgroundColor: 'var(--lb-camera)',
    opacity: 0,
  },
  lines: {
    overflow: 'visible',
    pointerEvents: 'none',
  },
  line: {
    fill: 'none',
    stroke: '#FFFFFF',
    // 3 CSS px whatever the print's width: --lb-scan-k is photo pixels per CSS px.
    strokeWidth: 'calc(3px * var(--lb-scan-k, 1.7))',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    opacity: 0,
  },
  kiss: {
    fill: 'none',
    stroke: '#FFFFFF',
    strokeOpacity: 0.92,
    strokeWidth: 'calc(2px * var(--lb-scan-k, 1.7))',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeDasharray: 'calc(7px * var(--lb-scan-k, 1.7)) calc(6px * var(--lb-scan-k, 1.7))',
    opacity: 0,
  },
  tagSpot: {
    position: 'absolute',
    display: 'block',
    transformOrigin: '0 50%',
  },
  tag: {
    display: 'block',
    padding: { default: '2px 8px', [LARGE]: '3px 10px' },
    borderRadius: '6px',
    // Label stock is the same in both themes: it is printed, and it lies on a photo.
    backgroundColor: '#FDFAF4',
    color: '#17130F',
    fontFamily: 'var(--lb-serif)',
    fontWeight: 600,
    fontSize: { default: '13px', [LARGE]: '15px' },
    lineHeight: 1.3,
    whiteSpace: 'nowrap',
    transformOrigin: '50% 50%',
    opacity: 0,
  },
  status: {
    position: 'absolute',
    top: { default: '10px', [LARGE]: '14px' },
    left: { default: '10px', [LARGE]: '14px' },
    display: 'block',
    padding: { default: '5px 10px', [LARGE]: '7px 12px' },
    borderRadius: '12px',
    backgroundColor: 'rgba(14, 13, 12, 0.82)',
    color: '#FDF4E3',
    fontFamily: 'var(--lb-serif)',
    fontWeight: 600,
    fontSize: { default: '13px', [LARGE]: '15px' },
    lineHeight: 1.3,
    whiteSpace: 'nowrap',
    opacity: 0,
  },
})
