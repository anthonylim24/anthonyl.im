import { useEffect } from 'react'
import * as stylex from '@stylexjs/stylex'
import { useFavicon } from '@/hooks/useFavicon'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { LITTLEBITE_ROUTE_METADATA } from '@/lib/routeMetadata'
import { syncThemeColor } from '@/lib/themeColor'
import { sx } from '@/styles/merge'
import { isNight } from './hours'
import { Closing } from './sections/Closing'
import { Grow } from './sections/Grow'
import { Hero } from './sections/Hero'
import { InTheApp } from './sections/InTheApp'
import { Meadow } from './sections/Meadow'
import { Photo } from './sections/Photo'
import { Privacy } from './sections/Privacy'
import { Trends } from './sections/Trends'
import { Week } from './sections/Week'
import { tokens } from './tokens.stylex'
import { useShow } from './useShow'

/*
 * The site's global sheet sets an unlayered `* { border-color }`, `:focus-visible { outline }` and button `touch-action`, which
 * beat every layered StyleX rule. Hand them back to this world's own layer, as the lab and Trips do in index.css.
 */
const LAYER_FIX = `
.littlebite, .littlebite * { border-color: revert-layer; }
.littlebite :focus-visible { outline: revert-layer; outline-offset: revert-layer; }
.littlebite button[type] { touch-action: revert-layer; }
.littlebite ::selection { background: #BDD7FE; color: #081332; }
`

const SKY = { light: '#6FB0E8', dark: '#0D1A40' }

export function LittleBite() {
  useFavicon()
  const { show, root, canvas, stage } = useShow(useReducedMotion())
  const night = isNight(show.visitorHour)
  useEffect(() => {
    // A direct load gets its title from index.html; a move here from another app gets it from this.
    const previous = document.title
    document.title = LITTLEBITE_ROUTE_METADATA.title
    return () => {
      document.title = previous
    }
  }, [])
  useEffect(() => syncThemeColor(night ? 'dark' : 'light', SKY), [night])

  return (
    <div ref={root} {...sx(tokens.root, styles.root, 'littlebite')} data-world="littlebite" style={{ backgroundColor: night ? '#14244F' : '#84BFEC' }}>
      <style href="littlebite-layer" precedence="littlebite">
        {LAYER_FIX}
      </style>
      <Meadow show={show} canvas={canvas} stage={stage} />
      <main {...sx(styles.main)}>
        <Hero show={show} />
        <Photo show={show} />
        <Week show={show} />
        <Trends show={show} />
        <Grow show={show} />
        <InTheApp />
        <Privacy />
        <Closing />
      </main>
    </div>
  )
}

const styles = stylex.create({
  root: {
    position: 'relative',
    fontFamily: 'var(--lb-body)',
    fontSize: '1rem',
    fontWeight: 500,
    lineHeight: 1.5,
    fontSynthesis: 'none',
    WebkitFontSmoothing: 'antialiased',
    MozOsxFontSmoothing: 'grayscale',
    WebkitTextSizeAdjust: '100%',
  },
  main: { position: 'relative', pointerEvents: 'none' },
})
