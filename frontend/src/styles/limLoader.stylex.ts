import * as stylex from '@stylexjs/stylex'

/*
 * Lim's loading bar on the stage (chat/LimLoader.tsx). While it is up the scene compiles shaders on
 * the main thread, so every animation here is a CSS keyframe or transition on `transform` or
 * `opacity`, which the compositor keeps playing when the page is busy. Tokens are the `--chat-*` vars.
 */
const DESK = '@media (min-width: 1024px)'
const RM = '@media (prefers-reduced-motion: reduce)'
const DISPLAY = '"Fredoka", "Fredoka Fallback", ui-rounded, "Nunito", system-ui, sans-serif'
const BODY = 'Inter, "Inter Fallback", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'
/** The bar follows the load with a jelly overshoot. */
const FOLLOW = 'cubic-bezier(0.3, 1.35, 0.55, 1)'

const contentIn = stylex.keyframes({
  from: { opacity: 0, transform: 'translateY(12px) scale(0.97)' },
  to: { opacity: 1, transform: 'none' },
})
const fadeIn = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } })
const wobble = stylex.keyframes({
  '0%': { transform: 'scale(1.02, 0.8)' },
  '11%': { transform: 'scale(0.99, 1.12)' },
  '24%': { transform: 'scale(1.01, 0.94)' },
  '37%': { transform: 'scale(1, 1.03)' },
  '50%, 100%': { transform: 'scale(1, 1)' },
})
const bubble = stylex.keyframes({
  '0%': { opacity: 0, transform: 'translate(0, 7px) scale(0.5)' },
  '30%': { opacity: 0.9 },
  '100%': { opacity: 0, transform: 'translate(5px, -9px) scale(1)' },
})
const cheer = stylex.keyframes({
  '0%': { opacity: 1, transform: 'scale(1, 1)' },
  '10%': { transform: 'scale(1.16, 0.88)' },
  '20%': { transform: 'scale(0.95, 1.06)' },
  '30%': { transform: 'scale(1, 1)' },
  '80%': { opacity: 1, transform: 'translateY(0)' },
  '100%': { opacity: 0, transform: 'translateY(-8px)' },
})
const cheerStill = stylex.keyframes({
  '0%, 80%': { opacity: 1 },
  '100%': { opacity: 0 },
})

/** On the stage under Lim's drawing while the live scene loads, then a little cheer when it arrives. */
export const pill = stylex.create({
  root: {
    position: 'absolute',
    zIndex: 2,
    left: 0,
    right: 0,
    marginInline: 'auto',
    width: { default: 'min(250px, calc(100% - 48px))', [DESK]: 'min(300px, calc(100% - 64px))' },
    // Where the stage's caption sits: up in the sky on phones, along the floor on a desk.
    top: { default: '62px', [DESK]: 'auto' },
    bottom: { default: 'auto', [DESK]: '30px' },
    display: 'grid',
    justifyItems: 'center',
    gap: '9px',
    pointerEvents: 'none',
    animationName: { default: contentIn, [RM]: fadeIn },
    animationDuration: '420ms',
    animationTimingFunction: EASE,
    animationFillMode: 'both',
  },
  arrived: {
    animationName: { default: cheer, [RM]: cheerStill },
    animationDuration: '1.8s',
    animationTimingFunction: 'ease-out',
    animationFillMode: 'both',
  },
  // A jelly bar with a slow wobble, so it reads as jelly setting rather than a progress meter.
  track: {
    position: 'relative',
    display: 'block',
    width: '100%',
    height: { default: '18px', [DESK]: '20px' },
    overflow: 'hidden',
    borderRadius: '999px',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--chat-text) 55%, transparent)',
    backgroundColor: 'var(--chat-card)',
    boxShadow: 'inset 0 3px 0 rgba(43, 33, 64, 0.08), 0 10px 22px -16px rgba(43, 33, 64, 0.6)',
    transformOrigin: '50% 100%',
    animationName: { default: wobble, [RM]: 'none' },
    animationDuration: '1.7s',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-out',
  },
  fill: {
    position: 'absolute',
    inset: 0,
    borderRadius: '999px',
    backgroundImage: 'linear-gradient(to bottom, var(--chat-accent-hi), var(--chat-accent) 46%, var(--chat-accent-deep))',
    boxShadow: 'inset 0 -3px 0 rgba(0, 0, 0, 0.1)',
    transitionProperty: { default: 'transform', [RM]: 'none' },
    transitionDuration: '640ms',
    transitionTimingFunction: FOLLOW,
  },
  gloss: {
    position: 'absolute',
    top: '2px',
    left: '9px',
    right: '10px',
    height: '28%',
    borderRadius: '999px',
    backgroundColor: 'rgba(255, 255, 255, 0.6)',
  },
  bubble: {
    position: 'absolute',
    bottom: '3px',
    width: '4px',
    height: '4px',
    borderRadius: '50%',
    backgroundColor: 'rgba(255, 255, 255, 0.75)',
    opacity: 0,
    animationName: { default: bubble, [RM]: 'none' },
    animationDuration: '1.9s',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-out',
  },
  line: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
    paddingBlock: '4px',
    paddingInline: '12px',
    borderRadius: '999px',
    backgroundColor: 'color-mix(in srgb, var(--chat-card) 80%, transparent)',
    color: 'var(--chat-text)',
    fontFamily: DISPLAY,
    fontWeight: 500,
    fontSize: { default: '13.5px', [DESK]: '15px' },
    whiteSpace: 'nowrap',
  },
  percent: { fontFamily: BODY, fontWeight: 600, fontSize: '12.5px', fontVariantNumeric: 'tabular-nums', color: 'var(--chat-mid)' },
})

/** The stage's caption comes back only once the arrival cheer has faded. */
export const captionAfterCheer = stylex.create({ late: { transitionDelay: '1.8s' } })
