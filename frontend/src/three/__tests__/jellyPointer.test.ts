import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Jelly, icosphere } from '../jelly'
import { bindJellyPointer, type JellyPointer } from '../jellyPointer'

/** A unit jelly ball at the origin seen square-on, where host pixel x maps to world x = px / 25 - 2. */
function setup() {
  const host = document.createElement('div')
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
  camera.position.set(0, 0, 5)
  camera.updateMatrixWorld()
  const body = new Jelly(icosphere(1, 2).positions)
  const onGrab = vi.fn()
  const pointer = bindJellyPointer({ host, camera, bodies: [body], reducedMotion: false, onGrab })
  const down = (x: number) => host.dispatchEvent(new PointerEvent('pointerdown', { clientX: (x + 2) * 25, clientY: 50, pointerId: 1, button: 0, pointerType: 'mouse' }))
  const move = (x: number) => host.dispatchEvent(new PointerEvent('pointermove', { clientX: (x + 2) * 25, clientY: 50, pointerId: 1, pointerType: 'mouse' }))
  return { body, onGrab, pointer, down, move, host }
}

let bound: JellyPointer | null = null
afterEach(() => bound?.dispose())

describe('bindJellyPointer', () => {
  it('grabs a body near its edge but not the air beside it', () => {
    const { onGrab, pointer, down } = setup()
    bound = pointer
    down(1.2)
    expect(onGrab).not.toHaveBeenCalled()
    down(0.95)
    expect(onGrab).toHaveBeenCalledOnce()
  })

  it('holds the body where it was grabbed until the pointer moves', () => {
    const { body, pointer, down, move } = setup()
    bound = pointer
    const pin = vi.spyOn(body, 'pin')
    down(0.95)
    move(0.95)
    expect(pin).toHaveBeenCalled()
    for (const [i, target] of pin.mock.calls) {
      expect(target[0]).toBeCloseTo(body.x[i * 3], 5)
      expect(target[1]).toBeCloseTo(body.x[i * 3 + 1], 5)
      expect(target[2]).toBeCloseTo(body.x[i * 3 + 2], 5)
    }
  })

  it('keeps its first grab when a second finger lands on another body, and lets it go on that finger\'s lift', () => {
    const host = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    // Two unit balls side by side, at world x = -2 and x = 2 (host x 25 and 75).
    const a = new Jelly(icosphere(1, 2).positions)
    const b = new Jelly(icosphere(1, 2).positions)
    a.translate(-2, 0, 0)
    b.translate(2, 0, 0)
    const onGrab = vi.fn()
    const onRelease = vi.fn()
    bound = bindJellyPointer({ host, camera, bodies: [a, b], reducedMotion: false, touchDrag: true, onGrab, onRelease })
    const touch = (type: string, id: number, x: number) =>
      host.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 50, pointerId: id, button: 0, pointerType: 'touch' }))
    touch('pointerdown', 1, 25)
    touch('pointerdown', 2, 75)
    expect(bound.grabbing()).toBe(a)
    expect(onGrab).toHaveBeenCalledTimes(1)
    const unpinA = vi.spyOn(a, 'unpinAll')
    touch('pointerup', 2, 75)
    touch('pointerup', 1, 25)
    expect(unpinA).toHaveBeenCalled()
    expect(onRelease).toHaveBeenCalledWith(a)
    expect(bound.grabbing()).toBeNull()
  })

  it('does not poke a body when the browser cancels the pointer', () => {
    const host = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    const body = new Jelly(icosphere(1, 2).positions)
    const onPoke = vi.fn()
    const onRelease = vi.fn()
    bound = bindJellyPointer({ host, camera, bodies: [body], reducedMotion: false, onPoke, onRelease })
    host.dispatchEvent(new PointerEvent('pointerdown', { clientX: 50, clientY: 50, pointerId: 1, button: 0, pointerType: 'mouse' }))
    host.dispatchEvent(new PointerEvent('pointercancel', { clientX: 50, clientY: 50, pointerId: 1, pointerType: 'mouse' }))
    expect(onPoke).not.toHaveBeenCalled()
    expect(onRelease).toHaveBeenCalledWith(body)
    expect(bound.grabbing()).toBeNull()
  })

  it('reads the pointer against the view the camera draws into', () => {
    // Events land on a 100 px host inside a canvas that bleeds 50 px past it on every side.
    const host = document.createElement('div')
    const view = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 50, top: 50, width: 100, height: 100, right: 150, bottom: 150, x: 50, y: 50, toJSON: () => ({}) })
    view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    // A unit ball at world x = 2: view x 150, but host-relative x 100 would read as world x = 4.
    const body = new Jelly(icosphere(1, 2).positions)
    body.translate(2, 0, 0)
    const onGrab = vi.fn()
    bound = bindJellyPointer({ host, view, camera, bodies: [body], reducedMotion: false, onGrab })
    host.dispatchEvent(new PointerEvent('pointerdown', { clientX: 150, clientY: 100, pointerId: 1, button: 0, pointerType: 'mouse' }))
    expect(onGrab).toHaveBeenCalledOnce()
  })

  it('takes a touch just off the edge with touch slop, and prefers a body squarely under it', () => {
    const body = new Jelly(icosphere(1, 2).positions)
    const host = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    const onGrab = vi.fn()
    // 10 px of slop is 0.4 world units here: world x = 1.2 is 0.2 past the edge.
    bound = bindJellyPointer({ host, camera, bodies: [body], reducedMotion: false, touchDrag: true, slop: 0, touchSlop: 10, onGrab })
    const at = (type: string, x: number, pointerType: string) =>
      host.dispatchEvent(new PointerEvent(type, { clientX: (x + 2) * 25, clientY: 50, pointerId: 1, button: 0, pointerType }))
    at('pointerdown', 1.2, 'mouse')
    expect(onGrab).not.toHaveBeenCalled()
    at('pointerdown', 1.2, 'touch')
    expect(onGrab).toHaveBeenCalledOnce()
    at('pointerup', 1.2, 'touch')
    at('pointerdown', 1.7, 'touch')
    expect(onGrab).toHaveBeenCalledOnce()
  })

  it('pins a small body grabbed at the outer edge of touch slop, and drags it', () => {
    const host = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    // A 0.2-radius ball; 26 px of slop is 1.04 world units, so a touch 0.9 off its edge still takes it.
    const body = new Jelly(icosphere(0.2, 2).positions)
    const pin = vi.spyOn(body, 'pin')
    bound = bindJellyPointer({ host, camera, bodies: [body], reducedMotion: false, touchDrag: true, touchSlop: 26, grabRadius: 1.15 })
    const touch = (type: string, x: number) =>
      host.dispatchEvent(new PointerEvent(type, { clientX: (x + 2) * 25, clientY: 50, pointerId: 1, button: 0, pointerType: 'touch' }))
    touch('pointerdown', 1.1)
    expect(bound.grabbing()).toBe(body)
    touch('pointermove', 1.6)
    expect(pin).toHaveBeenCalled()
  })

  it('counts a wobbling finger as a tap, within its own tolerance', () => {
    const host = document.createElement('div')
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()
    const body = new Jelly(icosphere(1, 2).positions)
    const onPoke = vi.fn()
    bound = bindJellyPointer({ host, camera, bodies: [body], reducedMotion: false, touchDrag: true, touchTapMove: 14, onPoke })
    const touch = (type: string, x: number, id: number) =>
      host.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 50, pointerId: id, button: 0, pointerType: 'touch' }))
    touch('pointerdown', 50, 1)
    touch('pointermove', 59, 1)
    touch('pointerup', 59, 1)
    expect(onPoke).toHaveBeenCalledOnce()
    touch('pointerdown', 50, 2)
    touch('pointermove', 70, 2)
    touch('pointerup', 70, 2)
    expect(onPoke).toHaveBeenCalledOnce()
  })

  it('lets go when pointer capture is lost without an up', () => {
    const { body, pointer, down, host } = setup()
    bound = pointer
    const unpin = vi.spyOn(body, 'unpinAll')
    down(0)
    expect(pointer.grabbing()).toBe(body)
    host.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'mouse' }))
    expect(unpin).toHaveBeenCalled()
    expect(pointer.grabbing()).toBeNull()
  })
})
