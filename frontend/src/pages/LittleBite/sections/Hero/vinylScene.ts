import type { StickerHandle } from '../../foundation/Sticker'
import { STICKERS, stickerBleed, type FoodId } from '../../foundation/stickers'
import {
  curlFor,
  curlRadius,
  hitTest,
  outlineShape,
  peeledFraction,
  peelFor,
  support,
  toLocal,
  turnedHalf,
  vectorToLocal,
  type Peel,
  type Placed,
  type Shape,
  type Vec,
} from '../../foundation/vinyl/geometry'
import { grabbable, heapReducer, initialHeap, invited, type HeapEvent, type HeapState } from '../../foundation/vinyl/machine'
import { HELD_SCALE, poseAtRest, restingPose, stepPose, stepSpring, type CurlPose, type Pose, type Spring } from '../../foundation/vinyl/pose'
import { BACKING, createRenderer, type DrawSticker, type Light, type Renderer, type VinylTextures } from '../../foundation/vinyl/renderer'
import type { HeapPlace, HeapTable } from './heap'
import { leanFor } from './heroLogic'

/*
 * The vinyl heap's scene: the machine, the poses, the pointer and the light, drawn by
 * `renderer.ts` on one canvas that covers the hero. Imperative on purpose: a frame touches no
 * React state, and the loop runs only while something moves and the hero is on screen.
 *
 * The DOM keeps every place: a ghost until the canvas draws the sticker there, then hidden in that
 * same frame. Disposing gives every place back.
 */

export interface SceneOptions {
  table: HeapTable
  /** The stickers are already on the page (coming back to the route). */
  arrived: boolean
  /** Whether the table's invitation still stands (no sticker has been touched on this page load). */
  inviting: boolean
  /** Covers the hero; the canvas goes in here. */
  host: HTMLElement
  /** The hero: takes the pointer, and bounds a carried sticker. */
  bounds: HTMLElement
  /** The heap's box, the table's frame. */
  box: HTMLElement
  handles: Partial<Record<FoodId, StickerHandle>>
  places: Partial<Record<FoodId, HTMLElement>>
  onReady(): void
  onFail(error: unknown): void
  /** The first touch of any sticker: the invitation is answered. */
  onTouched(): void
}

export interface Scene {
  /** Press the heap on: each place `delays[i]` ms from now, in table order. */
  arrive(delays: readonly number[]): void
  dispose(): void
}

interface Item {
  id: FoodId
  place: HeapPlace
  aspect: number
  bleed: number
  outline: string
  /** Die-cut px. */
  w: number
  h: number
  shape: Shape
  /** The curl's radius at full size. */
  radius: number
  textures: VinylTextures | null
  pose: Pose
  drawn: boolean
  /** While peeling: how this grab peels, and the curl under the pointer. */
  peel: Peel | null
  curl: CurlPose | null
  /** The table's invitation, when it is this sticker: the corner it rests with lifted. */
  invite: CurlPose | null
}

interface Gesture {
  id: FoodId
  pointerId: number
  touch: boolean
  start: Vec
  live: boolean
  grab: Vec
  last: Vec
  lastT: number
  vx: number
  target: Vec
}

const RAD = Math.PI / 180
/** Movement before a press becomes a peel: a mouse at once, a finger only once it is clearly sideways. */
const MOUSE_SLOP = 4
const TOUCH_SLOP = 10
/** A second click this soon on the same sticker sends it home. */
const DOUBLE_MS = 400
/** How far a carried sticker may be pulled past the hero's edge, as motion's `dragElastic`. */
const ELASTIC = 0.12
/** The lift image's baked drop: 0.04 of the food's long edge, which is the die-cut's less its border. */
const DROP = 0.036
const INTERACTIVE = 'a, button, input, textarea, select, summary, [role="button"], [tabindex]'
/** The lamp's reflection: soft half-widths across and along the band, of the heap's width. */
const BAND_ACROSS = 0.075
const BAND_ALONG = 0.6
/** How far off the heap, of its width, a fine pointer still draws the lamp after it. */
const FOLLOW_REACH = 0.35
/** Across the band, down and to the right: the way the lamp's one sweep over the heap travels. */
const SWEEP_WAY = { x: 0.643, y: 0.766 }
/** The sweep: how far it starts up and to the left of the band's rest (of the heap's width), its wait after the heap is down, and its length. */
const SWEEP = { reach: 0.75, delay: 250, ms: 1100 }

export function startScene(o: SceneOptions): Scene {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', pointerEvents: 'none' })
  o.host.appendChild(canvas)
  const made = createRenderer(canvas)
  if (!made) {
    canvas.remove()
    throw new Error('vinyl: no WebGL2')
  }
  const renderer: Renderer = made

  const fine = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  const night = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
  let heap: HeapState<FoodId> = initialHeap(o.table.places, o.arrived, o.inviting ? o.table.invite.id : null)
  const items = {} as Record<FoodId, Item>
  for (const place of o.table.places) {
    const meta = STICKERS[place.id]
    items[place.id] = {
      id: place.id,
      place,
      aspect: meta.w / meta.h,
      bleed: stickerBleed(place.id),
      outline: meta.outline,
      w: 0,
      h: 0,
      shape: [],
      radius: 0,
      textures: null,
      pose: restingPose({ x: 0, y: 0 }, heap.stickers[place.id].phase.kind),
      drawn: false,
      peel: null,
      curl: null,
      invite: null,
    }
  }

  let view = { w: 1, h: 1 }
  let frame = { x: 0, y: 0, w: 1, h: 1 }
  const measure = () => {
    const host = o.host.getBoundingClientRect()
    const box = o.box.getBoundingClientRect()
    view = { w: host.width, h: host.height }
    frame = { x: box.left - host.left, y: box.top - host.top, w: box.width, h: box.height }
    for (const item of Object.values(items)) {
      item.w = item.place.width * frame.w
      item.h = item.w / item.aspect
      item.shape = outlineShape(item.outline, item.w, item.h)
      item.radius = curlRadius(item.w, item.h)
    }
    // The invitation: a corner lifted a little, rolled tighter than a peel, the way a grab there would peel it.
    const { invite } = o.table
    const invitee = items[invite.id]
    if (invitee) {
      const corner = { x: invite.at[0] * invitee.w, y: invite.at[1] * invitee.h }
      const reach = invite.reach * Math.min(invitee.w, invitee.h)
      const { n } = peelFor(invitee.shape, corner, { x: 0, y: 0 }, invitee.radius)
      invitee.invite = { n, reach, radius: Math.min(0.7 * invitee.radius, 0.2 * reach) }
    }
    renderer.resize(view.w, view.h, Math.min(window.devicePixelRatio || 1, 2))
  }
  const toPx = (at: Vec): Vec => ({ x: frame.x + at.x * frame.w, y: frame.y + at.y * frame.h })
  const toFrac = (p: Vec): Vec => ({ x: (p.x - frame.x) / frame.w, y: (p.y - frame.y) / frame.h })
  const scenePoint = (e: { clientX: number; clientY: number }): Vec => {
    const host = o.host.getBoundingClientRect()
    return { x: e.clientX - host.left, y: e.clientY - host.top }
  }
  const angleOf = (item: Item) => (item.place.tilt + item.pose.lean.x) * RAD
  const placedOf = (item: Item): Placed => ({ cx: item.pose.x.x, cy: item.pose.y.x, angle: angleOf(item), scale: item.pose.scale.x })

  // The light: a soft key over the page, its band at rest across the first food pressed on, the
  // heap's centrepiece. It follows a fine pointer; on touch it follows the scroll. Once the heap is
  // down its band sweeps in over it from the top left, once, unless a pointer has taken the light first.
  const lightZ = () => Math.max(300, frame.w * 0.55)
  const lead = o.table.places[0]
  const restingLight = (): Vec => ({ x: frame.x + frame.w * lead.x, y: frame.y + frame.h * lead.y + window.scrollY * 1.1 })
  let lightTarget: Vec | null = null
  let light: { x: Spring; y: Spring } | null = null
  /**
   * Where a fine pointer puts the lamp: over the heap, under the pointer; off it, back toward the
   * rest the further away it is, so a pointer reading the words never leaves the heap unlit. Null
   * when the pointer is well clear of the heap.
   */
  const lampFor = (p: Vec): Vec | null => {
    const outX = Math.max(frame.x - p.x, 0, p.x - frame.x - frame.w)
    const outY = Math.max(frame.y - p.y, 0, p.y - frame.y - frame.h)
    const u = Math.min(1, Math.hypot(outX, outY) / (FOLLOW_REACH * frame.w))
    if (u >= 1) return null
    const follow = 1 - u * u * (3 - 2 * u)
    const rest = restingLight()
    return { x: rest.x + (p.x - rest.x) * follow, y: rest.y + (p.y - rest.y) * follow }
  }
  let sweep: 'waiting' | { at: number } | 'done' = 'waiting'

  let disposed = false
  let raf = 0
  let last = 0
  let visible = true
  let ready = false
  let arrivals: { at: number; delays: readonly number[]; next: number } | null = null
  let gesture: Gesture | null = null
  let lastClick: { id: FoodId; t: number } | null = null
  /** The sticker under a fine pointer, standing a little off the page. */
  let hovered: FoodId | null = null
  /** Just pressed or let go of: it stays down until the pointer has left it, as the DOM's does. */
  let quiet: FoodId | null = null

  const send = (event: HeapEvent<FoodId>) => {
    const before = heap.invite
    heap = heapReducer(heap, event)
    if (before !== null && heap.invite === null) o.onTouched()
  }

  const kick = () => {
    if (!raf && visible && ready && !disposed) raf = requestAnimationFrame(tick)
  }

  const fail = (error: unknown) => {
    if (disposed) return
    dispose()
    o.onFail(error)
  }

  const heldTarget = (item: Item, p: Vec, grab: Vec): Vec => {
    const angle = angleOf(item)
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const gx = grab.x * HELD_SCALE
    const gy = grab.y * HELD_SCALE
    const raw = { x: p.x - (gx * c - gy * s), y: p.y - (gx * s + gy * c) }
    // Inside the hero, with its shadow, as motion's drag constraints do it.
    const half = turnedHalf(item.w * HELD_SCALE * (1 + item.bleed), item.h * HELD_SCALE * (1 + item.bleed), angle)
    const lo = { x: half.x, y: half.y }
    const hi = { x: view.w - half.x, y: view.h - half.y - 12 }
    const clamp = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.min(b, Math.max(a, v)))
    const held = { x: clamp(raw.x, lo.x, hi.x), y: clamp(raw.y, lo.y, hi.y) }
    return held
  }

  const elastic = (item: Item, p: Vec, grab: Vec): Vec => {
    const held = heldTarget(item, p, grab)
    const angle = angleOf(item)
    const gx = grab.x * HELD_SCALE
    const gy = grab.y * HELD_SCALE
    const raw = { x: p.x - (gx * Math.cos(angle) - gy * Math.sin(angle)), y: p.y - (gx * Math.sin(angle) + gy * Math.cos(angle)) }
    return { x: held.x + (raw.x - held.x) * ELASTIC, y: held.y + (raw.y - held.y) * ELASTIC }
  }

  const drawOf = (item: Item): DrawSticker | null => {
    if (!item.textures) return null
    const { pose } = item
    const curled = pose.reach.x > 0.05
    return {
      textures: item.textures,
      cx: pose.x.x,
      cy: pose.y.x,
      angle: angleOf(item),
      scale: pose.scale.x,
      lift: Math.max(0, pose.lift.x),
      halfW: item.w / 2,
      halfH: item.h / 2,
      bleed: item.bleed,
      drop: DROP * Math.max(item.w, item.h),
      curl: curled
        ? { nx: pose.n.x, ny: pose.n.y, d: support(item.shape, pose.n) - pose.reach.x, radius: pose.radius, reach: pose.reach.x }
        : { nx: 1, ny: 0, d: 1e6, radius: 0, reach: 0 },
    }
  }

  function tick(now: number) {
    raf = 0
    if (disposed) return
    try {
      const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60
      last = now
      let busy = false

      if (arrivals) {
        while (arrivals.next < arrivals.delays.length && now - arrivals.at >= arrivals.delays[arrivals.next]) {
          send({ type: 'arrive', id: o.table.places[arrivals.next].id })
          arrivals.next += 1
        }
        if (arrivals.next >= arrivals.delays.length) arrivals = null
        else busy = true
      }

      const list: DrawSticker[] = []
      const inviting = invited(heap)
      for (const id of heap.order) {
        const item = items[id]
        const sticker = heap.stickers[id]
        const held = gesture?.id === id && sticker.phase.kind === 'held'
        const rest = id === inviting ? (item.invite ?? undefined) : undefined
        const hover = id === hovered
        const step = stepPose(
          item.pose,
          sticker.phase,
          {
            target: held && gesture ? gesture.target : toPx(sticker.at),
            lean: held && gesture ? leanFor(gesture.vx) : 0,
            curl: sticker.phase.kind === 'peeling' ? (item.curl ?? undefined) : undefined,
            rest,
            hover,
          },
          dt,
        )
        item.pose = step.pose
        // A phase that changes may change what the others rest at (the invitation): one more frame.
        if (step.settled) {
          send({ type: 'settled', id })
          busy = true
        }
        const phase = heap.stickers[id].phase
        if (!poseAtRest(item.pose, phase, rest, hover)) busy = true
        if (phase.kind === 'ghost') continue
        const draw = drawOf(item)
        if (!draw) continue
        list.push(draw)
        if (!item.drawn) {
          // The DOM place goes in the frame the canvas first draws its sticker.
          item.drawn = true
          const el = o.places[id]
          if (el) el.style.visibility = 'hidden'
        }
      }

      if (lightTarget) sweep = 'done'
      if (sweep === 'waiting' && !arrivals && heap.order.every((id) => heap.stickers[id].phase.kind !== 'ghost')) {
        sweep = { at: now + SWEEP.delay }
      }
      const target = lightTarget ?? restingLight()
      if (sweep !== 'done') {
        // Until it has swept in, the band lies off the heap; sweeping, it is where the clock says.
        const t = sweep === 'waiting' ? 0 : Math.min(1, Math.max(0, (now - sweep.at) / SWEEP.ms))
        const away = (1 - (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2)) * SWEEP.reach * frame.w
        light = { x: { x: target.x - SWEEP_WAY.x * away, v: 0 }, y: { x: target.y - SWEEP_WAY.y * away, v: 0 } }
        if (t >= 1) sweep = 'done'
        else if (sweep !== 'waiting') busy = true
      } else {
        if (!light) light = { x: { x: target.x, v: 0 }, y: { x: target.y, v: 0 } }
        light = { x: stepSpring(light.x, target.x, 'follow', dt), y: stepSpring(light.y, target.y, 'follow', dt) }
        if (Math.abs(light.x.x - target.x) > 0.5 || Math.abs(light.y.x - target.y) > 0.5 || Math.abs(light.x.v) + Math.abs(light.y.v) > 2) busy = true
      }
      const lit: Light = {
        x: light.x.x,
        y: light.y.x,
        z: lightZ(),
        eyeX: frame.x + frame.w / 2,
        eyeY: frame.y + frame.h / 2,
        across: BAND_ACROSS * frame.w,
        along: BAND_ALONG * frame.w,
      }

      renderer.draw(list, lit, night?.matches ? BACKING.night : BACKING.day)
      if (busy || gesture?.live) kick()
      // Idle: the next frame starts its clock afresh.
      else last = 0
    } catch (error) {
      fail(error)
    }
  }

  // Pointer.
  const candidates = () =>
    heap.order
      .map((id) => items[id])
      .filter((item) => item.drawn && heap.stickers[item.id].phase.kind !== 'ghost')
      .map((item) => ({ item, placed: placedOf(item), shape: item.shape }))

  const setCursor = (cursor: string) => {
    o.bounds.style.cursor = cursor
  }

  const setHover = (id: FoodId | null) => {
    if (quiet !== null && id !== quiet) quiet = null
    const next = id === quiet ? null : id
    if (next === hovered) return
    hovered = next
    kick()
  }

  const onDown = (e: PointerEvent) => {
    if (!ready || gesture || (e.pointerType === 'mouse' && e.button !== 0)) return
    if (e.target instanceof Element && e.target.closest(INTERACTIVE)) return
    const p = scenePoint(e)
    const hit = hitTest(candidates(), p)
    if (!hit || !grabbable(heap.stickers[hit.item.id].phase)) return
    const touch = e.pointerType === 'touch'
    send({ type: 'touch', id: hit.item.id })
    // Pressed, it goes down onto the page before it peels.
    quiet = hit.item.id
    hovered = null
    kick()
    gesture = { id: hit.item.id, pointerId: e.pointerId, touch, start: p, live: false, grab: { x: 0, y: 0 }, last: p, lastT: e.timeStamp, vx: 0, target: p }
    if (!touch) {
      // No text selection under the sticker while it is in the hand.
      e.preventDefault()
      o.bounds.setPointerCapture?.(e.pointerId)
    }
  }

  const begin = (g: Gesture, e: PointerEvent, p: Vec): boolean => {
    const item = items[g.id]
    if (!grabbable(heap.stickers[g.id].phase)) return false
    const placed = placedOf(item)
    const grab = toLocal(placed, g.start)
    const hint = vectorToLocal(placed, { x: p.x - g.start.x, y: p.y - g.start.y })
    // An edge already up (the invitation, or a slap back still settling) carries on when the grab is on its side.
    const { pose } = item
    const lifted = pose.reach.x > 0.5 && grab.x * pose.n.x + grab.y * pose.n.y >= 0
    item.peel = peelFor(item.shape, grab, hint, item.radius, lifted ? { n: pose.n, reach: pose.reach.x, radius: pose.radius } : undefined)
    send({ type: 'grab', id: g.id, grab })
    g.live = true
    g.grab = grab
    item.curl = null
    if (g.touch) o.bounds.setPointerCapture?.(e.pointerId)
    setCursor('grabbing')
    return true
  }

  const onMove = (e: PointerEvent) => {
    const p = scenePoint(e)
    const g = gesture
    if (!g || e.pointerId !== g.pointerId) {
      if (fine && e.pointerType === 'mouse' && visible) {
        lightTarget = lampFor(p)
        const hit = ready ? hitTest(candidates(), p) : null
        const over = hit && grabbable(heap.stickers[hit.item.id].phase) ? hit.item.id : null
        setCursor(over ? 'grab' : '')
        setHover(over)
        kick()
      }
      return
    }
    const dt = Math.max(1, e.timeStamp - g.lastT) / 1000
    g.vx = g.vx * 0.6 + ((p.x - g.last.x) / dt) * 0.4
    g.last = p
    g.lastT = e.timeStamp
    if (fine && !g.touch) lightTarget = lampFor(p)
    if (!g.live) {
      const dx = p.x - g.start.x
      const dy = p.y - g.start.y
      if (g.touch) {
        // Up and down is the page's: let it scroll. Sideways, on a sticker, is a peel.
        if (Math.abs(dy) > TOUCH_SLOP && Math.abs(dy) >= Math.abs(dx)) {
          gesture = null
          return
        }
        if (Math.abs(dx) < TOUCH_SLOP || Math.abs(dx) < 1.2 * Math.abs(dy)) return
      } else if (Math.hypot(dx, dy) < MOUSE_SLOP) return
      if (!begin(g, e, p)) {
        gesture = null
        return
      }
    }
    const item = items[g.id]
    const phase = heap.stickers[g.id].phase
    if (phase.kind === 'peeling' && item.peel) {
      const pull = vectorToLocal(placedOf(item), { x: p.x - g.start.x, y: p.y - g.start.y })
      const curl = curlFor(item.shape, item.peel, pull)
      item.curl = { n: curl.n, reach: curl.reach, radius: curl.radius }
      send({ type: 'pull', id: g.id, pull, peeled: peeledFraction(item.shape, curl) })
    }
    if (heap.stickers[g.id].phase.kind === 'held') {
      g.target = elastic(item, p, g.grab)
      send({ type: 'move', id: g.id, at: toFrac(heldTarget(item, p, g.grab)) })
    }
    kick()
  }

  const end = (e: PointerEvent, cancelled: boolean) => {
    const g = gesture
    if (!g || e.pointerId !== g.pointerId) return
    gesture = null
    if (o.bounds.hasPointerCapture?.(e.pointerId)) o.bounds.releasePointerCapture(e.pointerId)
    if (g.live) {
      send({ type: 'release', id: g.id })
      items[g.id].curl = null
      items[g.id].peel = null
      setCursor(fine ? 'grab' : '')
    } else if (!cancelled) {
      // A click, or a tap: two on the same sticker send it home.
      const t = e.timeStamp
      if (lastClick && lastClick.id === g.id && t - lastClick.t < DOUBLE_MS) {
        send({ type: 'home', id: g.id })
        lastClick = null
      } else {
        lastClick = { id: g.id, t }
      }
    }
    kick()
  }
  const onUp = (e: PointerEvent) => end(e, false)
  const onCancel = (e: PointerEvent) => end(e, true)
  const onContextMenu = (e: Event) => {
    if (gesture?.live) e.preventDefault()
  }
  const onScroll = () => {
    if (!fine && visible) kick()
  }
  const onLeave = () => {
    if (gesture) return
    setCursor('')
    setHover(null)
  }

  const onScheme = () => kick()

  const onLost = (e: Event) => {
    e.preventDefault()
    fail(new Error('vinyl: context lost'))
  }

  const previousTouchAction = o.bounds.style.touchAction
  // Up and down scrolls the page; sideways on a sticker reaches the scene.
  o.bounds.style.touchAction = 'pan-y pinch-zoom'
  o.bounds.addEventListener('pointerdown', onDown)
  o.bounds.addEventListener('pointerup', onUp)
  o.bounds.addEventListener('pointercancel', onCancel)
  o.bounds.addEventListener('contextmenu', onContextMenu)
  o.bounds.addEventListener('pointerleave', onLeave)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('scroll', onScroll, { passive: true })
  canvas.addEventListener('webglcontextlost', onLost)
  night?.addEventListener('change', onScheme)

  const resized = new ResizeObserver(() => {
    measure()
    for (const id of heap.order) {
      const sticker = heap.stickers[id]
      if (sticker.phase.kind === 'down' || sticker.phase.kind === 'ghost') {
        const at = toPx(sticker.at)
        items[id].pose = { ...items[id].pose, x: { x: at.x, v: 0 }, y: { x: at.y, v: 0 } }
      }
    }
    light = null
    // Draw now: a resize clears the canvas.
    if (ready && !raf) tick(performance.now())
  })
  resized.observe(o.host)
  resized.observe(o.box)

  const seen = new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting)
    if (visible) kick()
  })
  seen.observe(o.bounds)

  measure()
  for (const id of heap.order) {
    const at = toPx(heap.stickers[id].at)
    items[id].pose = restingPose(at, heap.stickers[id].phase.kind)
  }

  // Textures: the DOM stickers' own images, already chosen for this width and density and decoded.
  const sources = (id: FoodId) => {
    const handle = o.handles[id]
    const face = handle?.face.querySelector('img') ?? null
    const lift = handle?.lift instanceof HTMLImageElement ? handle.lift : null
    return { handle, face, lift }
  }
  const loaded = (img: HTMLImageElement) =>
    img.complete && img.naturalWidth > 0
      ? img.decode().catch(() => undefined)
      : new Promise<void>((done) => {
          img.addEventListener('load', () => void img.decode().catch(() => undefined).then(done), { once: true })
          img.addEventListener('error', () => done(), { once: true })
        })

  const reuploads: (() => void)[] = []
  const load = async () => {
    await Promise.all(
      o.table.places.map(async ({ id }) => {
        const { handle, face, lift } = sources(id)
        if (!handle || !face) throw new Error(`vinyl: no image for ${id}`)
        await Promise.all([handle.decoded, lift ? loaded(lift) : undefined])
      }),
    )
    if (disposed) return
    for (const { id } of o.table.places) {
      const { face, lift } = sources(id)
      if (!face) continue
      const item = items[id]
      item.textures = renderer.upload(face, lift && lift.naturalWidth > 0 ? lift : null)
      // A wider window may bring a larger file from the srcset: take it when it has loaded.
      const refresh = () => {
        if (disposed || !face.complete || face.naturalWidth === 0) return
        item.textures = renderer.upload(face, lift && lift.naturalWidth > 0 ? lift : null, item.textures ?? undefined)
        kick()
      }
      face.addEventListener('load', refresh)
      lift?.addEventListener('load', refresh)
      reuploads.push(() => {
        face.removeEventListener('load', refresh)
        lift?.removeEventListener('load', refresh)
      })
    }
    ready = true
    tick(performance.now())
    if (!disposed) o.onReady()
  }
  load().catch(fail)

  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(raf)
    raf = 0
    resized.disconnect()
    seen.disconnect()
    o.bounds.removeEventListener('pointerdown', onDown)
    o.bounds.removeEventListener('pointerup', onUp)
    o.bounds.removeEventListener('pointercancel', onCancel)
    o.bounds.removeEventListener('contextmenu', onContextMenu)
    o.bounds.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('scroll', onScroll)
    canvas.removeEventListener('webglcontextlost', onLost)
    night?.removeEventListener('change', onScheme)
    for (const off of reuploads) off()
    o.bounds.style.touchAction = previousTouchAction
    o.bounds.style.cursor = ''
    for (const item of Object.values(items)) {
      if (item.textures) renderer.release(item.textures)
      const el = o.places[item.id]
      if (el) el.style.visibility = ''
    }
    renderer.dispose()
    canvas.remove()
  }

  return {
    arrive(delays) {
      arrivals = { at: performance.now(), delays, next: 0 }
      last = 0
      kick()
    },
    dispose,
  }
}
