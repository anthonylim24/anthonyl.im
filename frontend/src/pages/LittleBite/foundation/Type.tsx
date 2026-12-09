import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { animate, isMotionValue, useMotionValue, useMotionValueEvent, type MotionValue } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { layout } from '@/styles/common.stylex'
import { useLbMotion } from './motion'
import { frame } from './tokens.stylex'
import { text, tone } from './type.stylex'

/** Figures as the app prints them: `1,483`. */
export function formatFigure(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

/**
 * A whole number that counts to its new value on `smooth` when the value changes. It never counts
 * on mount, and not at all under reduced motion. The digits are written straight to the DOM, so a
 * count re-renders nothing. Give it tabular digits and a reserved width.
 */
export function CountText({
  value,
  format = formatFigure,
}: {
  value: number | MotionValue<number>
  format?: (value: number) => string
}) {
  const { reduced, spring } = useLbMotion()
  const external = isMotionValue(value) ? value : null
  const target = external ? external.get() : (value as number)
  const own = useMotionValue(target)
  const shown = external ?? own
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (external) return
    if (reduced) {
      own.set(target)
      return
    }
    const controls = animate(own, target, spring('smooth'))
    return () => controls.stop()
  }, [external, own, target, reduced, spring])

  useMotionValueEvent(shown, 'change', (latest) => {
    // Write into React's own text node, so a later render still owns it.
    const node = ref.current?.firstChild
    if (node) node.nodeValue = format(latest)
  })

  // The first render prints the value it has now; later values arrive through the event above.
  return (
    <span ref={ref}>{format(shown.get())}</span>
  )
}

/** Small capitals over a setting. White on tomato, cream on ink, muted ink on paper. */
export function Eyebrow({ children, on = 'paper', id }: { children: ReactNode; on?: 'tomato' | 'ink' | 'paper'; id?: string }) {
  return (
    <p id={id} {...sx(text.eyebrow, on === 'tomato' ? tone.onTomato : on === 'ink' ? tone.cream : tone.muted)}>
      {children}
    </p>
  )
}

/**
 * The one giant figure: black weight, lining tabular digits, in a box of fixed height and reserved
 * width so neither a font swap nor a count moves anything. Counts on `smooth` when `value`
 * changes; never on mount. Assistive tech reads the final value (or `label`), never the count:
 * there is no live region here, the section decides what to announce.
 */
export function GiantFigure({
  value,
  minCh = 5,
  label,
  size,
}: {
  value: number | MotionValue<number>
  /** Reserved width in `ch` of the figure's own digits. */
  minCh?: number
  /** What assistive tech reads in place of the bare number. */
  label?: string
  /** CSS font-size. Default: clamp(136px, 21vw, 320px). */
  size?: string
}) {
  const style = { ...(size ? { '--lb-giant': size } : {}), '--lb-giant-ch': String(minCh) } as CSSProperties
  const spoken = label ?? (typeof value === 'number' ? formatFigure(value) : undefined)
  return (
    <span {...sx(styles.giantBox)} style={style} data-giant-figure="">
      <span {...sx(text.giant, tone.cream, styles.giant)} aria-hidden={spoken === undefined ? undefined : true}>
        <CountText value={value} />
      </span>
      {spoken !== undefined && <span {...sx(layout.srOnly)}>{spoken}</span>}
    </span>
  )
}

/** A giant word in the display cut ("Soon."), in a box of fixed height. */
export function GiantWord({ children, as = 'p', id, size }: { children: string; as?: 'p' | 'h2' | 'div'; id?: string; size?: string }) {
  const Tag = as
  return (
    <Tag id={id} {...sx(text.giantWord, tone.cream, styles.giantWord)} style={size ? ({ '--lb-giant-word': size } as CSSProperties) : undefined}>
      {children}
    </Tag>
  )
}

/**
 * A section's head: eyebrow (optional), its name at `display`, one figure at the trailing edge,
 * then a 1.5px rule across the content width. Nothing is boxed.
 */
export function SectionHead({
  id,
  eyebrow,
  title,
  figure,
  on = 'paper',
}: {
  /** The id of the h2, for the section's `aria-labelledby`. */
  id?: string
  eyebrow?: string
  title: string
  figure?: string
  on?: 'paper' | 'ink' | 'tomato'
}) {
  const field = on !== 'paper'
  return (
    <div {...sx(styles.head)}>
      {eyebrow && <Eyebrow on={on}>{eyebrow}</Eyebrow>}
      <div {...sx(styles.headRow)}>
        <h2 id={id} {...sx(text.display, field ? tone.cream : tone.ink, styles.headTitle)}>
          {title}
        </h2>
        {figure && <p {...sx(text.figureLarge, field ? tone.cream : tone.ink, styles.headFigure)}>{figure}</p>}
      </div>
      <div {...sx(frame.rule, field && frame.ruleOnField)} role="presentation" />
    </div>
  )
}

/** A row of type over a rule: a title, one line of detail, and an optional trailing mark. */
export function RuleRow({
  title,
  detail,
  trailing,
  on = 'paper',
  as = 'div',
}: {
  title: string
  detail: string
  trailing?: ReactNode
  on?: 'paper' | 'ink'
  as?: 'div' | 'li'
}) {
  const Tag = as
  const field = on === 'ink'
  return (
    <Tag {...sx(styles.row)}>
      <div {...sx(styles.rowBody)}>
        <div {...sx(styles.rowText)}>
          <h3 {...sx(text.title, field ? tone.cream : tone.ink)}>{title}</h3>
          <p {...sx(text.body, field ? tone.creamSoft : tone.muted)}>{detail}</p>
        </div>
        {trailing != null && <div {...sx(styles.rowTrailing)}>{trailing}</div>}
      </div>
      <div {...sx(frame.rule, field && frame.ruleOnField)} role="presentation" />
    </Tag>
  )
}

const styles = stylex.create({
  giantBox: {
    position: 'relative',
    display: 'block',
    // font-size x line-height x one line: a font swap changes glyphs, never this box.
    height: 'calc(var(--lb-giant, clamp(136px, 21vw, 320px)) * 0.8)',
    overflow: 'visible',
  },
  giant: {
    display: 'block',
    minWidth: 'calc(var(--lb-giant-ch, 5) * 1ch)',
    width: 'max-content',
    whiteSpace: 'nowrap',
    textAlign: 'start',
  },
  giantWord: {
    display: 'block',
    height: 'calc(var(--lb-giant-word, clamp(96px, 15vw, 240px)) * 0.84)',
    overflow: 'visible',
    whiteSpace: 'nowrap',
  },
  head: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  headRow: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    columnGap: '24px',
    rowGap: '8px',
    flexWrap: 'wrap',
    paddingBottom: '8px',
  },
  headTitle: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '12em',
    maxWidth: '16em',
  },
  headFigure: {
    flexShrink: 0,
    paddingBottom: '0.12em',
    whiteSpace: 'nowrap',
  },
  row: {
    display: 'flex',
    flexDirection: 'column',
    listStyleType: 'none',
  },
  rowBody: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '16px 24px',
    flexWrap: 'wrap',
    paddingBlock: '24px',
  },
  rowText: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '16em',
  },
  rowTrailing: {
    flexShrink: 0,
  },
})
