import type { ReactNode, Ref } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { frame } from './tokens.stylex'

/*
 * A field is printed flat: one solid color, hard straight edges, edge to edge, no tooth.
 * Accent means today / go. Ink means a day gone by, or nothing about time.
 * Its content keeps the page margins; `edge` children stand centered on its lower edge,
 * half on the field and half on whatever follows (the field reserves no room for that half).
 */

export interface FieldProps {
  tone: 'accent' | 'ink'
  as?: 'header' | 'section' | 'div'
  /** CSS min-height of the field, e.g. 'max(78svh, 600px)'. */
  minHeight?: string
  children: ReactNode
  /** Positioned centered on the field's lower edge (stickers that cross it). */
  edge?: ReactNode
  /** Leave the children unwrapped: no content box, no margins. */
  bare?: boolean
  id?: string
  'aria-labelledby'?: string
  'aria-label'?: string
  ref?: Ref<HTMLElement>
}

export function Field({ tone, as = 'div', minHeight, children, edge, bare = false, ref, ...rest }: FieldProps) {
  const Tag = as
  return (
    <Tag
      ref={ref as Ref<HTMLDivElement>}
      {...sx(styles.field, tone === 'accent' ? styles.accent : styles.ink)}
      style={minHeight ? { minHeight } : undefined}
      data-field={tone}
      {...rest}
    >
      {bare ? children : <div {...sx(frame.container, styles.content)}>{children}</div>}
      {edge != null && (
        <div {...sx(styles.edge)}>
          <div {...sx(frame.container, styles.edgeRow)}>{edge}</div>
        </div>
      )}
    </Tag>
  )
}

const styles = stylex.create({
  field: {
    position: 'relative',
    boxSizing: 'border-box',
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    color: 'var(--lb-cream)',
  },
  accent: { backgroundColor: 'var(--lb-accent)' },
  ink: { backgroundColor: 'var(--lb-ink-field)', '--lb-ghost-ink': '#FFF8E6' },
  content: {
    position: 'relative',
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
  },
  edge: {
    position: 'absolute',
    insetInline: 0,
    bottom: 0,
    height: 0,
    zIndex: 1,
  },
  edgeRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: 0,
  },
})
