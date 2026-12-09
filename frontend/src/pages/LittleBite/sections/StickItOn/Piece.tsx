import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from 'react'
import { animate, motion, useMotionValue, useSpring, useTransform, type AnimationPlaybackControls } from 'motion/react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FOODS, STICK_IT_ON } from '../../foundation/content'
import { Fold } from '../../foundation/Fold'
import { arcPoint, beats, springs } from '../../foundation/motion'
import { Sticker, type StickerHandle, type StickerState } from '../../foundation/Sticker'
import { STICKERS, stickerBleed, stickerFallbackSrc, type FoodId } from '../../foundation/stickers'
import type { Pose } from './pose'
import type { Move, Place } from './stickState'

/*
 * One food sticker of Stick it on: a single <button> that lives in its cell of the backing sheet
 * and is carried to its spot on the wall by a transform, so the same element (and the focus on
 * it) is the sticker wherever it is. At rest on the sheet it has no transform at all: the first
 * frame is plain layout.
 *
 * The scene owns where it goes (`fly`, `rest`); this owns how it moves: the peel, the arc, the
 * lean of a sticker in the hand, the press.
 */

export interface PieceHandle {
  /** The cell's own level box, never transformed: measure from this. */
  home: HTMLElement | null
  /** Carry the sticker to `to`. Resolves at touchdown; `press` is the scene's next call. */
  fly(move: Move, to: Pose, reduced: boolean): Promise<void>
  /** Press it on where it is. */
  press(): Promise<void>
  /** It is back in its outline without a press (let go of over nothing). */
  down(): void
  /** Lay it at `to` in one frame, if it is at rest (a resize moved its spot). */
  rest(to: Pose): void
}

export interface PieceProps {
  id: FoodId
  /** The die-cut's box on the sheet, px. */
  width: number
  height: number
  status: Place | 'air' | 'hand'
  /** Where it will be once everything asked for has happened. */
  goingTo: Place
  /** Landing order on the wall (the last landed is on top). */
  order: number
  reduced: boolean
  sizes: string
  onToggle(id: FoodId): void
  canGrab(id: FoodId): boolean
  onGrab(id: FoodId): void
  /** Whether a sticker let go of at this point of the viewport is over the page. */
  overPage(clientX: number, clientY: number): boolean
  onDrop(id: FoodId, stick: boolean): void
  ref?: Ref<PieceHandle>
}

/** Fold depth of a sticker peeled and ready to leave. */
const PEEL = 0.38
/** px a pointer travels before a press becomes a drag. */
const SLOP = 6
/** px per second, upward: a flick at the page. */
const FLICK = 600
/** The arc of a tapped sticker's flight, px. */
const ARC = 80

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const mix = (from: number, to: number, t: number) => from + (to - from) * t

export function Piece({
  id,
  width,
  height,
  status,
  goingTo,
  order,
  reduced,
  sizes,
  onToggle,
  canGrab,
  onGrab,
  overPage,
  onDrop,
  ref,
}: PieceProps) {
  const food = FOODS[id]
  const homeRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const sticker = useRef<StickerHandle>(null)

  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const scale = useMotionValue(1)
  const tilt = useMotionValue(0)
  // In the hand a sticker turns toward its travel, and comes level again when it stops.
  const leanTo = useMotionValue(0)
  const lean = useSpring(leanTo, springs.follow)
  const rotate = useTransform(() => tilt.get() + lean.get())
  const depth = useMotionValue(0)

  // What the sticker's two layers show: down, lifted (in the air, under the pointer) or held.
  const [lift, setLift] = useState<StickerState>('down')
  const [hovered, setHovered] = useState(false)
  const running = useRef<AnimationPlaybackControls[]>([])
  const moving = useRef(false)

  const promote = (on: boolean) => {
    if (buttonRef.current) buttonRef.current.style.willChange = on ? 'transform' : ''
  }
  const play = (controls: AnimationPlaybackControls) => {
    running.current.push(controls)
    return controls
  }

  useEffect(
    () => () => {
      for (const controls of running.current) controls.stop()
    },
    [],
  )

  useImperativeHandle(
    ref,
    () => ({
      get home() {
        return homeRef.current
      },
      rest(to) {
        if (moving.current) return
        x.set(to.x)
        y.set(to.y)
        scale.set(to.scale)
        tilt.set(to.rotate)
      },
      down() {
        setLift('down')
        if (!moving.current) promote(false)
      },
      async press() {
        setLift('down')
        try {
          await sticker.current?.pressOn()
        } finally {
          if (!moving.current) promote(false)
        }
      },
      async fly(move, to, still) {
        moving.current = true
        running.current = []
        setHovered(false)
        try {
          if (still) {
            // No peel and no travel: it is at its new place in one frame, and fades in there.
            depth.set(0)
            x.set(to.x)
            y.set(to.y)
            scale.set(to.scale)
            tilt.set(to.rotate)
            return
          }
          promote(true)
          // The lift shadow grows as the corner comes up.
          setLift('lifted')
          if (move.from === 'hand' && move.to === 'sheet') {
            // Let go of over nothing: straight back to its outline.
            await Promise.all([
              play(animate(x, to.x, springs.snappy)),
              play(animate(y, to.y, springs.snappy)),
              play(animate(scale, to.scale, springs.snappy)),
              play(animate(tilt, to.rotate, springs.snappy)),
            ])
            return
          }
          if (move.from !== 'hand') await play(animate(depth, PEEL, beats.peel))
          const from: Pose = { x: x.get(), y: y.get(), scale: scale.get(), rotate: tilt.get() }
          const reach = Math.hypot(to.x - from.x, to.y - from.y)
          // A thrown sticker is already off the sheet: a flatter, shorter trip for what is left.
          const thrown = move.from === 'hand'
          const arc = thrown ? Math.min(ARC, reach * 0.22) : ARC
          const duration = thrown ? clamp(reach / 620, 0.22, beats.flight.duration) : beats.flight.duration
          // The corner lies back down in the first 140 ms of the flight.
          void play(animate(depth, 0, { duration: 0.14, ease: 'easeOut' }))
          await play(
            animate(0, 1, {
              duration,
              ease: beats.flight.ease,
              onUpdate: (t) => {
                const at = arcPoint(from, to, arc, t)
                x.set(at.x)
                y.set(at.y)
                scale.set(mix(from.scale, to.scale, t))
                tilt.set(mix(from.rotate, to.rotate, t))
              },
            }),
          )
          x.set(to.x)
          y.set(to.y)
          scale.set(to.scale)
          tilt.set(to.rotate)
          depth.set(0)
        } finally {
          moving.current = false
        }
      },
    }),
    [depth, scale, tilt, x, y],
  )

  /* ── Drag ─────────────────────────────────────────────────── */

  const drag = useRef<{ pointer: number; x: number; y: number; scrollX: number; scrollY: number; active: boolean } | null>(null)
  const swallowClick = useRef(false)
  const calm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(calm.current), [])

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (reduced || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (!canGrab(id)) return
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      active: false,
    }
    // So the moves keep coming when the pointer leaves the sticker's box.
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    // The page may scroll under a held sticker (a wheel, a key): it stays under the pointer.
    const dx = event.clientX - state.x + (window.scrollX - state.scrollX)
    const dy = event.clientY - state.y + (window.scrollY - state.scrollY)
    if (!state.active) {
      if (Math.hypot(dx, dy) < SLOP) return
      if (!canGrab(id)) {
        drag.current = null
        return
      }
      state.active = true
      moving.current = true
      promote(true)
      onGrab(id)
      setHovered(false)
      setLift('held')
    }
    x.set(dx)
    y.set(dy)
    leanTo.set(clamp(x.getVelocity() * 0.02, -10, 10))
    clearTimeout(calm.current)
    calm.current = setTimeout(() => leanTo.set(0), 70)
  }

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    drag.current = null
    if (!state.active) return
    clearTimeout(calm.current)
    leanTo.set(0)
    moving.current = false
    // The click that follows this release is the end of the drag, not a tap.
    swallowClick.current = true
    setTimeout(() => {
      swallowClick.current = false
    }, 80)
    setLift('lifted')
    const flicked = y.getVelocity() < -FLICK
    onDrop(id, !cancelled && (flicked || overPage(event.clientX, event.clientY)))
  }

  const onClick = () => {
    if (swallowClick.current) {
      swallowClick.current = false
      return
    }
    onToggle(id)
  }

  /* ── Render ───────────────────────────────────────────────── */

  const bleed = stickerBleed(id)
  const padX = width * bleed
  const padY = height * bleed
  const resting = status === 'sheet' || status === 'wall'
  const shown: StickerState = lift === 'down' && hovered && resting ? 'lifted' : lift
  // Off its outline (or with a corner up), the outline shows; on it, the die-cut edge covers it.
  const away = status !== 'sheet' || lift !== 'down'
  const onWall = goingTo === 'wall'
  const grabbable = !reduced && (status === 'sheet' || status === 'hand')
  const label = onWall ? STICK_IT_ON.removeLabel(food.name, food.kcal) : STICK_IT_ON.addLabel(food.name, food.kcal)
  const outline = STICKERS[id].outline

  return (
    <span ref={homeRef} {...sx(styles.home)} style={{ width, height }} data-piece-home={id}>
      <svg
        {...sx(styles.outline, !away && styles.hidden)}
        viewBox={`0 0 1 ${height / width}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <path d={outline} {...sx(styles.outlineTint)} />
        <path d={outline} {...sx(styles.outlineLine)} vectorEffect="non-scaling-stroke" />
      </svg>
      <motion.button
        ref={buttonRef}
        type="button"
        {...sx(
          styles.button,
          status === 'wall' ? styles.ringOnWall : styles.ringOnSheet,
          grabbable && styles.grabbable,
          status === 'hand' && styles.grabbing,
        )}
        style={{
          x,
          y,
          scale,
          rotate,
          // Inline, because the site's unlayered `button { touch-action }` beats a layered rule.
          // Only a sticker that can be picked up holds the touch; everywhere else the page scrolls.
          touchAction: grabbable ? 'none' : 'manipulation',
          zIndex: status === 'hand' ? 80 : status === 'air' ? 60 : status === 'wall' ? 2 + order : 1,
        }}
        aria-pressed={onWall}
        aria-label={label}
        data-piece={id}
        data-status={status}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endDrag(event, false)}
        onPointerCancel={(event) => endDrag(event, true)}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setHovered(true)
        }}
        onPointerLeave={() => setHovered(false)}
      >
        {/* The fold's box is the padded file's, so no shadow is clipped by the peel. */}
        <span {...sx(styles.padded)} style={{ left: -padX, top: -padY }}>
          <Fold width={width + 2 * padX} height={height + 2 * padY} depth={depth} mask={stickerFallbackSrc(id, 'face')}>
            <span {...sx(styles.inner)} style={{ left: padX, top: padY }}>
              <Sticker ref={sticker} id={id} width={width} tilt={0} state={shown} decorative sizes={sizes} />
            </span>
          </Fold>
        </span>
      </motion.button>
    </span>
  )
}

const styles = stylex.create({
  home: {
    position: 'relative',
    display: 'block',
    flexShrink: 0,
  },
  hidden: { visibility: 'hidden' },
  outline: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
    pointerEvents: 'none',
  },
  outlineTint: {
    fill: 'var(--lb-ink)',
    fillOpacity: 0.06,
    stroke: 'none',
  },
  outlineLine: {
    fill: 'none',
    stroke: 'var(--lb-ink)',
    strokeOpacity: 0.3,
    strokeWidth: '1.5px',
    strokeDasharray: '6 5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  button: {
    position: 'absolute',
    inset: 0,
    display: 'block',
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: '10px',
    backgroundColor: 'transparent',
    color: 'inherit',
    appearance: 'none',
    cursor: 'pointer',
    touchAction: 'manipulation',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    WebkitTapHighlightColor: 'transparent',
    transformOrigin: '50% 50%',
    outlineWidth: '3px',
    outlineOffset: '3px',
    outlineStyle: { default: 'none', ':focus-visible': 'solid' },
    // A narrow sticker on a small phone still has a 44px target.
    '::after': {
      content: '""',
      position: 'absolute',
      insetInline: 'min(0px, (100% - 44px) / 2)',
      insetBlock: 'min(0px, (100% - 44px) / 2)',
    },
  },
  // On the sheet the ring is the page's tomato. On the wall a sticker lies half on the tomato
  // field and half on paper, so its ring is ink, which reads on both (4.1:1 and 15.6:1).
  ringOnSheet: { outlineColor: 'var(--lb-tomato)' },
  ringOnWall: { outlineColor: 'var(--lb-ink)' },
  grabbable: {
    cursor: { default: 'pointer', '@media (hover: hover) and (pointer: fine)': 'grab' },
  },
  grabbing: {
    cursor: { default: 'pointer', '@media (hover: hover) and (pointer: fine)': 'grabbing' },
  },
  padded: {
    position: 'absolute',
    display: 'block',
    pointerEvents: 'none',
  },
  inner: {
    position: 'absolute',
    display: 'block',
  },
})
