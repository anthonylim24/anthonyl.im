import * as stylex from '@stylexjs/stylex'

// Sorbet on the journal's warm stock. The shell reads the same lilac for
// the browser chrome, while day sheets and actions share the camera violet.
const DARK = '@media (prefers-color-scheme: dark)'
export const LILAC = '#E3DBFF'

/** Spacing steps in px: the app's `Space`, extended for the web. */
export const SPACE = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 160] as const

/** Corner radii in px. Only objects have corners; fields and paper have none. */
export const RADIUS = { photo: 22, sheet: 28, widget: 22, label: 12, pill: 999 } as const

export const tokens = stylex.create({
  root: {
    colorScheme: 'light dark',
    '--lb-lilac': LILAC,
    '--lb-accent': '#6843B2',
    '--lb-violet-text': { default: '#6037A2', [DARK]: '#CCB6FF' },
    '--lb-ink-field': '#432778',
    '--lb-cream': '#FFFAEF',
    '--lb-on-violet': '#FFFFFF',
    '--lb-custard': { default: '#FFF4D4', [DARK]: '#432F24' },
    '--lb-peach': { default: '#FFD8CE', [DARK]: '#482D3B' },
    '--lb-mint': { default: '#BCF1DA', [DARK]: '#193838' },
    '--lb-sky': { default: '#CEE6FF', [DARK]: '#272F4A' },
    '--lb-paper': { default: '#FFFAEF', [DARK]: '#211830' },
    '--lb-paper-deep': { default: '#E3DBFF', [DARK]: '#312246' },
    '--lb-card': { default: '#FFFAEF', [DARK]: '#39294F' },
    '--lb-ink': { default: '#432778', [DARK]: '#FFFAEF' },
    '--lb-ink-muted': { default: '#604D77', [DARK]: '#E3DBFF' },
    '--lb-edge': { default: '#FFFFFF', [DARK]: '#F3EEE6' },
    '--lb-protein': { default: '#B7576C', [DARK]: '#D07C8C' },
    '--lb-carbs': { default: '#AC7C26', [DARK]: '#BF9752' },
    '--lb-fat': { default: '#3C878F', [DARK]: '#61A6A9' },
    '--lb-protein-text': { default: '#973750', [DARK]: '#D07C8C' },
    '--lb-carbs-text': { default: '#835A0E', [DARK]: '#BF9752' },
    '--lb-fat-text': { default: '#186974', [DARK]: '#61A6A9' },
    '--lb-camera': '#0E0D0C',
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
  violet: { backgroundColor: 'var(--lb-accent)', color: 'var(--lb-cream)' },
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

/** The focus ring: 3px solid, 3px off. Violet on paper, cream on the violet and ink fields. */
export const ring = stylex.create({
  lilac: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-ink-field)',
  },
  paper: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-violet-text)',
  },
  ink: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-cream)',
  },
  violet: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-cream)',
  },
})
