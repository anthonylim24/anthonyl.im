/**
 * Pointer play for Jelly bodies: grab a patch of the surface and stretch or
 * fling it (mouse/pen, or touch when `touchDrag` is on), tap to poke. Links,
 * buttons and form fields under the pointer are left alone.
 */
import * as THREE from 'three/webgpu'
import type { Jelly, Vec3 } from './jelly'

type JellyPointerOptions = {
  /** Receives the pointer events. */
  host: HTMLElement
  /**
   * The element the camera draws into, when it is not `host` (a canvas that
   * bleeds past the element taking the events). Pointer positions are read
   * against its box, so a tap lands where the body is drawn. Default: `host`.
   */
  view?: HTMLElement
  camera: THREE.Camera
  bodies: Jelly[]
  reducedMotion: boolean
  /**
   * Let touch drag the body. A touch that lands on a body doesn't scroll the
   * page; touches elsewhere still do.
   */
  touchDrag?: boolean
  /** Grab patch radius as a fraction of body radius. */
  grabRadius?: number
  /** Hit sphere around each body, as a multiple of its mean radius. */
  pickScale?: number
  /**
   * Extra reach for a pointer near a body's edge, in CSS pixels on screen
   * (mouse/pen, then touch): a press that lands just off the body still takes
   * it, while one squarely on another body wins. Default 0.
   */
  slop?: number
  touchSlop?: number
  /** How far (CSS px) a press may wander and still count as a tap. Default 6; touch defaults to the same. */
  tapMove?: number
  touchTapMove?: number
  /** A light dent where a grab lands, so a press shows at once (as a multiple of a poke). Default 0. */
  pressStrength?: number
  /** How firmly the grabbed patch follows the pointer (0..1 per substep). */
  grip?: number
  pokeStrength?: number
  /**
   * Furthest the grabbed patch may be pulled from the body's centre, in body
   * radii (a number for every body, or a function per body). The body trails
   * a fast pointer instead of tearing. Default: no limit.
   */
  maxStretch?: number | ((body: Jelly) => number)
  onPoke?: (body: Jelly, point: Vec3, pointerType: string) => void
  onGrab?: (body: Jelly) => void
  onRelease?: (body: Jelly) => void
}

export type JellyPointer = {
  /** Pointer in NDC and whether it is over the host. */
  readonly pointer: { ndc: THREE.Vector2; inside: boolean }
  /** Body currently under the pointer (null if none). */
  hovered(): Jelly | null
  grabbing(): Jelly | null
  /** Let go of whatever is held, as if the pointer came up (no poke). */
  release(): void
  dispose(): void
}

const isControl = (t: EventTarget | null) =>
  t instanceof Element && Boolean(t.closest('a, button, input, textarea, select, label, [role="button"], [data-no-jelly]'))

export function bindJellyPointer(opts: JellyPointerOptions): JellyPointer {
  const { host, camera, bodies, reducedMotion } = opts
  const view = opts.view ?? host
  const tapMove = opts.tapMove ?? 6
  const touchTapMove = opts.touchTapMove ?? tapMove
  const pressStrength = opts.pressStrength ?? 0
  const grabRadius = opts.grabRadius ?? 0.85
  const pokeStrength = opts.pokeStrength ?? 4
  const pickScale = opts.pickScale ?? 1.08
  const grip = opts.grip ?? 0.28
  const maxStretch = (body: Jelly) =>
    typeof opts.maxStretch === 'function' ? opts.maxStretch(body) : (opts.maxStretch ?? Infinity)
  const pointer = { ndc: new THREE.Vector2(), inside: false }
  const ray = new THREE.Raycaster()
  const sphere = new THREE.Sphere()
  const plane = new THREE.Plane()
  const onPlane = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const probe2 = new THREE.Vector3()
  let drag: {
    id: number
    body: Jelly
    start: THREE.Vector3
    pins: { i: number; offset: Vec3; k: number }[]
    /** Screen position at grab, and the furthest the pointer has strayed from it. */
    x0: number
    y0: number
    moved: number
    /** Body radius at grab (the live mean radius swings as it stretches). */
    radius: number
    /** Most the press may wander and still be a tap. */
    tapMove: number
  } | null = null

  /** Aim the ray at a client point, read against the box the camera draws into. */
  const aim = (clientX: number, clientY: number) => {
    const r = view.getBoundingClientRect()
    pointer.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(pointer.ndc, camera)
    return r.height
  }
  /** Edge slop for this press, in CSS px, and the view's height to turn it into world units. */
  let slopPx = 0
  let viewH = 1
  const setPointer = (e: PointerEvent) => {
    viewH = aim(e.clientX, e.clientY)
    slopPx = (e.pointerType === 'touch' ? opts.touchSlop : opts.slop) ?? 0
    pointer.inside = true
  }
  /** World units per CSS pixel at a body's depth (perspective or orthographic). */
  const worldPerPx = (c: Vec3) => {
    probe.set(c[0], c[1], c[2]).project(camera)
    probe2.copy(probe)
    probe2.y += 2 / Math.max(1, viewH)
    return probe.unproject(camera).distanceTo(probe2.unproject(camera))
  }

  /**
   * The body under the pointer and where you touched it: the point on the ray level with the nearest
   * particle it passes close to. A bounding sphere only rules bodies out, so a long toy is not grabbed
   * by the air beside it, and a grab holds the body where the pointer is instead of jumping to a particle.
   * With slop, a press just off every body takes the one whose edge it is nearest.
   */
  const pick = (): { body: Jelly; point: THREE.Vector3; around: THREE.Vector3 } | null => {
    const { origin: o, direction: d } = ray.ray
    let found: Jelly | null = null
    let near = Infinity
    let edge: Jelly | null = null
    let edgeT = 0
    let edgeI = 0
    let edgeMiss = Infinity
    for (const body of bodies) {
      const slop = slopPx > 0 ? slopPx * worldPerPx(body.center) : 0
      sphere.center.set(...body.center)
      sphere.radius = body.radius * pickScale + slop
      if (!ray.ray.intersectsSphere(sphere)) continue
      const core = body.radius * 0.3
      const reach2 = core ** 2
      const loose2 = (core + slop) ** 2
      const x = body.x
      for (let i = 0; i < x.length; i += 3) {
        const px = x[i] - o.x
        const py = x[i + 1] - o.y
        const pz = x[i + 2] - o.z
        const t = px * d.x + py * d.y + pz * d.z
        if (t <= 0) continue
        const off2 = px * px + py * py + pz * pz - t * t
        if (off2 <= reach2) {
          if (t < near) {
            near = t
            found = body
          }
        } else if (!found && off2 <= loose2 && off2 - reach2 < edgeMiss) {
          edgeMiss = off2 - reach2
          edge = body
          edgeT = t
          edgeI = i
        }
      }
    }
    if (found) {
      const point = ray.ray.at(near, new THREE.Vector3())
      return { body: found, point, around: point }
    }
    if (!edge) return null
    // An edge grab holds the body around its nearest particle, so a small body still comes along.
    const x = edge.x
    return { body: edge, point: ray.ray.at(edgeT, new THREE.Vector3()), around: new THREE.Vector3(x[edgeI], x[edgeI + 1], x[edgeI + 2]) }
  }

  const poke = (body: Jelly, point: THREE.Vector3, pointerType: string, strength = 1) => {
    const dir = ray.ray.direction
    const s = pokeStrength * strength * body.radius
    body.impulse([point.x, point.y, point.z], [dir.x * s, dir.y * s, dir.z * s], body.radius * 0.7)
    opts.onPoke?.(body, [point.x, point.y, point.z], pointerType)
  }

  const onMove = (e: PointerEvent) => {
    setPointer(e)
    if (drag && e.pointerId === drag.id) {
      // movementX/Y read 0 for touch in some browsers, so measure from the grab point.
      drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0))
      // Hold the body where it was taken until the press is clearly a drag, so a finger's wobble doesn't tug it.
      const at = drag.moved < drag.tapMove * 0.5 ? onPlane.copy(drag.start) : ray.ray.intersectPlane(plane, onPlane)
      if (at) {
        const c = drag.body.center
        const reach = maxStretch(drag.body) * drag.radius
        const d = Math.hypot(onPlane.x - c[0], onPlane.y - c[1], onPlane.z - c[2])
        if (d > reach) {
          const k = reach / d
          onPlane.set(c[0] + (onPlane.x - c[0]) * k, c[1] + (onPlane.y - c[1]) * k, c[2] + (onPlane.z - c[2]) * k)
        }
        for (const pin of drag.pins) {
          drag.body.pin(pin.i, [onPlane.x + pin.offset[0], onPlane.y + pin.offset[1], onPlane.z + pin.offset[2]], pin.k)
        }
      }
      return
    }
    if (!reducedMotion && e.pointerType === 'mouse') host.style.cursor = pick() && !isControl(e.target) ? 'grab' : ''
  }

  const onDown = (e: PointerEvent) => {
    // One grab at a time: a second finger would take over the drag and strand the first body pinned.
    if (drag || reducedMotion || isControl(e.target) || e.button > 0) return
    setPointer(e)
    const found = pick()
    if (!found) return
    if (e.pointerType === 'touch' && !opts.touchDrag) {
      poke(found.body, found.point, e.pointerType, 0.9)
      return
    }
    e.preventDefault()
    const { body, point } = found
    camera.getWorldDirection(onPlane)
    plane.setFromNormalAndCoplanarPoint(onPlane.negate(), point)
    const r = body.radius * grabRadius
    const { around } = found
    const pins = body.within([around.x, around.y, around.z], r).map((i) => {
      const d = Math.hypot(body.x[i * 3] - around.x, body.x[i * 3 + 1] - around.y, body.x[i * 3 + 2] - around.z)
      return {
        i,
        offset: [body.x[i * 3] - point.x, body.x[i * 3 + 1] - point.y, body.x[i * 3 + 2] - point.z] as Vec3,
        k: grip * (1 - d / r) ** 3 + 0.004,
      }
    })
    drag = {
      id: e.pointerId, body, start: point.clone(), pins, x0: e.clientX, y0: e.clientY, moved: 0, radius: body.radius,
      tapMove: e.pointerType === 'touch' ? touchTapMove : tapMove,
    }
    if (pressStrength > 0) {
      // A small dent under the finger at once; the full poke still waits for the lift.
      const dir = ray.ray.direction
      const s = pokeStrength * pressStrength * body.radius
      body.impulse([point.x, point.y, point.z], [dir.x * s, dir.y * s, dir.z * s], body.radius * 0.5)
    }
    // Capture can throw if the pointer already went away (or is synthetic).
    try {
      host.setPointerCapture(e.pointerId)
    } catch {
      /* the drag still works without capture while the pointer stays over the host */
    }
    host.style.cursor = 'grabbing'
    opts.onGrab?.(body)
  }

  const onUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    const { body, start, moved } = drag
    body.unpinAll()
    // A cancelled pointer (the browser or the system took it) was never a tap.
    if (moved < drag.tapMove && e.type === 'pointerup') poke(body, start, e.pointerType)
    opts.onRelease?.(body)
    drag = null
    host.style.cursor = ''
    if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId)
  }
  const onLost = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.id) onUp(new PointerEvent('pointercancel', { pointerId: e.pointerId }))
  }
  const onLeave = () => {
    pointer.inside = false
  }
  // Pointer events can't stop a touch from panning the page; a non-passive
  // touchstart can, so a finger on the body drags it instead of scrolling.
  const onTouchStart = (e: TouchEvent) => {
    if (reducedMotion || isControl(e.target) || e.touches.length > 1) return
    const t = e.touches[0]
    viewH = aim(t.clientX, t.clientY)
    slopPx = opts.touchSlop ?? 0
    if (pick()) e.preventDefault()
  }

  host.addEventListener('pointermove', onMove)
  host.addEventListener('pointerdown', onDown)
  host.addEventListener('pointerup', onUp)
  host.addEventListener('pointercancel', onUp)
  host.addEventListener('pointerleave', onLeave)
  // Capture taken away without an up or a cancel: let go rather than strand the body pinned.
  host.addEventListener('lostpointercapture', onLost)
  if (opts.touchDrag) host.addEventListener('touchstart', onTouchStart, { passive: false })

  return {
    pointer,
    hovered: () => (pointer.inside ? (ray.setFromCamera(pointer.ndc, camera), pick()?.body ?? null) : null),
    grabbing: () => drag?.body ?? null,
    release() {
      if (!drag) return
      const { body, id } = drag
      body.unpinAll()
      drag = null
      host.style.cursor = ''
      if (host.hasPointerCapture(id)) host.releasePointerCapture(id)
      opts.onRelease?.(body)
    },
    dispose() {
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('pointerup', onUp)
      host.removeEventListener('pointercancel', onUp)
      host.removeEventListener('pointerleave', onLeave)
      host.removeEventListener('lostpointercapture', onLost)
      host.removeEventListener('touchstart', onTouchStart)
      host.style.cursor = ''
    },
  }
}
