import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react'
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
 * One food sticker of Stick it on, kept in one element wherever it is, so the focus on it goes
 * with it. A sticker from the sheet is a <button> that lives in its cell and is carried onto the
 * page by a transform; at rest there it has no transform at all, so the first frame is plain
 * layout. The two already on the page live at their spots on the wall: they can be moved by
 * hand, never taken off, so they are not controls.
 *
 * The scene owns where it goes (`fly`, `rest`) and what the hand means (`aim`, `onDrop`); this
 * owns how it moves: the peel, the arc, the lean of a sticker in the hand, the press.
 */

export interface PieceHandle {
  /** The home's own level box, never transformed: measure from this. */
  home: HTMLElement | null
  /** Carry the sticker to `to`. Resolves at touchdown; `press` is the scene's next call. */
  fly(move: Move, to: Pose, reduced: boolean): Promise<void>
  /** Press it on where it is. */
  press(): Promise<void>
  /** It is back in its outline without a press (let go of over nothing). */
  down(): void
  /** Lay it at `to` in one frame, if it is at rest (a resize moved its place). */
  rest(to: Pose): void
}

/** How a sticker in the hand looks over a point: its die-cut's width, px, and its tilt. */
export interface Aim {
  width: number
  rotate: number
}

/** Where and how the hand let go: viewport px. */
export interface Letgo {
  /** The pointer. */
  clientX: number
  clientY: number
  /** The sticker's centre. */
  centreX: number
  centreY: number
  /** Thrown up the screen. */
  flicked: boolean
  /** Carried at all; a sticker picked up and put down where it lay was not. */
  moved: boolean
  /** The browser took the pointer away (a scroll, a system gesture). */
  cancelled: boolean
}

export interface PieceProps {
  id: FoodId
  /** The die-cut's box at home, px. */
  width: number
  height: number
  status: Place | 'air' | 'hand'
  /** Where it will lie once the air is clear. */
  goingTo: Place
  /** Its place in the stack: on the page the last pressed on is on top, in the air the last to leave. */
  layer: number
  reduced: boolean
  sizes: string
  /** One of the two already on the page: home is its spot there, where it lies at `homeTilt`. */
  fixed?: boolean
  homeTilt?: number
  /** The section's one still invitation: resting on the sheet with a corner up. */
  invite?: boolean
  onToggle(id: FoodId): void
  canGrab(id: FoodId): boolean
  onGrab(id: FoodId): void
  aim(id: FoodId, clientX: number, clientY: number): Aim
  onDrop(id: FoodId, letgo: Letgo): void
  /** An arrow key on a sticker on the page: move it by this many px. */
  onNudge(id: FoodId, dx: number, dy: number): void
  ref?: Ref<PieceHandle>
}

/** Fold depth of a sticker peeled and ready to leave. */
const PEEL = 0.38
/**
 * Fold depth of the edge left up as an invitation. The fold starts at the padded file's corner,
 * which on a round sticker is clear of the die-cut for the first 0.22 or so.
 */
const INVITE = 0.27
/** px a mouse travels before a press becomes a drag. */
const SLOP = 6
/** px a finger travels before a touch becomes a drag. */
const TOUCH_SLOP = 10
/** px per second, upward: a flick at the page. */
const FLICK = 600
/** The arc of a tapped sticker's flight, px. */
const ARC = 80
/** Nearer than this, a sticker let go of settles into place instead of flying there, px. */
const SETTLE = 48
/** What an arrow key does to a focused sticker on the page, px. */
const NUDGE: Record<string, readonly [number, number]> = {
  ArrowLeft: [-8, 0],
  ArrowRight: [8, 0],
  ArrowUp: [0, -8],
  ArrowDown: [0, 8],
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const mix = (from: number, to: number, t: number) => from + (to - from) * t

/** A press on the sticker, from pointer down until it is let go of. */
interface Press {
  pointer: number
  touch: boolean
  /** Where it began, page px. */
  startX: number
  startY: number
  /** The pointer now, page px and viewport px. */
  pageX: number
  pageY: number
  clientX: number
  clientY: number
  /** `press`: not yet a drag. `held`: in the hand. */
  phase: 'press' | 'held'
  moved: boolean
  /** In the hand: the home's centre and the point of the sticker under the pointer at scale 1, page px. */
  home?: { x: number; y: number }
  grip?: { x: number; y: number }
  aim?: Aim
  stop?: () => void
}

export function Piece({
  id,
  width,
  height,
  status,
  goingTo,
  layer,
  reduced,
  sizes,
  fixed = false,
  homeTilt = 0,
  invite = false,
  onToggle,
  canGrab,
  onGrab,
  aim,
  onDrop,
  onNudge,
  ref,
}: PieceProps) {
  const food = FOODS[id]
  const homeRef = useRef<HTMLSpanElement>(null)
  const rootRef = useRef<HTMLElement | null>(null)
  const sticker = useRef<StickerHandle>(null)

  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const scale = useMotionValue(1)
  const tilt = useMotionValue(homeTilt)
  // In the hand a sticker turns toward its travel, and comes level again when it stops.
  const leanTo = useMotionValue(0)
  const lean = useSpring(leanTo, springs.follow)
  const rotate = useTransform(() => tilt.get() + lean.get())
  // The invitation is there from the first frame: a corner at rest, not an entrance.
  const depth = useMotionValue(invite && status === 'sheet' ? INVITE : 0)

  // What the sticker's two layers show: down, lifted (in the air, under the pointer) or held.
  const [lift, setLift] = useState<StickerState>('down')
  const [hovered, setHovered] = useState(false)
  const running = useRef<AnimationPlaybackControls[]>([])
  const moving = useRef(false)

  const promote = (on: boolean) => {
    if (rootRef.current) rootRef.current.style.willChange = on ? 'transform' : ''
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

  // The invitation ends at the visitor's first reach for any sticker: the corner lies down,
  // unless a flight has taken it on from where it is.
  useEffect(() => {
    if (invite || status === 'air' || depth.get() === 0) return
    if (reduced) {
      depth.set(0)
      return
    }
    const controls = animate(depth, 0, springs.snappy)
    return () => controls.stop()
  }, [invite, status, reduced, depth])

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
          const reach = Math.hypot(to.x - x.get(), to.y - y.get())
          if (move.from === 'hand' && (move.to === 'sheet' || reach < SETTLE)) {
            // Let go of where it goes, or over nothing: it settles straight into place.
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

  /* ── The hand ─────────────────────────────────────────────── */

  const press = useRef<Press | null>(null)
  const swallowClick = useRef(false)
  const calm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(
    () => () => {
      clearTimeout(calm.current)
      press.current?.stop?.()
    },
    [],
  )

  /** The sticker follows the hand: the point under the pointer stays under it as the sticker grows. */
  const follow = () => {
    const now = press.current
    if (!now?.home || !now.grip) return
    const size = scale.get()
    x.set(now.pageX - now.grip.x * size - now.home.x)
    y.set(now.pageY - now.grip.y * size - now.home.y)
  }

  /** Over the page a sticker in the hand takes its size and lean there; over the sheet, the sheet's. */
  const aimAt = () => {
    const now = press.current
    if (!now) return
    const next = aim(id, now.clientX, now.clientY)
    if (now.aim && Math.abs(now.aim.width - next.width) < 0.5 && now.aim.rotate === next.rotate) return
    now.aim = next
    animate(scale, next.width / width, springs.snappy)
    animate(tilt, next.rotate, springs.snappy)
  }

  const pickUp = () => {
    const now = press.current
    const home = homeRef.current
    if (!now || now.phase !== 'press' || !home) return
    if (!canGrab(id)) {
      press.current = null
      return
    }
    now.phase = 'held'
    const box = home.getBoundingClientRect()
    now.home = { x: box.left + box.width / 2 + window.scrollX, y: box.top + box.height / 2 + window.scrollY }
    // The point first touched is the one held: the sticker catches up the slop at once.
    const size = scale.get()
    now.grip = { x: (now.startX - now.home.x - x.get()) / size, y: (now.startY - now.home.y - y.get()) / size }
    now.stop = scale.on('change', follow)
    moving.current = true
    promote(true)
    onGrab(id)
    setHovered(false)
    setLift('held')
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (reduced || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (!canGrab(id)) return
    const touch = event.pointerType === 'touch'
    // A sticker is the finger's from the first touch: whichever way it sets off, it carries the
    // sticker (the gaps between the stickers still scroll the page).
    press.current = {
      pointer: event.pointerId,
      touch,
      startX: event.pageX,
      startY: event.pageY,
      pageX: event.pageX,
      pageY: event.pageY,
      clientX: event.clientX,
      clientY: event.clientY,
      phase: 'press',
      moved: false,
    }
    // Under a finger a sticker rises at once, as it does under a mouse.
    if (touch) setHovered(true)
    // So the moves keep coming when the pointer leaves the sticker's box.
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const now = press.current
    if (!now || now.pointer !== event.pointerId) return
    now.pageX = event.pageX
    now.pageY = event.pageY
    now.clientX = event.clientX
    now.clientY = event.clientY
    const dx = now.pageX - now.startX
    const dy = now.pageY - now.startY
    if (!now.moved && Math.hypot(dx, dy) >= (now.touch ? TOUCH_SLOP : SLOP)) {
      now.moved = true
      pickUp()
    }
    if (press.current?.phase !== 'held') return
    follow()
    aimAt()
    leanTo.set(clamp(x.getVelocity() * 0.02, -10, 10))
    clearTimeout(calm.current)
    calm.current = setTimeout(() => leanTo.set(0), 70)
  }

  const endPress = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const now = press.current
    if (!now || now.pointer !== event.pointerId) return
    press.current = null
    now.stop?.()
    if (now.touch) setHovered(false)
    if (now.phase !== 'held') return
    clearTimeout(calm.current)
    leanTo.set(0)
    moving.current = false
    // The click that follows this release is the end of the drag, not a tap.
    swallowClick.current = true
    setTimeout(() => {
      swallowClick.current = false
    }, 80)
    setLift('lifted')
    const box = homeRef.current?.getBoundingClientRect()
    onDrop(id, {
      clientX: event.clientX,
      clientY: event.clientY,
      centreX: (box ? box.left + box.width / 2 : event.clientX) + x.get(),
      centreY: (box ? box.top + box.height / 2 : event.clientY) + y.get(),
      flicked: y.getVelocity() < -FLICK,
      moved: now.moved,
      cancelled,
    })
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
  const away = status !== 'sheet' || lift !== 'down' || invite
  const grabbable = !reduced && status !== 'air'
  const outline = STICKERS[id].outline

  const shared = {
    ...sx(
      styles.root,
      !fixed && styles.button,
      status === 'wall' ? styles.ringOnWall : styles.ringOnSheet,
      grabbable && styles.grabbable,
      status === 'hand' && styles.grabbing,
    ),
    style: {
      x,
      y,
      scale,
      rotate,
      // Inline, because the site's unlayered `button { touch-action }` beats a layered rule. A
      // finger carries a sticker whichever way it goes; the page scrolls from around the stickers.
      touchAction: grabbable ? 'none' : 'manipulation',
      zIndex: status === 'hand' ? 80 : status === 'air' ? 60 + layer : status === 'wall' ? 2 + layer : 1,
    },
    'data-piece': id,
    'data-status': status,
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => endPress(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => endPress(event, true),
    onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse') setHovered(true)
    },
    onPointerLeave: () => setHovered(false),
    // A long press is a pick-up here, not a menu.
    onContextMenu: (event: ReactMouseEvent) => {
      if (press.current) event.preventDefault()
    },
  }

  /* The fold's box is the padded file's, so no shadow is clipped by the peel. */
  const face = (
    <span {...sx(styles.padded)} style={{ left: -padX, top: -padY }}>
      <Fold width={width + 2 * padX} height={height + 2 * padY} depth={depth} mask={stickerFallbackSrc(id, 'face')}>
        <span {...sx(styles.inner)} style={{ left: padX, top: padY }}>
          <Sticker ref={sticker} id={id} width={width} tilt={0} state={shown} decorative sizes={sizes} />
        </span>
      </Fold>
    </span>
  )

  return (
    <span ref={homeRef} {...sx(styles.home)} style={{ width, height }} data-piece-home={id}>
      {!fixed && (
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
      )}
      {fixed ? (
        <motion.span
          ref={(el: HTMLSpanElement | null) => {
            rootRef.current = el
          }}
          aria-hidden="true"
          {...shared}
        >
          {face}
        </motion.span>
      ) : (
        <motion.button
          ref={(el: HTMLButtonElement | null) => {
            rootRef.current = el
          }}
          type="button"
          aria-pressed={goingTo === 'wall'}
          aria-keyshortcuts={status === 'wall' ? 'ArrowLeft ArrowRight ArrowUp ArrowDown' : undefined}
          onKeyDown={(event) => {
            const step = status === 'wall' && !(event.altKey || event.ctrlKey || event.metaKey) ? NUDGE[event.key] : undefined
            if (!step) return
            event.preventDefault()
            onNudge(id, step[0], step[1])
          }}
          aria-label={
            goingTo === 'wall' ? STICK_IT_ON.removeLabel(food.name, food.kcal) : STICK_IT_ON.addLabel(food.name, food.kcal)
          }
          onClick={onClick}
          {...shared}
        >
          {face}
        </motion.button>
      )}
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
  root: {
    position: 'absolute',
    inset: 0,
    display: 'block',
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    touchAction: 'manipulation',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    WebkitTapHighlightColor: 'transparent',
    transformOrigin: '50% 50%',
  },
  button: {
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: '10px',
    backgroundColor: 'transparent',
    color: 'inherit',
    appearance: 'none',
    cursor: 'pointer',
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
