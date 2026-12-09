import { useEffect, useMemo, useState, type RefObject } from 'react'
import { animate, type Easing, type Transition } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

/*
 * The motion vocabulary of the page (direction 4.1), named after the app's
 * `Motion` and `Beat`. A thing arrives whole, in one frame, then is pressed.
 * Nothing invents its own entrance: use `pressOn`.
 */

export type SpringName = 'snappy' | 'smooth' | 'bouncy' | 'gentle' | 'follow'
export type BeatName = 'trace' | 'flight' | 'peel' | 'fade'
export interface Pt {
  x: number
  y: number
}

/** Physical form: an interrupted animation keeps its velocity. */
export const springs: Record<SpringName, { type: 'spring'; stiffness: number; damping: number; mass: number }> = {
  snappy: { type: 'spring', stiffness: 504, damping: 38, mass: 1 },
  smooth: { type: 'spring', stiffness: 224, damping: 30, mass: 1 },
  bouncy: { type: 'spring', stiffness: 158, damping: 15.6, mass: 1 },
  gentle: { type: 'spring', stiffness: 80.6, damping: 15.8, mass: 1 },
  follow: { type: 'spring', stiffness: 260, damping: 32, mass: 1 },
}

/** The app's own definitions, `spring(duration:bounce:)`. `follow` is web only and has none. */
export const springsTimed: Record<Exclude<SpringName, 'follow'>, { type: 'spring'; duration: number; bounce: number }> = {
  snappy: { type: 'spring', duration: 0.28, bounce: 0.15 },
  smooth: { type: 'spring', duration: 0.42, bounce: 0 },
  bouncy: { type: 'spring', duration: 0.5, bounce: 0.38 },
  gentle: { type: 'spring', duration: 0.7, bounce: 0.12 },
}

/** Durations in seconds. */
export const beats: Record<BeatName, { duration: number; ease: Easing }> = {
  trace: { duration: 0.45, ease: 'easeInOut' },
  flight: { duration: 0.54, ease: [0.4, 0, 0.45, 1] },
  peel: { duration: 0.18, ease: [0.2, 0.8, 0.2, 1] },
  fade: { duration: 0.3, ease: 'easeInOut' },
}

/** Seconds between stickers pressed on as a pair or trio, and in a wave of five or more. */
export const stagger = { pair: 0.2, wave: 0.06 } as const

/** The press-on's first frame, and what it settles to. */
export const PRESS = {
  from: { scale: 1.08, liftOpacity: 0.3, liftY: 10 },
  push: 0.94,
  rest: { scale: 1, liftOpacity: 0.1, liftY: 0 },
} as const

const INSTANT: Transition = { duration: 0 }

export interface LbMotion {
  reduced: boolean
  /** The named spring, or `{ duration: 0 }` under reduced motion. */
  spring(name: SpringName): Transition
  /** The named beat, or `fade` under reduced motion. */
  beat(name: BeatName): Transition
}

/** The page's one reduced-motion switch. Keep every word, figure and sticker; drop travel, scale and pinning. */
export function useLbMotion(): LbMotion {
  const reduced = useReducedMotion()
  return useMemo(
    () => ({
      reduced,
      spring: (name) => (reduced ? INSTANT : springs[name]),
      beat: (name) => (reduced ? beats.fade : beats[name]),
    }),
    [reduced],
  )
}

/** True from the first time `amount` of the element is in view. One-shot: it never goes back to false. */
export function useInViewOnce(ref: RefObject<Element | null>, amount = 0.5): boolean {
  // Without an observer there is nothing to wait for.
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const el = ref.current
    if (seen || !el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= Math.min(amount, 0.99))) {
          setSeen(true)
          observer.disconnect()
        }
      },
      { threshold: [0, Math.min(amount, 0.99)] },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, amount, seen])
  return seen
}

/**
 * A point on a sticker's flight: the quadratic arc from `from` to `to` whose control point is the
 * middle of the straight line moved `lift` px off it. A positive lift bows the arc toward the top
 * of the screen (or, for a vertical flight, to the left); a negative one the other way.
 */
export function arcPoint(from: Pt, to: Pt, lift: number, t: number): Pt {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  // Unit normal of the line, turned so its y points up the screen (negative y).
  let nx = 0
  let ny = -1
  if (length > 0) {
    nx = dy / length
    ny = -dx / length
    if (ny > 0 || (ny === 0 && nx > 0)) {
      nx = -nx
      ny = -ny
    }
  }
  const cx = (from.x + to.x) / 2 + nx * lift
  const cy = (from.y + to.y) / 2 + ny * lift
  const u = 1 - t
  return {
    x: u * u * from.x + 2 * u * t * cx + t * t * to.x,
    y: u * u * from.y + 2 * u * t * cy + t * t * to.y,
  }
}

/**
 * Press a sticker onto the page. Frame 0: the face whole at 1.08 with its lift shadow at 0.30 and
 * 10px down. Then the face is pushed to 0.94 on `snappy`, and springs back to 1 on `bouncy` while
 * the shadow settles to 0.10 and 0px on `snappy`. Resolves when the sticker is at rest.
 *
 * Under reduced motion the sticker fades in where it is (0.3 s) and nothing scales or travels.
 * `face` and `lift` are a <Sticker>'s two layers (`StickerHandle.face` / `.lift`).
 */
export async function pressOn(
  face: Element | null,
  lift: Element | null,
  options: { reduced?: boolean } = {},
): Promise<void> {
  if (!face) return
  const reduced =
    options.reduced ??
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  if (reduced) {
    const fade = animate(face, { opacity: [0, 1] }, beats.fade)
    if (lift) animate(lift, { opacity: [0, PRESS.rest.liftOpacity] }, beats.fade)
    await fade
    return
  }

  // Frame 0: there, whole, held just off the page. Then pushed down, and let spring back.
  const settle = lift
    ? animate(
        lift,
        { opacity: [PRESS.from.liftOpacity, PRESS.rest.liftOpacity], y: [PRESS.from.liftY, PRESS.rest.liftY], scale: 1 },
        springs.snappy,
      )
    : null
  animate(face, { opacity: 1 }, INSTANT)
  // The push ends where the spring first comes to the page, so the bounce starts from there.
  await animate(face, { scale: [PRESS.from.scale, PRESS.push] }, { ...springs.snappy, restDelta: 0.004, restSpeed: 0.2 })
  // From rest: a face that was held larger before the press would otherwise carry the push's jump
  // in as speed and dip far under 1.
  await animate(face, { scale: PRESS.rest.scale }, { ...springs.bouncy, velocity: 0 })
  if (settle) await settle
}

/** Resolves after `seconds`, for staggering press-ons. */
export function wait(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000))
}
