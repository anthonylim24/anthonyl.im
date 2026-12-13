import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'

type Surface = 'hero' | 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'paper' | 'accent' | 'ink-field'

const CURVE = 'M0 64C260 -62 452 162 760 70S1060 4 1200 44'

/** Overlap the join by a pixel so fractional zoom never exposes the page behind it. */
export function Wave({ from, to, flip = false }: { from: Surface; to: Surface; flip?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 100"
      preserveAspectRatio="none"
      {...sx(styles.wave, flip && styles.flip)}
    >
      <rect width="1200" height="100" fill={`var(--lb-${from})`} />
      <path d={`${CURVE}V100H0Z`} fill={`var(--lb-${to})`} />
      <path
        d={CURVE}
        transform="translate(0 9)"
        fill="none"
        stroke={to === 'accent' || to === 'ink-field' ? 'var(--lb-cream)' : 'var(--lb-ink)'}
        strokeOpacity="0.3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

const styles = stylex.create({
  wave: {
    position: 'relative',
    width: '100%',
    height: 'clamp(42px, 7vw, 112px)',
    display: 'block',
    marginBlock: '-1px',
    pointerEvents: 'none',
  },
  flip: { transform: 'scaleX(-1)' },
})
