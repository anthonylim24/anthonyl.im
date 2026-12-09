import type { ReactNode } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'

/**
 * A flat ink bezel for a simulator screenshot: 44px outer corners, no notch detail, the
 * proportions of an iPhone screen (390 / 844), explicit size. Level, with no shadow.
 */
export function PhoneFrame({
  width,
  children,
  label,
}: {
  /** CSS width of the frame; the height follows 390 / 844. A number is px. */
  width: number | string
  children: ReactNode
  /** Names the frame for assistive tech; without it the frame is presentation. */
  label?: string
}) {
  return (
    <div
      {...sx(styles.frame)}
      style={{ width: typeof width === 'number' ? `${width}px` : width }}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      <div {...sx(styles.screen)}>{children}</div>
    </div>
  )
}

const styles = stylex.create({
  frame: {
    boxSizing: 'border-box',
    flexShrink: 0,
    aspectRatio: '390 / 844',
    padding: '8px',
    borderRadius: '44px',
    backgroundColor: { default: '#17130F', '@media (prefers-color-scheme: dark)': '#3A342E' },
  },
  screen: {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    borderRadius: '36px',
    backgroundColor: 'var(--lb-paper)',
  },
})
