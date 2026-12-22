import type { ReactNode } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { SECTION_IDS, type ChapterId } from '../content'
import { panel, text, tokens } from '../tokens.stylex'

const WIDE = '@media (min-width: 960px)'

interface Props {
  id: ChapterId
  title: string
  children: ReactNode
  /** Where the words stand on a wide screen. */
  side?: 'left' | 'right'
  night?: boolean
  /** How many screens it lasts. */
  screens?: 1.6 | 2 | 4
}

/**
 * One stop on the way down the page: a porcelain panel that holds still over the meadow while its part of the story plays.
 * A panel taller than the screen simply scrolls.
 */
export function Chapter({ id, title, children, side = 'left', night = false, screens = 1.6 }: Props) {
  const at = SECTION_IDS[id]
  return (
    <section id={at} data-chapter={id} aria-labelledby={`${at}-title`} {...sx(styles.chapter, lasts[screens], night && tokens.night)}>
      <div {...sx(styles.held, side === 'right' && styles.right)}>
        <div data-panel {...sx(panel.base, styles.panel)}>
          <h2 id={`${at}-title`} {...sx(text.display, text.title)}>
            {title}
          </h2>
          {children}
        </div>
      </div>
    </section>
  )
}

const lasts = stylex.create({
  1.6: { minHeight: '165svh' },
  2: { minHeight: '210svh' },
  4: { minHeight: '420svh' },
})

const styles = stylex.create({
  chapter: { position: 'relative', pointerEvents: 'none' },
  held: {
    position: 'sticky',
    top: 0,
    boxSizing: 'border-box',
    minHeight: '100svh',
    display: 'flex',
    alignItems: { default: 'flex-end', [WIDE]: 'center' },
    justifyContent: { default: 'center', [WIDE]: 'flex-start' },
    paddingInline: { default: '12px', [WIDE]: 'var(--lb-side)' },
    /* Words too tall for a phone run off the bottom, never over the creature. */
    paddingTop: { default: '32svh', [WIDE]: '32px' },
    paddingBottom: { default: '12px', [WIDE]: '32px' },
  },
  right: { justifyContent: { default: 'center', [WIDE]: 'flex-end' } },
  panel: {
    width: '100%',
    maxWidth: { default: '560px', [WIDE]: 'min(42vw, 560px)' },
    display: 'flex',
    flexDirection: 'column',
    gap: { default: '14px', [WIDE]: '22px' },
    padding: { default: '24px 22px', [WIDE]: '40px' },
  },
})
