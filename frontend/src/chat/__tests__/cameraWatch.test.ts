import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { cameraWatch } from '../scene/cameraWatch'

describe('cameraWatch', () => {
  it('counts a camera easing back to centre as moving until it holds still', () => {
    const camera = new THREE.PerspectiveCamera()
    const moved = cameraWatch()
    let par = 1
    const place = () => {
      camera.position.set(par * 0.22, 1.2, 6)
      camera.lookAt(par * 0.05, 0.4, 0)
    }
    place()
    expect(moved(camera)).toBe(true)
    // Parallax eases toward 0 at rate 2.2 per second, 60 frames a second (`updateCamera`).
    const easing: boolean[] = []
    for (let f = 0; f < 60; f++) {
      par += (0 - par) * (1 - Math.exp(-2.2 / 60))
      place()
      easing.push(moved(camera))
    }
    expect(easing.every(Boolean)).toBe(true)
    expect(moved(camera)).toBe(false)
  })

  it('lets a camera at rest settle', () => {
    const camera = new THREE.PerspectiveCamera()
    const moved = cameraWatch()
    moved(camera)
    expect([moved(camera), moved(camera)]).toEqual([false, false])
  })
})
