import * as stylex from '@stylexjs/stylex'

/*
 * Scan (direction 3.2). A tall track holds a sticky stage one small viewport high. On the stage:
 * the steps, the photo print and the page sheet, with the flight layer over all three.
 *
 * From 900px the stage is the 12-column grid: photo over the steps in columns 1 to 6, the sheet
 * in columns 8 to 11. Under 900px it is one column: the active step in a fixed box, the photo,
 * then the sheet running off the stage's foot.
 */

const LARGE = '@media (min-width: 900px)'

/** The fixed top bar the stage must clear. */
const BAR = 'calc(56px + env(safe-area-inset-top, 0px))'

export const scan = stylex.create({
  section: {
    position: 'relative',
    paddingTop: 'clamp(72px, 10vw, 160px)',
    paddingBottom: 'clamp(56px, 7vw, 112px)',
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
    paddingTop: { default: '8px', [LARGE]: 0 },
    display: { default: 'flex', [LARGE]: 'grid' },
    flexDirection: 'column',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    gridTemplateRows: 'auto auto',
    columnGap: 'var(--lb-gutter)',
    alignContent: 'center',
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
    gridColumn: '1 / span 6',
    gridRow: 2,
    alignSelf: 'start',
    width: { default: '100%', [LARGE]: 'min(600px, 100%)' },
    marginTop: { default: 0, [LARGE]: '14px' },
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
    fontSize: { default: 'clamp(17px, 5.2vw, 20px)', [LARGE]: 'clamp(20px, 1.7vw, 24px)' },
    lineHeight: { default: '26px', [LARGE]: 1.15 },
    height: { default: '34px', [LARGE]: 'auto' },
    paddingBlock: { default: '4px', [LARGE]: 0 },
    paddingTop: { default: '4px', [LARGE]: '11px' },
    whiteSpace: { default: 'nowrap', [LARGE]: 'normal' },
    color: 'inherit',
    // Under 900px a short stage brings the photo up under this line: it is printed on the stock.
    backgroundColor: { default: 'var(--lb-paper)', [LARGE]: 'transparent' },
    backgroundImage: { default: 'var(--lb-paper-tile)', [LARGE]: 'none' },
    backgroundSize: '256px 256px',
  },
  stepBody: {
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontWeight: 400,
    fontSize: { default: '15.5px', [LARGE]: '16px' },
    lineHeight: { default: 1.4, [LARGE]: 1.42 },
    paddingTop: { default: '2px', [LARGE]: '3px' },
    paddingBottom: { default: 0, [LARGE]: '11px' },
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
    gridColumn: '1 / span 6',
    gridRow: 1,
    alignSelf: 'end',
    width: {
      default: '100%',
      // As wide as the room over the three steps allows.
      [LARGE]: 'min(600px, 100%, calc((100svh - 56px - 372px) * 1.328))',
    },
  },

  /* The sheet's place on the stage */
  sheetSpot: {
    position: 'relative',
    zIndex: 1,
    flexShrink: 0,
    containerType: 'inline-size',
    overflow: 'hidden',
    gridColumn: '8 / span 4',
    gridRow: '1 / span 2',
    alignSelf: 'center',
    justifySelf: 'center',
    width: { default: '100%', [LARGE]: 'min(380px, 100%)' },
    // Under 900px it runs off the stage's foot, which cuts it.
    height: { default: '600px', [LARGE]: 'min(760px, 86svh, calc(100svh - 56px - 40px))' },
    marginTop: { default: '12px', [LARGE]: 0 },
    borderRadius: { default: '28px 28px 0 0', [LARGE]: '28px' },
    '--lb-scan-figure': {
      default: 'clamp(72px, calc((100svh - 520px) * 0.4), 104px)',
      [LARGE]: 'min(36cqi, 136px)',
    },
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
