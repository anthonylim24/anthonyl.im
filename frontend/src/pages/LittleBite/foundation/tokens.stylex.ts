import * as stylex from '@stylexjs/stylex'

// The browser chrome follows the journal header, including a live theme change.
const DARK = '@media (prefers-color-scheme: dark)'
const IVORY = '#FFFBF0'
const ULTRAMARINE = '#0E35AD'
export const HERO_COLORS = { light: IVORY, dark: ULTRAMARINE }

/** Spacing steps in px: the app's `Space`, extended for the web. */
export const SPACE = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 160] as const

/** Corner radii in px. Only objects have corners; fields and paper have none. */
export const RADIUS = { photo: 22, sheet: 28, widget: 22, label: 12, pill: 999 } as const

export const tokens = stylex.create({
  root: {
    colorScheme: 'light dark',
    '--lb-hero': { default: IVORY, [DARK]: ULTRAMARINE },
    '--lb-accent': '#103AD5',
    '--lb-accent-text': { default: '#103AD5', [DARK]: '#BDD7FE' },
    '--lb-ink-field': '#102769',
    '--lb-cream': '#FFF8E6',
    '--lb-on-accent': '#FFFFFF',
    '--lb-breakfast': { default: '#E1EDFF', [DARK]: '#142958' },
    '--lb-lunch': { default: '#F5E4CB', [DARK]: '#312D41' },
    '--lb-dinner': { default: '#BDD7FE', [DARK]: '#183679' },
    '--lb-snack': { default: '#D9E1EF', [DARK]: '#192644' },
    '--lb-paper': { default: IVORY, [DARK]: '#081332' },
    '--lb-paper-deep': { default: '#D9E1EF', [DARK]: '#142958' },
    '--lb-card': { default: IVORY, [DARK]: '#142958' },
    '--lb-ink': { default: '#1135AE', [DARK]: '#FFF8E6' },
    '--lb-ink-muted': { default: '#324978', [DARK]: '#D9E1EF' },
    '--lb-edge': { default: '#FFFFFF', [DARK]: '#F3EEE6' },
    '--lb-protein': { default: '#C03B72', [DARK]: '#FFA4C6' },
    '--lb-carbs': { default: '#975900', [DARK]: '#FFCD75' },
    '--lb-fat': { default: '#0C786F', [DARK]: '#75D9DD' },
    '--lb-protein-text': { default: '#962252', [DARK]: '#FFA4C6' },
    '--lb-carbs-text': { default: '#794400', [DARK]: '#FFCD75' },
    '--lb-fat-text': { default: '#005D58', [DARK]: '#75D9DD' },
    '--lb-viewfinder-shade': '#081332',
    '--lb-rule': '2px',
    '--lb-rule-thin': '1px',
    '--lb-body': '"DM Sans", system-ui, sans-serif',
    '--lb-display': '"Bricolage Grotesque", "Arial Rounded MT Bold", system-ui, sans-serif',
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
  accent: { backgroundColor: 'var(--lb-accent)', color: 'var(--lb-cream)' },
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

/** The focus ring: 3px solid, 3px off. Accent on paper, cream on the accent and ink fields. */
export const ring = stylex.create({
  hero: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-ink)',
  },
  paper: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-accent-text)',
  },
  ink: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-cream)',
  },
  accent: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-cream)',
  },
})
