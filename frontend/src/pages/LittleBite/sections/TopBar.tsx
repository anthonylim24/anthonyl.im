import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag } from '../foundation/Buttons'
import { APP_STORE_URL, SECTION_IDS, TOP_BAR } from '../foundation/content'
import { useLbMotion } from '../foundation/motion'
import { frame } from '../foundation/tokens.stylex'

/*
 * The app's own behaviour (direction 3.0): once a page's field has scrolled away, a bar of the
 * field's colour prints the name small. It is fixed, so it takes no room and moves nothing.
 * While the hero's field is in the viewport the bar is off the page and `visibility: hidden`,
 * which keeps its link out of the tab order and away from assistive tech.
 */

/** The hero's tomato field: the bar is hidden while any of it is in view. */
const HERO_FIELD = `#${SECTION_IDS.hero} [data-field]`

function useHeroFieldGone(): boolean {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const field = document.querySelector(HERO_FIELD)
    if (!field || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setGone(!entry.isIntersecting)
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [])
  return gone
}

export function TopBar() {
  const shown = useHeroFieldGone()
  const { spring } = useLbMotion()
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
        <FieldTag href={APP_STORE_URL ?? TOP_BAR.pillHref} on="tomato" small>
          {APP_STORE_URL === null ? TOP_BAR.pill : TOP_BAR.pillLive}
        </FieldTag>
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
})
