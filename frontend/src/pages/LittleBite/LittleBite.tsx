import { useEffect, type CSSProperties } from 'react'
import { MotionConfig } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { useFavicon } from '@/hooks/useFavicon'
import { LITTLEBITE_ROUTE_METADATA } from '@/lib/routeMetadata'
import { syncThemeColor } from '@/lib/themeColor'
import { lbAsset } from './foundation/stickers'
import { LB_HEX, ground, tokens } from './foundation/tokens.stylex'
import { Closing } from './sections/Closing/Closing'
import { Features } from './sections/Features/Features'
import { Hero } from './sections/Hero/Hero'
import { PageTurn } from './sections/PageTurn/PageTurn'
import { Privacy } from './sections/Privacy/Privacy'
import { Scan } from './sections/Scan/Scan'
import { StickItOn } from './sections/StickItOn/StickItOn'
import { Streak } from './sections/Streak/Streak'
import { TopBar } from './sections/TopBar'
import { Widgets } from './sections/Widgets/Widgets'

/*
 * The site's global sheet sets an unlayered `* { border-color }` and `:focus-visible { outline }`,
 * which beat every layered StyleX rule. Hand both back to this world's own layer, as the lab and
 * Trips do in index.css. (Hoisted to <head> by React; it could live in index.css instead.)
 */
const LAYER_FIX = `
.littlebite, .littlebite * { border-color: revert-layer; }
.littlebite :focus-visible { outline: revert-layer; outline-offset: revert-layer; }
.littlebite ::selection { background: #D63817; color: #FFFFFF; }
`

// The two paper tiles, through the asset base so a PR preview resolves them.
const TILES = {
  '--lb-tile-light': `url("${lbAsset('paper-light.webp')}")`,
  '--lb-tile-dark': `url("${lbAsset('paper-dark.webp')}")`,
} as CSSProperties

export function LittleBite() {
  useFavicon()
  useEffect(() => {
    // A direct load gets its title from index.html; a move here from another app gets it from this.
    const previous = document.title
    document.title = LITTLEBITE_ROUTE_METADATA.title
    return () => {
      document.title = previous
    }
  }, [])
  useEffect(() => {
    // The browser chrome is the hero's field in both themes: fields are printed, so tomato never changes.
    syncThemeColor('light', { light: LB_HEX.tomato, dark: LB_HEX.tomato })
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <style href="littlebite-layer" precedence="littlebite">
        {LAYER_FIX}
      </style>
      <div {...sx(tokens.root, ground.paper, styles.root, 'littlebite')} style={TILES} data-world="littlebite">
        <TopBar />
        <main>
          <Hero />
          <Scan />
          <Features />
          <StickItOn />
          <Privacy />
          <PageTurn />
          <Widgets />
          <Streak />
          <Closing />
        </main>
      </div>
    </MotionConfig>
  )
}

const styles = stylex.create({
  root: {
    position: 'relative',
    minHeight: '100svh',
    // `clip`, never `hidden`: a scrolling ancestor would silently break the sticky stages.
    overflowX: 'clip',
    fontFamily: 'var(--lb-serif)',
    fontSize: '17px',
    lineHeight: 1.5,
    fontSynthesis: 'none',
    WebkitFontSmoothing: 'antialiased',
    MozOsxFontSmoothing: 'grayscale',
    textRendering: 'optimizeLegibility',
    WebkitTextSizeAdjust: '100%',
  },
})
