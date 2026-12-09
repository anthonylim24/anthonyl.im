import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react'
import { animate } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { beats, pressOn as pressOnLayers, springs, useLbMotion } from './motion'
import {
  STICKERS,
  stickerAspect,
  stickerBleed,
  stickerFallbackSrc,
  stickerSrcSet,
  type StickerId,
} from './stickers'

export { stickerSide } from './stickers'

/*
 * A sticker is two baked images and nothing else (direction 2.4): `face` (the food, its die-cut
 * edge, the hairline and the contact shadow) and `lift` (the soft shadow alone). Its layout box is
 * the die-cut's box; the padded files overflow it, so shadows take no room. States are transform
 * and opacity only. Until the face has decoded, and while the state is `ghost`, the place is
 * printed as its kiss-cut outline over a 6 percent tint.
 */

export type StickerState = 'ghost' | 'down' | 'lifted' | 'held'

export interface StickerHandle {
  /** The die-cut box (carries the tilt). */
  el: HTMLElement
  /** The face layer: scale and opacity. */
  face: HTMLElement
  /** The lift-shadow layer: opacity, y and scale. */
  lift: HTMLElement
  /** Resolves once the face image has loaded and decoded. Never rejects; stays pending if the file is missing. */
  decoded: Promise<void>
  /** Press the sticker onto the page (motion.ts `pressOn`). Shows the face in its first frame. */
  pressOn(): Promise<void>
}

export interface StickerProps {
  id: StickerId
  /** CSS width of the die-cut box; the height follows the aspect. A number is px. */
  width: number | string
  /** Default 'down'. */
  state?: StickerState
  /** Overrides the manifest's resting tilt, in degrees. Pass 0 when a parent element carries the rotation. */
  tilt?: number
  /** Hero only: eager, fetchpriority high. Everything else is lazy. */
  priority?: boolean
  /** alt="" and aria-hidden. */
  decorative?: boolean
  /** Draw the kiss-cut outline under the sticker. Default: only until it has decoded, and in the `ghost` state. */
  showGhost?: boolean
  /** `sizes` for the images when `width` is not a plain length (a percentage of an unknown box). */
  sizes?: string
  ref?: Ref<StickerHandle>
}

const FACE = {
  ghost: { scale: 1, opacity: 0 },
  down: { scale: 1, opacity: 1 },
  lifted: { scale: 1.06, opacity: 1 },
  held: { scale: 1.1, opacity: 1 },
} as const

const LIFT = {
  ghost: { opacity: 0, y: 0, scale: 1 },
  down: { opacity: 0.1, y: 0, scale: 1 },
  lifted: { opacity: 0.26, y: 6, scale: 1.03 },
  held: { opacity: 0.34, y: 12, scale: 1.06 },
} as const

function makeGate(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function cssLength(width: number | string): string {
  return typeof width === 'number' ? `${width}px` : width
}

export function Sticker({
  id,
  width,
  state = 'down',
  tilt,
  priority = false,
  decorative = false,
  showGhost,
  sizes,
  ref,
}: StickerProps) {
  const meta = STICKERS[id]
  const { reduced } = useLbMotion()
  const elRef = useRef<HTMLSpanElement>(null)
  const faceRef = useRef<HTMLSpanElement>(null)
  const liftRef = useRef<HTMLImageElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [decoded, setDecoded] = useState(false)

  // One promise per mounted sticker, resolved by the effect below.
  const [gate] = useState(makeGate)

  useEffect(() => {
    const img = imgRef.current
    if (!img) return
    let live = true
    const ready = () => {
      // decode() keeps the first painted frame from being a half-decoded one.
      const decoding = typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve()
      void decoding.then(() => {
        if (!live) return
        setDecoded(true)
        gate.resolve()
      })
    }
    if (img.complete && img.naturalWidth > 0) {
      ready()
      return () => {
        live = false
      }
    }
    img.addEventListener('load', ready, { once: true })
    return () => {
      live = false
      img.removeEventListener('load', ready)
    }
  }, [gate, id])

  const aspect = stickerAspect(id)
  const bleed = stickerBleed(id)
  const face = useMemo(() => stickerSrcSet(id, 'face'), [id])
  const lift = useMemo(() => stickerSrcSet(id, 'lift'), [id])
  const fileScale = 1 + 2 * bleed
  const imageSizes = sizes ?? `calc(${cssLength(width)} * ${fileScale})`
  const fileWidth = Math.round(meta.w * fileScale)
  const fileHeight = Math.round(meta.h * fileScale)

  const shown = state !== 'ghost' && decoded
  const ghost = showGhost ?? (state === 'ghost' || !decoded)
  const shownState: StickerState = shown ? state : 'ghost'

  /*
   * The two layers are driven here, not by props, so a press-on and a change of state never
   * fight over a value: while a press-on plays, state changes wait, and the state in force is
   * applied as it ends. It works whichever comes first, the caller's setState or its pressOn().
   */
  const pressing = useRef(false)
  const applied = useRef<StickerState>('ghost')
  const latest = useRef({ state: shownState, reduced })

  const apply = (to: StickerState, still: boolean, from: StickerState) => {
    const face = faceRef.current
    const lift = liftRef.current
    if (!face || !lift) return
    // It arrives whole, in one frame, and leaves the same way. Only a change of hold is sprung.
    const arriving = from === 'ghost' || to === 'ghost'
    const transition = still ? beats.fade : arriving ? { duration: 0 } : springs.snappy
    // Under reduced motion a lift is a change of shadow only: nothing scales or travels.
    animate(face, still ? { opacity: FACE[to].opacity, scale: 1 } : FACE[to], transition)
    animate(lift, still ? { opacity: LIFT[to].opacity, y: 0, scale: 1 } : LIFT[to], transition)
  }

  useLayoutEffect(() => {
    latest.current = { state: shownState, reduced }
    if (pressing.current || applied.current === shownState) return
    apply(shownState, reduced, applied.current)
    applied.current = shownState
  }, [shownState, reduced])

  useImperativeHandle(
    ref,
    () => ({
      get el() {
        return elRef.current as HTMLElement
      },
      get face() {
        return faceRef.current as HTMLElement
      },
      get lift() {
        return liftRef.current as HTMLElement
      },
      decoded: gate.promise,
      pressOn: async () => {
        pressing.current = true
        try {
          await pressOnLayers(faceRef.current, liftRef.current, { reduced: latest.current.reduced })
        } finally {
          pressing.current = false
          // Pressed on, it is `down`; go on from there to whatever the state now is.
          const now = latest.current
          if (now.state !== 'down') apply(now.state, now.reduced, 'down')
          applied.current = now.state
        }
      },
    }),
    [gate],
  )

  const boxStyle = {
    width: cssLength(width),
    aspectRatio: `${meta.w} / ${meta.h}`,
    transform: `rotate(${tilt ?? meta.tilt}deg)`,
    '--lb-bleed': `${bleed * 100}%`,
  } as CSSProperties

  return (
    <span
      ref={elRef}
      {...sx(styles.box)}
      style={boxStyle}
      data-sticker={id}
      data-state={shownState}
      aria-hidden={decorative ? true : undefined}
    >
      {ghost && (
        <svg
          {...sx(styles.ghost)}
          viewBox={`0 0 1 ${1 / aspect}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path d={meta.outline} {...sx(styles.ghostTint)} />
          <path d={meta.outline} {...sx(styles.ghostLine)} vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <img
        ref={liftRef}
        {...sx(styles.layer, styles.lift)}
        src={stickerFallbackSrc(id, 'lift')}
        srcSet={lift.webp}
        sizes={imageSizes}
        width={fileWidth}
        height={fileHeight}
        alt=""
        aria-hidden="true"
        draggable={false}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
      />
      <span ref={faceRef} {...sx(styles.layer, styles.face)}>
        <picture>
          {face.avif && <source type="image/avif" srcSet={face.avif} sizes={imageSizes} />}
          <source type="image/webp" srcSet={face.webp} sizes={imageSizes} />
          <img
            ref={imgRef}
            {...sx(styles.image)}
            src={stickerFallbackSrc(id, 'face')}
            width={fileWidth}
            height={fileHeight}
            alt={decorative ? '' : meta.name}
            draggable={false}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            decoding="async"
          />
        </picture>
      </span>
    </span>
  )
}

const styles = stylex.create({
  box: {
    position: 'relative',
    display: 'block',
    flexShrink: 0,
    maxWidth: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
  },
  layer: {
    position: 'absolute',
    top: 'calc(-1 * var(--lb-bleed))',
    left: 'calc(-1 * var(--lb-bleed))',
    width: 'calc(100% + 2 * var(--lb-bleed))',
    height: 'calc(100% + 2 * var(--lb-bleed))',
    maxWidth: 'none',
    display: 'block',
    pointerEvents: 'none',
    transformOrigin: '50% 50%',
  },
  lift: {
    opacity: 0,
  },
  face: {
    opacity: 0,
  },
  image: {
    display: 'block',
    width: '100%',
    height: '100%',
    maxWidth: 'none',
  },
  ghost: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
    pointerEvents: 'none',
  },
  ghostTint: {
    fill: 'var(--lb-ghost-ink, var(--lb-ink))',
    fillOpacity: 0.06,
    stroke: 'none',
  },
  ghostLine: {
    fill: 'none',
    stroke: 'var(--lb-ghost-ink, var(--lb-ink))',
    strokeOpacity: 0.22,
    strokeWidth: '1.5px',
    strokeDasharray: '6 5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
})
