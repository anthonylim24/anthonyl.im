import { Suspense, useEffect, type CSSProperties } from 'react'
import { MotionConfig } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { useFavicon } from '@/hooks/useFavicon'
import { lazyRetry } from '@/lib/lazyRetry'
import { LITTLEBITE_ROUTE_METADATA } from '@/lib/routeMetadata'
import { syncThemeColor } from '@/lib/themeColor'
import { lbAsset } from './foundation/stickers'
import { HERO_COLORS, tokens } from './foundation/tokens.stylex'
import { Wave } from './foundation/Wave'
import { Hero } from './sections/Hero/Hero'
import { TopBar } from './sections/TopBar'

const LittleBiteBelowFold = lazyRetry(() => import('./LittleBiteBelowFold'))

/*
 * The site's global sheet sets an unlayered `* { border-color }` and `:focus-visible { outline }`,
 * which beat every layered StyleX rule. Hand both back to this world's own layer, as the lab and
 * Trips do in index.css. (Hoisted to <head> by React; it could live in index.css instead.)
 */
const LAYER_FIX = `
.littlebite, .littlebite * { border-color: revert-layer; }
.littlebite :focus-visible { outline: revert-layer; outline-offset: revert-layer; }
.littlebite ::selection { background: #BDD7FE; color: #081332; }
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
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => syncThemeColor(scheme.matches ? 'dark' : 'light', HERO_COLORS)
    sync()
    scheme.addEventListener('change', sync)
    return () => scheme.removeEventListener('change', sync)
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <style href="littlebite-layer" precedence="littlebite">
        {LAYER_FIX}
      </style>
      <div {...sx(tokens.root, styles.root, 'littlebite')} style={TILES} data-world="littlebite">
        <TopBar />
        <main>
          <Hero />
          <div {...sx(styles.join)}><Wave from="hero" to="breakfast" /></div>
          <Suspense fallback={<div id="scan" aria-hidden="true" />}>
            <LittleBiteBelowFold />
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  )
}

const styles = stylex.create({
  join: { marginTop: 'clamp(-112px, -7vw, -42px)' },
  root: {
    position: 'relative',
    minHeight: '100svh',
    // `clip`, never `hidden`: a scrolling ancestor would silently break the sticky stages.
    overflowX: 'clip',
    fontFamily: 'var(--lb-body)',
    fontSize: '17px',
    fontWeight: 500,
    paddingTop: 'clamp(8px, 2svh, 24px)',
    backgroundColor: 'var(--lb-hero)',
    color: 'var(--lb-ink)',
    lineHeight: 1.5,
    fontSynthesis: 'none',
    WebkitFontSmoothing: 'antialiased',
    MozOsxFontSmoothing: 'grayscale',
    textRendering: 'optimizeLegibility',
    WebkitTextSizeAdjust: '100%',
  },
})
