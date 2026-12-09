import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { APP_STORE_URL, SECTION_IDS, TOP_BAR } from '../foundation/content'
import { beats, useLbMotion } from '../foundation/motion'
import { frame } from '../foundation/tokens.stylex'
import { text } from '../foundation/type.stylex'

/*
 * The app's own behaviour (direction 3.0): once a page's field has scrolled away, a bar of the
 * field's colour prints the name small. It is fixed, so it takes no room and moves nothing.
 * While the hero's field is in the viewport the bar is off the page and `visibility: hidden`,
 * which keeps its link out of the tab order and away from assistive tech.
 *
 * The pill is a 32px cream face inside a 44px link (direction 3.0): the link is the target, so the
 * box a finger, a pointer or an audit measures is the full 44px, and the focus ring sits 3px off
 * the face, inside the link's own edge. While the closing section (where the pill leads, and which
 * says the same thing large) is in view, the pill fades out to `visibility: hidden`; its box stays,
 * so nothing in the bar moves.
 */

/** The hero's tomato field: the bar is hidden while any of it is in view. */
const HERO_FIELD = `#${SECTION_IDS.hero} [data-field]`
/** The closing section: the pill is hidden while any of it is in view. */
const CLOSING = `#${SECTION_IDS.closing}`

/** Whether the element `selector` finds is in the viewport; `initial` until the observer says. */
function useInView(selector: string, initial: boolean): boolean {
  const [inView, setInView] = useState(initial)
  useEffect(() => {
    const el = document.querySelector(selector)
    if (!el || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setInView(entry.isIntersecting)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [selector])
  return inView
}

export function TopBar() {
  const shown = !useInView(HERO_FIELD, true)
  const atClosing = useInView(CLOSING, false)
  const { reduced, spring } = useLbMotion()
  return (
    <motion.nav
      {...sx(styles.bar)}
      aria-label={TOP_BAR.name}
      // Hidden until the observer says otherwise; under reduced motion it is simply there or not.
      initial={false}
      animate={shown ? { y: '0%', visibility: 'visible' } : { y: '-100%', transitionEnd: { visibility: 'hidden' } }}
      transition={spring('snappy')}
      data-shown={shown}
    >
      <div {...sx(frame.container, styles.row)}>
        <p {...sx(styles.name)}>{TOP_BAR.name}</p>
        <motion.a
          href={APP_STORE_URL ?? TOP_BAR.pillHref}
          {...(APP_STORE_URL === null ? {} : { target: '_blank', rel: 'noreferrer' })}
          {...sx(styles.pill)}
          // A fade, or under reduced motion a swap.
          initial={false}
          animate={atClosing ? { opacity: 0, transitionEnd: { visibility: 'hidden' } } : { opacity: 1, visibility: 'visible' }}
          transition={reduced ? { duration: 0 } : beats.fade}
          data-hidden={atClosing}
        >
          <span {...sx(text.label, styles.face)}>{APP_STORE_URL === null ? TOP_BAR.pill : TOP_BAR.pillLive}</span>
        </motion.a>
      </div>
    </motion.nav>
  )
}

const styles = stylex.create({
  bar: {
    position: 'fixed',
    top: 0,
    insetInline: 0,
    zIndex: 30,
    boxSizing: 'border-box',
    height: 'calc(56px + env(safe-area-inset-top, 0px))',
    paddingTop: 'env(safe-area-inset-top, 0px)',
    backgroundColor: 'var(--lb-tomato)',
    color: 'var(--lb-cream)',
    // Before its first frame of script: off the page and out of the tab order.
    visibility: 'hidden',
    transform: 'translateY(-100%)',
  },
  row: {
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: '16px',
  },
  name: {
    margin: 0,
    fontFamily: 'var(--lb-serif)',
    fontOpticalSizing: 'auto',
    fontSynthesis: 'none',
    fontSize: '20px',
    fontWeight: 700,
    letterSpacing: '-0.015em',
    lineHeight: 1,
    whiteSpace: 'nowrap',
    color: 'var(--lb-cream)',
  },
  // The target: 44px tall, 6px round the face on every side, and the ring drawn just inside it.
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    height: '44px',
    minWidth: '44px',
    padding: '6px',
    marginInlineEnd: '-6px',
    borderRadius: '999px',
    textDecorationLine: 'none',
    WebkitTapHighlightColor: 'transparent',
    touchAction: 'manipulation',
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    outlineWidth: '3px',
    outlineOffset: '-3px',
    outlineColor: 'var(--lb-cream)',
  },
  face: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '32px',
    paddingInline: '14px',
    borderRadius: '999px',
    backgroundColor: 'var(--lb-cream)',
    color: '#17130F',
    whiteSpace: 'nowrap',
    // Pressed, it sinks a little. One frame, no travel to animate.
    transform: { default: 'none', ':active': 'translateY(1px)' },
  },
})
