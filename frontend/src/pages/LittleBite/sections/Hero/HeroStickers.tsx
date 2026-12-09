import { useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { animate, motion, useMotionValue, useSpring, useTransform, useVelocity } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { springs, stagger, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle, type StickerState } from '../../foundation/Sticker'
import { STICKERS, type FoodId } from '../../foundation/stickers'
import { bootCover, leanFor, pageSeen } from './heroLogic'

/*
 * The hero's two stickers, standing across the field's lower edge (direction 3.1).
 *
 * First frame: each place is printed as a ghost, the size the sticker will be. When both have
 * decoded and the eye has had a beat with the wordmark, the croissant is pressed on and the latte
 * a fifth of a second after it. That plays once per page load. Then nothing moves until a fine
 * pointer lifts one, carries it (it leans toward its travel) and lets it go, where it is pressed
 * on again; a double click sends it home. Under reduced motion the stickers are simply there,
 * and neither drag nor travel exists.
 */

const FINE_POINTER = '(hover: hover) and (pointer: fine)'

function useFinePointer(): boolean {
  const [fine, setFine] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(FINE_POINTER).matches,
  )
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(FINE_POINTER)
    const changed = () => setFine(query.matches)
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  return fine
}

/** Once per page load: coming back to the route finds the stickers already on the page. */
let pressedOnce = false

const PAIR: readonly FoodId[] = ['croissant', 'latte']

export function HeroStickers({ bounds }: { bounds: RefObject<HTMLElement | null> }) {
  const { reduced } = useLbMotion()
  const fine = useFinePointer()
  // How many of the pair have been pressed on.
  const [arrived, setArrived] = useState(() => (pressedOnce ? PAIR.length : 0))
  const count = reduced ? PAIR.length : arrived
  const handles = useRef<(StickerHandle | null)[]>([null, null])

  const settled = useRef(arrived >= PAIR.length)

  useEffect(() => {
    // Under reduced motion there is no press-on to stage: both are on the page as they decode.
    if (settled.current || reduced) return
    let live = true
    void (async () => {
      const [first, second] = handles.current
      if (!first || !second) return
      await Promise.all([first.decoded, second.decoded, pageSeen(bootCover())])
      if (!live) return
      pressedOnce = true
      // The ghost leaves in the frame its sticker appears.
      flushSync(() => setArrived(1))
      void first.pressOn()
      await wait(stagger.pair)
      if (!live) return
      settled.current = true
      flushSync(() => setArrived(PAIR.length))
      void second.pressOn()
    })()
    return () => {
      live = false
    }
  }, [reduced])

  return (
    <div {...sx(styles.zone)} aria-hidden="true">
      {PAIR.map((id, index) => (
        <HeroSticker
          key={id}
          id={id}
          here={count > index}
          bounds={bounds}
          interactive={fine}
          draggable={fine && !reduced}
          handleRef={(handle) => {
            handles.current[index] = handle
          }}
        />
      ))}
    </div>
  )
}

function HeroSticker({
  id,
  here,
  bounds,
  interactive,
  draggable,
  handleRef,
}: {
  id: FoodId
  here: boolean
  bounds: RefObject<HTMLElement | null>
  interactive: boolean
  draggable: boolean
  handleRef: (handle: StickerHandle | null) => void
}) {
  const tilt = STICKERS[id].tilt
  const handle = useRef<StickerHandle | null>(null)
  const carrier = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState(false)
  const [held, setHeld] = useState(false)

  const x = useMotionValue(0)
  const y = useMotionValue(0)
  // In the hand it rotates toward its travel, on top of its resting tilt, and returns on release.
  const lean = useSpring(useTransform(useVelocity(x), leanFor), springs.snappy)
  const rotate = useTransform(lean, (degrees) => tilt + degrees)

  const promote = (on: boolean) => {
    if (carrier.current) carrier.current.style.willChange = on ? 'transform' : ''
  }

  const release = () => {
    setHeld(false)
    // Pressed on where it was let go. It lifts again only when the pointer comes back to it.
    setHover(false)
    void handle.current?.pressOn().then(() => promote(false))
  }

  const pickUp = () => {
    if (!here) return
    setHeld(true)
    promote(true)
    const done = () => {
      window.removeEventListener('pointerup', done)
      window.removeEventListener('pointercancel', done)
      release()
    }
    window.addEventListener('pointerup', done)
    window.addEventListener('pointercancel', done)
  }

  const goHome = () => {
    promote(true)
    void Promise.all([animate(x, 0, springs.bouncy), animate(y, 0, springs.bouncy)]).then(() => promote(false))
  }

  const state: StickerState = !here ? 'ghost' : held ? 'held' : hover ? 'lifted' : 'down'
  const live = interactive && here

  return (
    <div {...sx(styles.place, id === 'croissant' ? styles.croissant : styles.latte, held && styles.top)}>
      <motion.div
        ref={carrier}
        {...sx(styles.carrier, live ? styles.live : styles.inert, draggable && live && styles.grab, held && styles.grabbing)}
        style={{ x, y, rotate }}
        drag={draggable && here}
        dragConstraints={bounds}
        dragMomentum={false}
        dragElastic={0.12}
        onPointerEnter={live ? () => setHover(true) : undefined}
        onPointerLeave={live ? () => setHover(false) : undefined}
        onPointerDown={draggable && here ? pickUp : undefined}
        onDoubleClick={draggable && here ? goHome : undefined}
      >
        <Sticker
          id={id}
          width="100%"
          tilt={0}
          state={state}
          priority
          decorative
          sizes={SIZES[id as 'croissant' | 'latte']}
          ref={(next) => {
            handle.current = next
            handleRef(next)
          }}
        />
      </motion.div>
    </div>
  )
}

// The padded file is 1.25 times the die-cut box (see `stickerBleed`).
const SIZES = {
  croissant: '(min-width: 900px) min(650px, 46vw), (min-width: 600px) 54vw, 76vw',
  latte: '(min-width: 900px) min(450px, 32vw), (min-width: 600px) 38vw, 52vw',
} as const

/*
 * `--hero-cw` is the croissant's width (set on the hero's root, with the latte's `--hero-lw`).
 * Each place is centred on the zone's lower line by its own height: 739 / 1040 of the croissant's
 * width, 706 / 760 of the latte's.
 */
const styles = stylex.create({
  zone: {
    position: { default: 'relative', '@media (min-width: 900px)': 'absolute' },
    flexShrink: 0,
    // Under the copy when there is room; pushed below the field's edge by the copy when there is not.
    marginTop: { default: 'auto', '@media (min-width: 900px)': 0 },
    height: { default: 'calc(var(--hero-cw) * 0.4136 + 12px)', '@media (min-width: 900px)': 0 },
    insetInline: { default: null, '@media (min-width: 900px)': 'var(--lb-margin)' },
    bottom: { default: null, '@media (min-width: 900px)': 0 },
    zIndex: 2,
    pointerEvents: 'none',
  },
  place: {
    position: 'absolute',
    pointerEvents: 'none',
  },
  top: { zIndex: 3 },
  croissant: {
    width: 'var(--hero-cw)',
    bottom: 'calc(var(--hero-cw) * -0.3553)',
    left: { default: 0, '@media (min-width: 600px)': 'auto' },
    // From 600px the pair stands at the trailing edge, the latte lapping the croissant's end by a fifth of itself.
    right: { default: 'auto', '@media (min-width: 600px)': 'calc(var(--hero-lw) * 0.8)' },
    zIndex: 1,
  },
  latte: {
    width: 'var(--hero-lw)',
    bottom: 'calc(var(--hero-lw) * -0.4645)',
    right: 0,
    zIndex: 2,
  },
  carrier: {
    display: 'block',
    width: '100%',
    transformOrigin: '50% 50%',
  },
  inert: { pointerEvents: 'none' },
  live: { pointerEvents: 'auto', touchAction: 'auto' },
  grab: { cursor: 'grab' },
  grabbing: { cursor: 'grabbing' },
})
