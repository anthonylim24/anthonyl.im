import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { createProxies } from '../scene/proxies'

/** A renderer that only counts the times the floor map was drawn into. */
const counter = () => {
  let bakes = 0
  const renderer = {
    getRenderTarget: () => null,
    setRenderTarget: (target: THREE.RenderTarget | null) => {
      if (target) bakes++
    },
    render: () => {},
  }
  return { renderer: renderer as unknown as THREE.Renderer, bakes: () => bakes }
}

describe('the floor light map', () => {
  it('is worked out again only when something it reads has changed', () => {
    const px = createProxies(0)
    const { renderer, bakes } = counter()
    const white = new THREE.Color('#FFFFFF')
    const body = (top: number) => px.refill((put) => void put([-0.6, 0, -0.6], [0.6, top, 0.6], white, 0.5))

    body(1.6)
    px.floor.bake(renderer)
    expect(bakes()).toBe(1)
    // The same stage, drawn again: the map it already has is the map it would get. A reader who asked for
    // no motion draws frame after frame of exactly this.
    px.floor.bake(renderer)
    body(1.6)
    px.floor.bake(renderer)
    expect(bakes()).toBe(1)

    // A body that moved, a second body, the key swinging round, its colour, the stage's own light, and the
    // floor the map covers: each is a map the stage has not got.
    body(1.9)
    px.floor.bake(renderer)
    expect(bakes()).toBe(2)
    px.refill((put) => {
      put([-0.6, 0, -0.6], [0.6, 1.9, 0.6], white, 0.5)
      put([2, 0, 0], [2.6, 0.6, 0.6], white, 0)
    })
    px.floor.bake(renderer)
    expect(bakes()).toBe(3)
    px.key.value.set(1, 0.4, 0).normalize()
    px.floor.bake(renderer)
    expect(bakes()).toBe(4)
    px.keyColor.value.set('#FFD27A')
    px.floor.bake(renderer)
    expect(bakes()).toBe(5)
    px.sky.value.set('#7EC8FF')
    px.floor.bake(renderer)
    expect(bakes()).toBe(6)
    px.floor.cover(-9, 9, -4, 4)
    px.floor.bake(renderer)
    expect(bakes()).toBe(7)
    px.floor.bake(renderer)
    expect(bakes()).toBe(7)
    px.floor.dispose()
  })
})
