import * as stylex from '@stylexjs/stylex'

/*
 * Scan (direction 3.2). A tall track holds a sticky stage one small viewport high. On the stage:
 * the steps, the photo print and the page sheet, with the flight layer over all three.
 *
 * From 900px the stage is the 12-column grid. Columns 1 to 7 hold the lead: the photo as large as
 * the stage's height allows over the three steps. Columns 9 to 12 hold the page sheet, as tall as
 * the lead, with the note under it. Under 900px it is one column: the active step in a fixed box,
 * the photo, then the sheet running off the stage's foot.
 */

const LARGE = '@media (min-width: 900px)'
/** From 900px, a stage tall enough for the full step type; and one that is not. */
const TALL = '@media (min-width: 900px) and (min-height: 821px)'
const SHORT = '@media (min-width: 900px) and (max-height: 820px)'

/** The fixed top bar the stage must clear. */
const BAR = 'calc(56px + env(safe-area-inset-top, 0px))'

export const scan = stylex.create({
  section: {
    position: 'relative',
    paddingTop: 'clamp(72px, 10vw, 160px)',
    paddingBottom: 'clamp(56px, 7vw, 112px)',
  },
  /** From 900px the note is on the stage, and the stage's own foot is the section's. */
  sectionTrack: {
    paddingBottom: { default: 'clamp(56px, 7vw, 112px)', [LARGE]: '8px' },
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
  stage: {
    position: 'sticky',
    top: 0,
    boxSizing: 'border-box',
    height: '100svh',
    paddingTop: BAR,
    overflow: 'clip',
  },
  stageBox: {
    height: '100%',
  },
  inner: {
    position: 'relative',
    boxSizing: 'border-box',
    height: '100%',
    width: { default: 'min(100%, 460px)', [LARGE]: '100%' },
    marginInline: 'auto',
    paddingTop: { default: '8px', [TALL]: '24px', [SHORT]: '14px' },
    paddingBottom: { default: 0, [TALL]: '24px', [SHORT]: '14px' },
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    gridTemplateRows: 'auto',
    columnGap: 'var(--lb-gutter)',
    alignContent: 'center',
    alignItems: 'stretch',
    // From 900px: the stage's height less the bar, this padding and the three steps under the photo.
    '--lb-scan-chrome': { default: '0px', [TALL]: 'calc(56px + 48px + 280px)', [SHORT]: 'calc(56px + 28px + 230px)' },
  },

  /** From 900px the photo over the steps, as wide as the height left for the photo allows. Under, no box. */
  lead: {
    display: { default: 'contents', [LARGE]: 'flex' },
    flexDirection: 'column',
    gridColumn: '1 / span 7',
    gridRow: 1,
    justifySelf: 'start',
    alignSelf: 'center',
    width: { default: 'auto', [LARGE]: 'min(100%, calc((100svh - var(--lb-scan-chrome)) * 1024 / 771))' },
  },
  /** From 900px the sheet, as tall as the lead, and the note under it. Under, no box. */
  side: {
    display: { default: 'contents', [LARGE]: 'flex' },
    flexDirection: 'column',
    gridColumn: '9 / span 4',
    gridRow: 1,
    minHeight: 0,
  },

  /* Steps */
  steps: {
    position: 'relative',
    zIndex: 2,
    flexShrink: 0,
    listStyleType: 'none',
    margin: 0,
    padding: 0,
    // One fixed box under 900px, so swapping the step moves nothing.
    height: { default: '112px', [LARGE]: 'auto' },
    width: '100%',
    marginTop: { default: 0, [TALL]: '12px', [SHORT]: '8px' },
  },
  step: {
    position: { default: 'absolute', [LARGE]: 'static' },
    inset: 0,
    margin: 0,
    padding: 0,
    // Under 900px only the active step shows; the others stay in the tree for screen readers.
    opacity: { default: 0, [LARGE]: 1 },
    color: 'var(--lb-ink-muted)',
  },
  stepActive: {
    opacity: 1,
    color: 'var(--lb-ink)',
  },
  stepTitle: {
    boxSizing: 'border-box',
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontWeight: 700,
    letterSpacing: '-0.015em',
    fontSize: { default: 'clamp(17px, 5.2vw, 20px)', [TALL]: 'clamp(20px, 1.6vw, 23px)', [SHORT]: '19px' },
    lineHeight: { default: '26px', [LARGE]: 1.15 },
    height: { default: '34px', [LARGE]: 'auto' },
    paddingBlock: { default: '4px', [LARGE]: 0 },
    paddingTop: { default: '4px', [TALL]: '10px', [SHORT]: '7px' },
    whiteSpace: { default: 'nowrap', [LARGE]: 'normal' },
    color: 'inherit',
    // Under 900px a short stage brings the photo up under this line: it is printed on the stock.
    backgroundColor: { default: 'var(--lb-paper)', [LARGE]: 'transparent' },
    backgroundImage: { default: 'var(--lb-paper-tile)', [LARGE]: 'none' },
    backgroundSize: '512px 512px',
  },
  stepBody: {
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontWeight: 400,
    fontSize: { default: '15.5px', [TALL]: '16px', [SHORT]: '14.5px' },
    lineHeight: { default: 1.4, [TALL]: 1.42, [SHORT]: 1.36 },
    paddingTop: { default: '2px', [LARGE]: '2px' },
    paddingBottom: { default: 0, [TALL]: '10px', [SHORT]: '7px' },
    maxWidth: '36em',
    color: 'inherit',
  },
  stepRule: {
    display: { default: 'none', [LARGE]: 'block' },
    height: 'var(--lb-rule)',
    backgroundColor: 'var(--lb-ink)',
  },

  /* The photo's place on the stage */
  photoSpot: {
    position: 'relative',
    zIndex: 1,
    flexShrink: 0,
    order: { default: 0, [LARGE]: -1 },
    // Under 900px a short stage prints the photo smaller, so on the last step the whole print
    // stands under the step's title with the page and its captions under it. Its height is the
    // stage less the bar, the title, the gap and the page down to its captions (measured: 172px,
    // three tenths of the page's width and nine tenths of its figure) and 8px of paper.
    width: {
      default: 'min(100%, calc((100svh - 296px - 0.3 * 100% - 0.9 * clamp(72px, (100svh - 520px) * 0.4, 104px)) * 1024 / 771))',
      [LARGE]: '100%',
    },
    alignSelf: 'center',
  },

  /* The sheet's place on the stage */
  sheetSpot: {
    position: 'relative',
    zIndex: 1,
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
    flexShrink: 0,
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
  panelText: {
    gridColumn: '1 / span 5',
    display: 'flex',
    flexDirection: 'column',
    rowGap: '8px',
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
