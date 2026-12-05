import * as stylex from '@stylexjs/stylex'
const DARK = ':is(.dark) &'

/** Auto-migrated from Tailwind — ThemeToggle */
export const themeToggle = stylex.create({
  scd3f3ccd: {
    height: '1rem',
    width: '1rem',
  },
  button: {
    display: 'inline-flex',
    height: '2.75rem',
    width: '2.75rem',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '9999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(214, 211, 209, 0.7)',
    backgroundColor: '#fafaf9',
    color: '#44403c',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: '150ms',
    ':hover': {
      borderColor: '#fda4af',
      color: '#be123c',
      [DARK]: {
        borderColor: '#be123c',
        color: '#fecdd3',
      },
    },
    ':focus-visible': {
      outlineWidth: '2px',
      outlineStyle: 'solid',
      outlineOffset: '2px',
      outlineColor: 'rgba(244, 63, 94, 0.6)',
    },
    [DARK]: {
      borderColor: '#44403c',
      backgroundColor: '#1c1917',
      color: '#d6d3d1',
    },
  },
})
