import * as stylex from '@stylexjs/stylex'
import { isMotionValue, motion, useMotionValue, useMotionValueEvent, useTransform, type MotionValue } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import { sx } from '@/styles/merge'

import {
  FLAP_OVERLAP,
  cssAngle,
  foldMatrix,
  foldShape,
  polygonCss,
  shadeLengthFor,
  type Corner,
} from './foldGeometry'

/*
 * The one fold primitive (direction 4.3): a sticker's corner peeling, or a page
 * turning. Three layers share one box:
 *
 *   front  the children, clipped to the part still stuck
 *   shade  the shadow the flap casts on the stuck part (a gradient, never a blur)
 *   flap   the lifted part seen from behind: a flat backing colour, mirrored
 *          across the fold line, shaded where it curls
 *
 * Everything is driven by `depth` (and `angle`) through `useTransform`, so a
 * frame costs a few short strings and no React render. Nothing is measured:
 * the box is `width × height` as given. At depth 0 only the children are in the
 * tree, unclipped.
 *
 * The box must hold everything the children paint (a sticker's padded file,
 * not its die-cut bounds), because the clip is the box. `mask` is stretched to
 * the box and gives the flap and the shade the sticker's silhouette.
 */

const INK = '23, 19, 15'
const DEFAULT_BACK = '#FBF8F2'
/** How long after the last change the layers keep their `will-change` hint. */
const SETTLE_MS = 180
/** Depth past 1 over which the fully lifted sheet is let go (opacity 1 to 0). */
const GONE = 0.12

type Frame = {
  front: string
  flap: string
  matrix: string
  cast: string
  flapFill: string
  shadeFill: string
}

const REST: Frame = { front: 'none', flap: 'none', matrix: 'none', cast: 'none', flapFill: 'none', shadeFill: 'none' }

const px = (v: number) => `${Math.round(v * 10) / 10}px`

function frame(w: number, h: number, corner: Corner, angle: number, depth: number, back: string): Frame {
  if (!(depth > 0)) return REST
  const shape = foldShape(w, h, corner, angle, depth, FLAP_OVERLAP)
  const { n, span, reach } = shape
  // Along `n`, a CSS gradient line over the box is `span` long and the fold
  // line crosses it at `span − reach`; along `−n` it crosses at `reach`.
  const out = cssAngle(n)
  const back0 = cssAngle([-n[0], -n[1]])
  const f = span - reach
  // The curl: a thin dark crease where the sheet leaves the page, a fine
  // highlight on the crown of the bend, then shade thinning to clean backing.
  const curl = Math.min(Math.max(reach * 0.35, 12), 150)
  const crown = Math.min(Math.max(reach * 0.02, 1.5), 3.5)
  const flapFill = [
    `linear-gradient(${out}deg, rgba(255,255,255,0) ${px(f + crown - 1)}, rgba(255,255,255,0.7) ${px(f + crown)}, rgba(255,255,255,0.7) ${px(f + crown + 1)}, rgba(255,255,255,0) ${px(f + crown + 2.5)})`,
    `linear-gradient(${out}deg, rgba(${INK},0.2) ${px(f)}, rgba(${INK},0.11) ${px(f + curl * 0.22)}, rgba(${INK},0.04) ${px(f + curl * 0.6)}, rgba(${INK},0) ${px(f + curl)})`,
    `linear-gradient(${back}, ${back})`,
  ].join(', ')
  const len = shadeLengthFor(reach)
  const shadeFill = `linear-gradient(${back0}deg, rgba(${INK},0.24) ${px(reach)}, rgba(${INK},0.09) ${px(reach + len * 0.45)}, rgba(${INK},0) ${px(reach + len)})`
  // The cast shadow is the flap's own shape pushed a little further from the
  // line than the flap lies, so a rim of it shows past the flap's free edges.
  const lift = Math.min(0.16, 7 / Math.max(reach, 1))
  return {
    front: polygonCss(shape.front),
    flap: polygonCss(shape.flap),
    matrix: foldMatrix(shape),
    cast: foldMatrix(shape, 2 + lift),
    flapFill,
    shadeFill,
  }
}

export function Fold(props: {
  width: number
  height: number
  /** 0..1; may pass 1 (about 1.15) to turn a whole page away. */
  depth: MotionValue<number>
  /** Degrees of the fold normal from horizontal. Default 45. */
  angle?: MotionValue<number> | number
  corner?: Corner
  /** `url(...)` or a bare address of a silhouette, stretched to the box. Omit for a rectangle. */
  mask?: string
  /** Flap colour. Default `#FBF8F2`. */
  back?: string
  children: ReactNode
}): JSX.Element {
  const { width, height, depth, angle = 45, corner = 'br', mask, back = DEFAULT_BACK, children } = props

  const fixedAngle = useMotionValue(typeof angle === 'number' ? angle : 45)
  useEffect(() => {
    if (typeof angle === 'number') fixedAngle.set(angle)
  }, [angle, fixedAngle])
  const angleValue = isMotionValue(angle) ? angle : fixedAngle

  // One render when the fold opens and one when it closes; none in between.
  const [open, setOpen] = useState(() => depth.get() > 0)
  const frontRef = useRef<HTMLDivElement>(null)
  const layersRef = useRef<HTMLDivElement>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const hint = (on: boolean) => {
    if (frontRef.current) frontRef.current.style.willChange = on ? 'clip-path' : ''
    const layers = layersRef.current?.children
    if (layers) for (const el of layers) (el as HTMLElement).style.willChange = on ? 'clip-path, transform' : ''
  }
  const moved = () => {
    const isOpen = depth.get() > 0
    setOpen(isOpen)
    if (settle.current === undefined) hint(true)
    clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      settle.current = undefined
      hint(false)
    }, SETTLE_MS)
  }
  useMotionValueEvent(depth, 'change', moved)
  useMotionValueEvent(angleValue, 'change', () => {
    if (depth.get() > 0) moved()
  })
  useEffect(() => () => clearTimeout(settle.current), [])
  // The layers mount one render after the first change; give them the hint too.
  useLayoutEffect(() => {
    if (open && settle.current !== undefined) hint(true)
  }, [open])

  const f = useTransform(() => frame(width, height, corner, angleValue.get(), depth.get(), back))
  const front = useTransform(f, (v) => v.front)
  const flap = useTransform(f, (v) => v.flap)
  const matrix = useTransform(f, (v) => v.matrix)
  const cast = useTransform(f, (v) => v.cast)
  const flapFill = useTransform(f, (v) => v.flapFill)
  const shadeFill = useTransform(f, (v) => v.shadeFill)
  // Past depth 1 nothing is stuck and the whole sheet lies mirrored outside its
  // box; it is let go over the next 0.12 of depth, so a turned page is gone.
  const lifted = useTransform(depth, (d) => (d <= 1 ? 1 : Math.max(0, 1 - (d - 1) / GONE)))

  const maskUrl = mask === undefined ? undefined : /^url\(/.test(mask) ? mask : `url("${mask}")`
  const masked = maskUrl === undefined ? undefined : { maskImage: maskUrl, WebkitMaskImage: maskUrl }

  return (
    <div {...sx(styles.root)} style={{ width, height }}>
      <motion.div ref={frontRef} {...sx(styles.front)} style={{ clipPath: front }}>
        {children}
      </motion.div>
      {open && (
        <motion.div ref={layersRef} aria-hidden="true" {...sx(styles.layers)} style={{ opacity: lifted }}>
          <motion.div {...sx(styles.layer, masked && styles.masked)} style={{ ...masked, clipPath: front, backgroundImage: shadeFill }} />
          <motion.div
            {...sx(styles.layer, styles.mirrored, styles.cast, masked && styles.masked)}
            style={{ ...masked, clipPath: flap, transform: cast }}
          />
          <motion.div
            {...sx(styles.layer, styles.mirrored, masked && styles.masked)}
            style={{ ...masked, clipPath: flap, transform: matrix, backgroundImage: flapFill }}
          />
        </motion.div>
      )}
    </div>
  )
}

const styles = stylex.create({
  root: {
    position: 'relative',
    flexShrink: 0,
  },
  front: {
    position: 'relative',
    width: '100%',
    height: '100%',
  },
  layers: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
  },
  layer: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
  },
  mirrored: {
    transformOrigin: '0 0',
  },
  cast: {
    backgroundColor: `rgba(${INK}, 0.13)`,
  },
  masked: {
    maskSize: '100% 100%',
    maskRepeat: 'no-repeat',
  },
})
