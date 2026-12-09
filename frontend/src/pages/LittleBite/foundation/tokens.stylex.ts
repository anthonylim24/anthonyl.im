import * as stylex from '@stylexjs/stylex'

/*
 * Little Bite (`/littlebite`): printed colour fields on warm paper.
 *
 * The tokens are CSS custom properties set on the page root by `tokens.root`
 * (light and dark by `prefers-color-scheme`). Every other StyleX file in this
 * folder tree writes them as literals: `color: 'var(--lb-ink)'`.
 *
 *   --lb-tomato  --lb-tomato-text  --lb-tomato-deep  --lb-ink-field
 *   --lb-cream   --lb-on-tomato    --lb-paper        --lb-paper-deep
 *   --lb-card    --lb-ink          --lb-ink-muted    --lb-edge
 *   --lb-protein --lb-carbs        --lb-fat          (marks only)
 *   --lb-protein-text --lb-carbs-text --lb-fat-text
 *   --lb-camera  --lb-serif (the font stack)
 *   --lb-rule (2px: under a head, round an object)   --lb-rule-thin (1px: between rows)
 *   --lb-margin (20 / 32 / 64px)   --lb-gutter (16 / 24px)   --lb-max (1312px)
 *
 * Breakpoints, written out where they are used (StyleX keys must be literals):
 *   '@media (min-width: 600px)'  '@media (min-width: 900px)'  '@media (min-width: 1100px)'
 */

const DARK = '@media (prefers-color-scheme: dark)'

/** The same colours for script (theme-color, canvas, tests). */
export const LB_HEX = {
  tomato: '#D63817',
  tomatoDeep: '#B8241A',
  cream: '#FDF4E3',
  onTomato: '#FFFFFF',
  camera: '#0E0D0C',
  light: {
    tomatoText: '#C2320D',
    inkField: '#1C1A17',
    paper: '#F2EBDD',
    paperDeep: '#F0EBE2',
    card: '#FDFAF4',
    ink: '#17130F',
    inkMuted: '#5D554C',
    edge: '#FFFFFF',
    protein: '#B7576C',
    carbs: '#AC7C26',
    fat: '#3C878F',
  },
  dark: {
    tomatoText: '#FF6E2E',
    inkField: '#332E29',
    paper: '#161311',
    paperDeep: '#1B1816',
    card: '#231F1C',
    ink: '#F7F2EA',
    inkMuted: '#A89F92',
    edge: '#F3EEE6',
    protein: '#D07C8C',
    carbs: '#BF9752',
    fat: '#61A6A9',
  },
} as const

/** Spacing steps in px: the app's `Space`, extended for the web. */
export const SPACE = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 160] as const

/** Corner radii in px. Only objects have corners; fields and paper have none. */
export const RADIUS = { photo: 22, sheet: 28, widget: 22, label: 12, pill: 999 } as const

export const LB_SERIF =
  '"Source Serif 4", "Source Serif 4 Fallback", "Source Serif 4 Fallback Android", "Source Serif 4 Fallback Linux", ui-serif, Georgia, serif'

export const tokens = stylex.create({
  root: {
    colorScheme: 'light dark',
    '--lb-tomato': '#D63817',
    '--lb-tomato-text': { default: '#C2320D', [DARK]: '#FF6E2E' },
    '--lb-tomato-deep': '#B8241A',
    '--lb-ink-field': { default: '#1C1A17', [DARK]: '#332E29' },
    '--lb-cream': '#FDF4E3',
    '--lb-on-tomato': '#FFFFFF',
    '--lb-paper': { default: '#F2EBDD', [DARK]: '#161311' },
    '--lb-paper-deep': { default: '#F0EBE2', [DARK]: '#1B1816' },
    '--lb-card': { default: '#FDFAF4', [DARK]: '#231F1C' },
    '--lb-ink': { default: '#17130F', [DARK]: '#F7F2EA' },
    '--lb-ink-muted': { default: '#5D554C', [DARK]: '#A89F92' },
    '--lb-edge': { default: '#FFFFFF', [DARK]: '#F3EEE6' },
    '--lb-protein': { default: '#B7576C', [DARK]: '#D07C8C' },
    '--lb-carbs': { default: '#AC7C26', [DARK]: '#BF9752' },
    '--lb-fat': { default: '#3C878F', [DARK]: '#61A6A9' },
    '--lb-protein-text': { default: '#973750', [DARK]: '#D07C8C' },
    '--lb-carbs-text': { default: '#835A0E', [DARK]: '#BF9752' },
    '--lb-fat-text': { default: '#186974', [DARK]: '#61A6A9' },
    '--lb-camera': '#0E0D0C',
    // Two deliberate weights, both whole pixels so neither aliases at 1x.
    '--lb-rule': '2px',
    '--lb-rule-thin': '1px',
    '--lb-serif':
      '"Source Serif 4", "Source Serif 4 Fallback", "Source Serif 4 Fallback Android", "Source Serif 4 Fallback Linux", ui-serif, Georgia, serif',
    // The display cut (opsz 60) is narrower than the text cut, so it has its own metric-matched fallbacks (index.css).
    '--lb-serif-display':
      '"Source Serif 4", "Source Serif 4 Display Fallback", "Source Serif 4 Display Fallback Android", "Source Serif 4 Display Fallback Linux", ui-serif, Georgia, serif',
    '--lb-margin': {
      default: '20px',
      '@media (min-width: 600px)': '32px',
      '@media (min-width: 1100px)': '64px',
    },
    '--lb-gutter': { default: '16px', '@media (min-width: 900px)': '24px' },
    '--lb-max': '1312px',
    // The tile for the theme in force; LittleBite.tsx sets the two urls (they carry the asset base).
    '--lb-paper-tile': { default: 'var(--lb-tile-light, none)', [DARK]: 'var(--lb-tile-dark, none)' },
  },
})

/** The stock: paper colour under its tooth. Fields never carry the tooth. */
export const ground = stylex.create({
  paper: {
    backgroundColor: 'var(--lb-paper)',
    backgroundImage: 'var(--lb-paper-tile)',
    backgroundSize: '512px 512px',
    backgroundRepeat: 'repeat',
    color: 'var(--lb-ink)',
  },
  paperDeep: { backgroundColor: 'var(--lb-paper-deep)', color: 'var(--lb-ink)' },
  tomato: { backgroundColor: 'var(--lb-tomato)', color: 'var(--lb-cream)' },
  ink: { backgroundColor: 'var(--lb-ink-field)', color: 'var(--lb-cream)' },
  card: { backgroundColor: 'var(--lb-card)', color: 'var(--lb-ink)' },
})

/** Page frame: margins, the 4 / 12 column grid, a paper section's padding. */
export const frame = stylex.create({
  /** Content box: 1312px at most, centred, inside the page margins. */
  container: {
    boxSizing: 'border-box',
    width: '100%',
    maxWidth: 'calc(var(--lb-max) + 2 * var(--lb-margin))',
    marginInline: 'auto',
    paddingInline: 'var(--lb-margin)',
  },
  /** 4 columns under 900px, 12 from 900px. Place children with `gridColumn`. */
  grid: {
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(4, minmax(0, 1fr))',
      '@media (min-width: 900px)': 'repeat(12, minmax(0, 1fr))',
    },
    columnGap: 'var(--lb-gutter)',
  },
  /**
   * A paper section's vertical room: about 100px a side at 1440, 56px on a phone. Two paper
   * sections meet across about a fifth of a viewport, a paper section and a field across half that.
   */
  paperSection: {
    paddingBlock: 'clamp(56px, 7vw, 112px)',
  },
  /** A 2px rule across its box, in the text colour of the ground it is on. Under a head. */
  rule: {
    height: 'var(--lb-rule)',
    width: '100%',
    backgroundColor: 'var(--lb-ink)',
    borderWidth: 0,
    margin: 0,
  },
  /** Compose after `rule`: the 1px weight, between rows. */
  ruleThin: { height: 'var(--lb-rule-thin)' },
  ruleOnField: { backgroundColor: 'var(--lb-cream)', opacity: 0.3 },
})

/** The focus ring: 3px solid, 3px off. Tomato on paper and on ink, cream on tomato. */
export const ring = stylex.create({
  paper: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-tomato)',
  },
  ink: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-tomato)',
  },
  tomato: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-cream)',
  },
})
