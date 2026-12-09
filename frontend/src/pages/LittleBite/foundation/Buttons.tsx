import { useEffect, useState, type AriaAttributes, type MouseEventHandler, type ReactNode, type Ref } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { springs, useLbMotion } from './motion'
import { ring } from './tokens.stylex'
import { text } from './type.stylex'

/*
 * Chrome is flat and level (the app's Design.md, "Buttons"): no die-cut edge, no second outline,
 * no shadow, no tilt. Every control is at least 44px tall and shows the page's focus ring.
 * With `href` a control is a link (a route through the router, a hash or an address natively);
 * without it, a <button type="button">.
 */

export interface ButtonOrLinkProps extends AriaAttributes {
  children: ReactNode
  /** Makes it a link. '/…' goes through the router; '#…' and addresses stay native. */
  href?: string
  onClick?: MouseEventHandler<HTMLElement>
  onPointerEnter?: () => void
  onPointerLeave?: () => void
  onFocus?: () => void
  onBlur?: () => void
  disabled?: boolean
  /** The ground it is printed on, for its colours and its focus ring. */
  on?: 'tomato' | 'ink' | 'paper'
  /** A 32px face inside the 44px hit area (the top bar's pill). */
  small?: boolean
  id?: string
  ref?: Ref<HTMLElement>
}

type Look = Parameters<typeof sx>[0]

function Control({
  look,
  children,
  href,
  disabled,
  ref,
  ...props
}: ButtonOrLinkProps & { look: Look }) {
  // `on` and `small` chose the look; they are not attributes.
  const { on, small, ...rest } = props
  void on
  void small
  if (href !== undefined && !disabled) {
    if (href.startsWith('/')) {
      return (
        <Link to={href} ref={ref as Ref<HTMLAnchorElement>} {...sx(look)} {...rest}>
          {children}
        </Link>
      )
    }
    const external = /^https?:/.test(href)
    return (
      <a
        href={href}
        ref={ref as Ref<HTMLAnchorElement>}
        {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
        {...sx(look)}
        {...rest}
      >
        {children}
      </a>
    )
  }
  return (
    <button type="button" ref={ref as Ref<HTMLButtonElement>} disabled={disabled} {...sx(look)} {...rest}>
      {children}
    </button>
  )
}

const ringFor = (on: ButtonOrLinkProps['on'], fallback: 'tomato' | 'paper') => ring[on ?? fallback]

/** An action on a field: a cream pill with ink words. */
export function FieldTag(props: ButtonOrLinkProps) {
  return (
    <Control
      {...props}
      look={[text.label, styles.base, styles.pill, styles.fieldTag, props.small && styles.small, ringFor(props.on, 'tomato')]}
    />
  )
}

/** The primary button on paper: a flat tomato block with white words. Pressed, it darkens and sinks a little. */
export function StickerButton(props: ButtonOrLinkProps) {
  return <Control {...props} look={[text.label, styles.base, styles.block, styles.sticker, ringFor(props.on, 'paper')]} />
}

/** The second button: its words inside one 1.5px rule. Ink on paper, cream on a field. */
export function Stamp(props: ButtonOrLinkProps) {
  const field = props.on === 'tomato' || props.on === 'ink'
  return (
    <Control
      {...props}
      look={[text.label, styles.base, styles.block, styles.stamp, field && styles.stampOnField, ringFor(props.on, 'paper')]}
    />
  )
}

/**
 * A slab of ink at the foot of the viewport, level, with one message. It is always mounted (the
 * live region must exist before its message does): pass `null` for no toast. It appears held
 * just off the page, turned 2 degrees and 3 percent over size over its shadow, and half a second
 * later is pressed on level. Under reduced motion it is down from its first frame, with a fade.
 */
export function Toast({ message }: { message: string | null }) {
  const { reduced } = useLbMotion()
  // The message that has been pressed on; a new message starts held again.
  const [pressed, setPressed] = useState<string | null>(null)

  useEffect(() => {
    if (message === null) return
    const timer = setTimeout(() => setPressed(message), 500)
    return () => {
      clearTimeout(timer)
      setPressed(null)
    }
  }, [message])

  const down = reduced || pressed === message
  return (
    <div {...sx(styles.toastRegion)} role="status" aria-live="polite" aria-atomic="true">
      {message !== null && (
        <motion.div
          key={message}
          {...sx(styles.toast)}
          initial={reduced ? { opacity: 0 } : { opacity: 1, rotate: -2, scale: 1.03 }}
          animate={down ? { opacity: 1, rotate: 0, scale: 1 } : { opacity: 1, rotate: -2, scale: 1.03 }}
          transition={reduced ? { duration: 0.3, ease: 'easeInOut' } : springs.snappy}
        >
          <motion.span
            {...sx(styles.toastShade)}
            aria-hidden="true"
            initial={false}
            animate={{ opacity: down ? 0 : 0.22 }}
            transition={reduced ? { duration: 0 } : springs.snappy}
          />
          <span {...sx(text.label, styles.toastSlab)}>{message}</span>
        </motion.div>
      )}
    </div>
  )
}

const styles = stylex.create({
  base: {
    position: 'relative',
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '44px',
    minWidth: '44px',
    margin: 0,
    borderWidth: 0,
    textDecorationLine: 'none',
    textAlign: 'center',
    cursor: { default: 'pointer', ':disabled': 'default' },
    userSelect: 'none',
    WebkitTapHighlightColor: 'transparent',
    touchAction: 'manipulation',
    appearance: 'none',
    // Pressed, a control sinks a little. One frame, no travel to animate.
    transform: { default: 'none', ':active': 'translateY(1px)', ':disabled': 'none' },
  },
  pill: {
    borderRadius: '999px',
    paddingInline: '20px',
    paddingBlock: '10px',
  },
  block: {
    borderRadius: '14px',
    paddingInline: '20px',
    paddingBlock: '10px',
  },
  fieldTag: {
    backgroundColor: { default: 'var(--lb-cream)', ':active': '#F1E4CB' },
    color: '#17130F',
    opacity: { default: 1, ':disabled': 0.5 },
  },
  small: {
    minHeight: '32px',
    paddingInline: '14px',
    paddingBlock: '4px',
    // The face is 32px; the touch target is still 44px.
    '::after': {
      content: '""',
      position: 'absolute',
      insetInline: 0,
      insetBlock: '-6px',
    },
  },
  sticker: {
    backgroundColor: { default: 'var(--lb-tomato)', ':active': 'var(--lb-tomato-deep)', ':disabled': 'var(--lb-tomato)' },
    color: 'var(--lb-on-tomato)',
    opacity: { default: 1, ':disabled': 0.5 },
  },
  stamp: {
    backgroundColor: 'transparent',
    color: 'var(--lb-ink)',
    borderWidth: 'var(--lb-rule)',
    borderStyle: 'solid',
    borderColor: 'currentColor',
    opacity: { default: 1, ':active': 0.7, ':disabled': 0.38 },
  },
  stampOnField: {
    color: 'var(--lb-cream)',
  },
  toastRegion: {
    position: 'fixed',
    insetInline: 0,
    bottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
    zIndex: 40,
    display: 'flex',
    justifyContent: 'center',
    paddingInline: 'var(--lb-margin, 20px)',
    pointerEvents: 'none',
  },
  toast: {
    position: 'relative',
    maxWidth: '100%',
  },
  toastShade: {
    position: 'absolute',
    inset: 0,
    borderRadius: '14px',
    backgroundColor: '#0E0D0C',
    // The held shadow: the slab's own shape, set down and to the side. A flat layer, never a blur.
    transform: 'translate(3px, 9px)',
    opacity: 0,
  },
  toastSlab: {
    position: 'relative',
    display: 'block',
    boxSizing: 'border-box',
    minHeight: '48px',
    paddingInline: '20px',
    paddingBlock: '14px',
    borderRadius: '14px',
    backgroundColor: { default: '#1C1A17', '@media (prefers-color-scheme: dark)': '#F7F2EA' },
    color: { default: '#F2EBDD', '@media (prefers-color-scheme: dark)': '#161311' },
    textAlign: 'center',
  },
})
