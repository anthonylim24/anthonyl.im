import * as stylex from '@stylexjs/stylex'

const DARK = '@media (prefers-color-scheme: dark)'
const WIDE = '@media (min-width: 960px)'
/* A phone on its side: too short for words under the creature, so they stand beside it. The same shape as `SIDEWAYS` in chapters.ts. */
const SIDE = '@media (min-width: 560px) and (max-width: 959.98px) and (max-height: 500px)'
const CALM = '@media (prefers-reduced-motion: reduce)'

const DAY_PANEL = { paper: '#FFFBF0', deep: '#E4EDFB', ink: '#10243F', soft: '#42536D', link: '#103AD5', rule: '#D9E1EF' }
const NIGHT_PANEL = { paper: '#0C1A3D', deep: '#1B2E60', ink: '#FFF8EA', soft: '#C3CEE6', link: '#BDD7FE', rule: '#2B3F75' }

/** Porcelain by day, deep navy where the meadow is dark or the visitor's system is. */
export const tokens = stylex.create({
  root: {
    colorScheme: 'light dark',
    '--lb-paper': { default: DAY_PANEL.paper, [DARK]: NIGHT_PANEL.paper },
    '--lb-deep': { default: DAY_PANEL.deep, [DARK]: NIGHT_PANEL.deep },
    '--lb-ink': { default: DAY_PANEL.ink, [DARK]: NIGHT_PANEL.ink },
    '--lb-soft': { default: DAY_PANEL.soft, [DARK]: NIGHT_PANEL.soft },
    '--lb-link': { default: DAY_PANEL.link, [DARK]: NIGHT_PANEL.link },
    '--lb-rule': { default: DAY_PANEL.rule, [DARK]: NIGHT_PANEL.rule },
    '--lb-accent': '#103AD5',
    '--lb-body': '"DM Sans", system-ui, sans-serif',
    '--lb-display': '"Bricolage Grotesque", "Arial Rounded MT Bold", system-ui, sans-serif',
    '--lb-side': { default: '16px', '@media (min-width: 600px)': '24px', [WIDE]: 'clamp(32px, 5vw, 88px)', [SIDE]: 'max(20px, env(safe-area-inset-left), env(safe-area-inset-right))' },
  },
  night: {
    '--lb-paper': NIGHT_PANEL.paper,
    '--lb-deep': NIGHT_PANEL.deep,
    '--lb-ink': NIGHT_PANEL.ink,
    '--lb-soft': NIGHT_PANEL.soft,
    '--lb-link': NIGHT_PANEL.link,
    '--lb-rule': NIGHT_PANEL.rule,
  },
})

/** A ring that shows on any ground: ink inside, porcelain outside. */
export const ring = stylex.create({
  base: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: 'var(--lb-link)',
    boxShadow: { default: null, ':focus-visible': '0 0 0 3px var(--lb-paper)' },
  },
  sky: {
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineColor: '#103AD5',
    boxShadow: { default: null, ':focus-visible': '0 0 0 3px #FFFBF0, 0 0 0 9px #FFFBF0' },
  },
})

export const text = stylex.create({
  display: {
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontVariationSettings: '"wdth" 100',
    letterSpacing: '-0.035em',
    lineHeight: 0.98,
    textWrap: 'balance',
    margin: 0,
  },
  title: { fontSize: { default: 'clamp(1.75rem, 7.6vw, 2.25rem)', [WIDE]: 'clamp(2.5rem, 3.6vw, 3.5rem)', [SIDE]: 'clamp(1.5rem, 3.6vw, 1.875rem)' } },
  body: { margin: 0, fontSize: { default: '1rem', [WIDE]: '1.125rem' }, lineHeight: 1.5, color: 'var(--lb-soft)', textWrap: 'pretty' },
  fine: { margin: 0, fontSize: '0.875rem', lineHeight: 1.45, color: 'var(--lb-soft)', textWrap: 'pretty' },
  strong: { fontWeight: 700, color: 'var(--lb-ink)' },
})

export const button = stylex.create({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    minHeight: '52px',
    paddingInline: '28px',
    borderRadius: '999px',
    borderWidth: 0,
    fontFamily: 'var(--lb-display)',
    fontWeight: 800,
    fontSize: '1.125rem',
    letterSpacing: '-0.015em',
    textDecorationLine: 'none',
    cursor: { default: 'pointer', ':disabled': 'default' },
    transitionProperty: 'transform, background-color',
    transitionDuration: { default: '180ms', [CALM]: '0ms' },
    transitionTimingFunction: 'cubic-bezier(.3, 1.6, .5, 1)',
    transform: { default: null, ':active:not(:disabled)': 'scale(.96)' },
    WebkitTapHighlightColor: 'transparent',
  },
  main: { backgroundColor: { default: 'var(--lb-accent)', ':hover:not(:disabled)': '#0C2FB4' }, color: '#FFFFFF' },
  soft: { backgroundColor: { default: 'var(--lb-deep)', ':hover:not(:disabled)': 'var(--lb-rule)' }, color: 'var(--lb-ink)' },
})

export const panel = stylex.create({
  base: {
    pointerEvents: 'auto',
    boxSizing: 'border-box',
    backgroundColor: 'var(--lb-paper)',
    color: 'var(--lb-ink)',
    borderRadius: { default: '32px', [WIDE]: '40px' },
    boxShadow: '0 18px 50px -12px rgba(8, 19, 50, .34)',
    overflowWrap: 'anywhere',
  },
})
