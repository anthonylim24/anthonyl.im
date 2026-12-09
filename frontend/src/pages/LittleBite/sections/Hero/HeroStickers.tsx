import { Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { animate, motion, useMotionValue, useSpring, useTransform, useVelocity } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { OverlayBoundary } from '@/components/OverlayBoundary'
import { lazyRetry } from '@/lib/lazyRetry'
import { Fold } from '../../foundation/Fold'
import type { Corner } from '../../foundation/foldGeometry'
import { springs, useLbMotion, wait } from '../../foundation/motion'
import { Sticker, type StickerHandle, type StickerState } from '../../foundation/Sticker'
import { STICKERS, stickerBleed, stickerFallbackSrc, type FoodId } from '../../foundation/stickers'
import { cascade, placeSizes, type HeapPlace, type HeapTable } from './heap'
import { bootCover, leanFor, pageSeen } from './heroLogic'
import type { VinylHeapHandle } from './VinylHeap'

/*
 * The hero's sticker heap (direction 3.1), standing across the field's lower edge.
 *
 * First frame: every place in the table is printed as a ghost, the size its sticker will be. When
 * every face has decoded and the eye has had a beat with the wordmark, the stickers are pressed on:
 * the croissant, the latte a fifth of a second later, then the rest. That plays once per page load.
 *
 * Three renderers share the table, so a sticker is in the same place in each:
 *
 *   vinyl    The lazy WebGL2 canvas (`VinylHeap`): lit vinyl that peels, comes off in the hand
 *            and is pressed on where it is dropped. It hides a DOM place in the frame it first
 *            draws that sticker there.
 *   pending  The canvas is on its way: the DOM prints the ghosts (or, coming back to the route,
 *            the stickers at rest) and takes no input.
 *   dom      No WebGL2, a lost context, a failed chunk, a canvas that came too late, or reduced
 *            motion: `<Sticker>`s with the press-on and, on a fine pointer, today's drag. Under
 *            reduced motion they are simply there (a 0.3 s fade) and nothing drags.
 *
 * The invitation (`table.invite`): once the heap is down, one sticker rests with a corner lifted
 * until the visitor first touches a sticker. The canvas curls it in vinyl; the DOM folds it with
 * `Fold`, a little, at the same corner, and under reduced motion it is simply there.
 */

const VinylHeap = lazyRetry(() => import('./VinylHeap'))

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

function hasWebGL2(): boolean {
  return typeof window !== 'undefined' && typeof window.WebGL2RenderingContext === 'function'
}

/** Once per page load: coming back to the route finds the stickers already on the page. */
let pressedOnce = false
/** Once per page load: the first touch of a sticker answers the invitation, and it does not come back. */
let answered = false

/** After the faces have decoded and the page has been seen, how long the press-on waits for a canvas still on its way. */
const VINYL_GRACE_S = 1.2
/** Coming back to the route, how long the stickers at rest wait for the canvas before the DOM keeps them. */
const VINYL_TAKEOVER_MS = 3000
/** `Fold` depth of the DOM invitation: the padded file's corner is clear of a round die-cut for the first 0.22 or so. */
const INVITE_DEPTH = 0.3

type Gate = { promise: Promise<void>; open: () => void }
function makeGate(): Gate {
  let open: () => void = () => {}
  const promise = new Promise<void>((done) => {
    open = done
  })
  return { promise, open }
}

export function HeroStickers({
  table,
  bounds,
  host,
}: {
  table: HeapTable
  /** The hero: drag bounds and, for the canvas, the surface that takes the pointer. */
  bounds: RefObject<HTMLElement | null>
  /** Covers the hero; the canvas goes in here. */
  host: RefObject<HTMLElement | null>
}) {
  const { reduced } = useLbMotion()
  const fine = useFinePointer()
  const count = table.places.length
  // How many of the table have been pressed on (the DOM counts its own cascade; the canvas, all at once).
  const [arrived, setArrived] = useState(() => (pressedOnce ? Number.POSITIVE_INFINITY : 0))
  const [failed, setFailed] = useState(false)
  const [readyFor, setReadyFor] = useState<string | null>(null)
  const [settledGate] = useState(makeGate)
  const [inviting, setInviting] = useState(() => !answered)
  const touched = () => {
    answered = true
    setInviting(false)
  }

  const vinylAllowed = !reduced && !failed && hasWebGL2()
  const renderer: 'vinyl' | 'pending' | 'dom' = !vinylAllowed ? 'dom' : readyFor === table.name ? 'vinyl' : 'pending'
  const shown = reduced ? count : arrived

  const box = useRef<HTMLDivElement>(null)
  const handles = useRef<Partial<Record<FoodId, StickerHandle>>>({})
  const places = useRef<Partial<Record<FoodId, HTMLElement>>>({})
  const vinyl = useRef<VinylHeapHandle | null>(null)
  const latest = useRef(renderer)
  useLayoutEffect(() => {
    latest.current = renderer
  })

  useEffect(() => {
    if (pressedOnce || reduced) return
    let live = true
    let started = false
    void (async () => {
      const ids = table.places.map((place) => place.id)
      await Promise.all([...ids.map((id) => handles.current[id]?.decoded), pageSeen(bootCover())])
      if (!live) return
      if (latest.current === 'pending') await Promise.race([settledGate.promise, wait(VINYL_GRACE_S)])
      if (!live) return
      pressedOnce = true
      const delays = cascade(table.places)
      if (latest.current === 'vinyl' && vinyl.current) {
        vinyl.current.arrive(delays)
        setArrived(Number.POSITIVE_INFINITY)
        return
      }
      // The canvas did not come in time: the DOM has the heap for this visit.
      setFailed(true)
      started = true
      const start = performance.now()
      for (let index = 0; index < ids.length; index++) {
        const due = delays[index] - (performance.now() - start)
        if (due > 0) await wait(due / 1000)
        if (!live) return
        // The ghost leaves in the frame its sticker appears.
        flushSync(() => setArrived(index + 1))
        void handles.current[ids[index]]?.pressOn()
      }
      setArrived(Number.POSITIVE_INFINITY)
    })()
    return () => {
      live = false
      // Cut short (the table changed under it): what was still to come is simply there.
      if (started) setArrived(Number.POSITIVE_INFINITY)
    }
  }, [reduced, table, settledGate])

  // Back on the route with the stickers already at rest: if the canvas never comes, the DOM keeps them.
  const waiting = renderer === 'pending' && arrived >= count
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setFailed(true), VINYL_TAKEOVER_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  const vinylReady = (name: string) => {
    setReadyFor(name)
    settledGate.open()
  }
  const vinylFailed = () => {
    setFailed(true)
    settledGate.open()
  }

  return (
    <div {...sx(styles.zone)} aria-hidden="true">
      <div ref={box} {...sx(styles.box)}>
        {table.places.map((place, index) => (
          <HeroSticker
            key={`${table.name}:${place.id}`}
            place={place}
            sizes={placeSizes(table, place)}
            state={renderer === 'vinyl' || index >= shown ? 'ghost' : 'down'}
            bounds={bounds}
            interactive={renderer === 'dom' && fine}
            draggable={renderer === 'dom' && fine && !reduced}
            fold={place.id === table.invite.id ? cornerOf(table.invite.at) : null}
            invite={inviting && renderer === 'dom' && place.id === table.invite.id}
            reduced={reduced}
            onTouched={touched}
            handleRef={(handle) => {
              if (handle) handles.current[place.id] = handle
              else delete handles.current[place.id]
            }}
            placeRef={(el) => {
              if (el) places.current[place.id] = el
              else delete places.current[place.id]
            }}
          />
        ))}
      </div>
      {vinylAllowed && (
        <OverlayBoundary onError={vinylFailed}>
          <Suspense fallback={null}>
            <VinylHeap
            key={table.name}
            ref={vinyl}
            table={table}
            arrived={arrived >= count}
            inviting={inviting}
            host={host}
            bounds={bounds}
            box={box}
            handles={handles}
            places={places}
            onReady={vinylReady}
            onFail={vinylFailed}
            onTouched={touched}
            />
          </Suspense>
        </OverlayBoundary>
      )}
    </div>
  )
}

/** The box corner nearest a point of the die-cut box (fractions from its centre). */
function cornerOf(at: readonly [number, number]): Corner {
  return `${at[1] > 0 ? 'b' : 't'}${at[0] > 0 ? 'r' : 'l'}` as Corner
}

function HeroSticker({
  place,
  sizes,
  state: wanted,
  bounds,
  interactive,
  draggable,
  fold,
  invite,
  reduced,
  onTouched,
  handleRef,
  placeRef,
}: {
  place: HeapPlace
  sizes: string
  state: 'ghost' | 'down'
  bounds: RefObject<HTMLElement | null>
  interactive: boolean
  draggable: boolean
  /** The corner this place folds at when it carries the invitation; null for every other place. */
  fold: Corner | null
  /** Whether the DOM shows the invitation on this place now. */
  invite: boolean
  reduced: boolean
  onTouched: () => void
  handleRef: (handle: StickerHandle | null) => void
  placeRef: (el: HTMLElement | null) => void
}) {
  const handle = useRef<StickerHandle | null>(null)
  const carrier = useRef<HTMLDivElement>(null)
  const placeEl = useRef<HTMLDivElement | null>(null)
  const [hover, setHover] = useState(false)
  const [held, setHeld] = useState(false)
  const here = wanted === 'down'

  // The fold needs the die-cut box in px: the place's width, read before the first paint and on every resize.
  const [boxWidth, setBoxWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = placeEl.current
    if (!fold || !el) return
    const read = () => setBoxWidth(el.getBoundingClientRect().width)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fold])
  const depth = useMotionValue(0)
  const folded = invite && here && !hover && !held
  useEffect(() => {
    const target = folded ? INVITE_DEPTH : 0
    if (reduced) {
      depth.set(target)
      return
    }
    const controls = animate(depth, target, springs.gentle)
    return () => controls.stop()
  }, [folded, reduced, depth])

  const x = useMotionValue(0)
  const y = useMotionValue(0)
  // In the hand it rotates toward its travel, on top of its resting tilt, and returns on release.
  const lean = useSpring(useTransform(useVelocity(x), leanFor), springs.snappy)
  const rotate = useTransform(lean, (degrees) => place.tilt + degrees)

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
    onTouched()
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

  const placeStyle = {
    left: `${place.x * 100}%`,
    top: `${place.y * 100}%`,
    width: `${place.width * 100}%`,
    zIndex: held ? HELD_Z : place.z,
  } as CSSProperties

  const sticker = (
    <Sticker
      id={place.id}
      width="100%"
      tilt={0}
      state={state}
      priority={place.id === 'croissant' || place.id === 'latte'}
      decorative
      sizes={sizes}
      ref={(next) => {
        handle.current = next
        handleRef(next)
      }}
    />
  )
  // The fold's box is the padded file's, so no shadow is clipped by it; it stands in the place as the die-cut box does.
  // The tree is the same before the width is read (in the first render only, never painted), so the sticker is not remounted.
  const bleed = stickerBleed(place.id)
  const dieWidth = boxWidth ?? 0
  const dieHeight = (dieWidth * STICKERS[place.id].h) / STICKERS[place.id].w
  const padX = dieWidth * bleed
  const padY = dieHeight * bleed

  return (
    <div
      ref={(el) => {
        placeEl.current = el
        placeRef(el)
      }}
      {...sx(styles.place)}
      style={placeStyle}
      data-place={place.id}
    >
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
        onPointerDown={draggable && here ? pickUp : live ? onTouched : undefined}
        onDoubleClick={draggable && here ? goHome : undefined}
      >
        {fold ? (
          <span {...sx(styles.padded)} style={{ width: dieWidth + 2 * padX, height: dieHeight + 2 * padY, margin: `${-padY}px ${-padX}px` }}>
            <Fold
              width={dieWidth + 2 * padX}
              height={dieHeight + 2 * padY}
              depth={depth}
              corner={fold}
              mask={stickerFallbackSrc(place.id, 'face')}
              back="var(--hero-back)"
            >
              <span {...sx(styles.inner)} style={{ left: padX, top: padY, width: dieWidth }}>
                {sticker}
              </span>
            </Fold>
          </span>
        ) : (
          sticker
        )}
      </motion.div>
    </div>
  )
}

/** Above every place in a table while it is in the hand. */
const HELD_Z = 20

/*
 * The zone is the part of the heap's box above the field's edge. Under 900px it follows the copy,
 * at the field's foot (pushed down across the edge when the copy needs the room); from 900px it
 * hangs from the wordmark's baseline to the field's foot. The box hangs from its top; `--heap-*`
 * are set on the hero (`Hero.tsx`).
 */
const styles = stylex.create({
  zone: {
    // The invitation's backing: the Closing mark's stock, a little lower on the night paper.
    '--hero-back': { default: '#FBF8F2', '@media (prefers-color-scheme: dark)': '#E4DDD1' },
    position: { default: 'relative', '@media (min-width: 900px)': 'absolute' },
    flexShrink: 0,
    // Not on the absolute zone from 900px, where it would align the box itself.
    alignSelf: { default: 'flex-end', '@media (min-width: 900px)': 'auto' },
    // Under 900px the copy stands this far over the box (the 8px of `--heap-h`'s 32px that is not paper).
    marginTop: { default: '8px', '@media (min-width: 900px)': 0 },
    width: 'var(--heap-w)',
    height: 'var(--heap-above)',
    // From 900px it hangs from the wordmark, or lower when it is held to its width (`--heap-drop`).
    top: { default: null, '@media (min-width: 900px)': 'calc(var(--heap-top) + var(--heap-drop))' },
    right: { default: null, '@media (min-width: 900px)': 'var(--lb-margin)' },
    zIndex: 2,
    pointerEvents: 'none',
  },
  box: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: 'var(--heap-h)',
    pointerEvents: 'none',
  },
  place: {
    position: 'absolute',
    transform: 'translate(-50%, -50%)',
    pointerEvents: 'none',
  },
  carrier: {
    display: 'block',
    width: '100%',
    transformOrigin: '50% 50%',
  },
  padded: {
    display: 'block',
    position: 'relative',
  },
  inner: {
    position: 'absolute',
    display: 'block',
  },
  inert: { pointerEvents: 'none' },
  live: { pointerEvents: 'auto', touchAction: 'auto' },
  grab: { cursor: 'grab' },
  grabbing: { cursor: 'grabbing' },
})
