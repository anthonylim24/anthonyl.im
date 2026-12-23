import { beforeEach, describe, expect, it, vi } from 'vitest'

const card = vi.hoisted(() => ({ night: false, ready: true, renders: 0, dispose: vi.fn() }))
vi.mock('../render/cards', () => ({
  createCardPainter: async () => ({
    get night() {
      return card.night
    },
    set night(v: boolean) {
      card.night = v
    },
    render: () => {
      card.renders++
      return card.ready
    },
    dispose: card.dispose,
  }),
}))

import { createThumbs } from '../scene/thumbs'
import { ITEMS } from '../world/spec'

const frames: FrameRequestCallback[] = []
const tick = () => frames.splice(0).forEach((fn) => fn(performance.now()))

describe('createThumbs', () => {
  beforeEach(() => {
    frames.length = 0
    Object.assign(card, { night: false, ready: true, renders: 0 })
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  it('draws a still once for every card that shows the toy', async () => {
    const thumbs = await createThumbs({ night: false, reducedMotion: false })
    const spec = ITEMS.teddy.spec
    thumbs.mount(document.createElement('canvas'), spec)
    tick()
    thumbs.mount(document.createElement('canvas'), spec)
    tick()
    expect(card.renders).toBe(1)
    thumbs.dispose()
    expect(card.dispose).toHaveBeenCalledOnce()
  })

  it('asks again while what it needs is being built, and draws anew when the lights change', async () => {
    card.ready = false
    const thumbs = await createThumbs({ night: false, reducedMotion: false })
    thumbs.mount(document.createElement('canvas'), ITEMS.teddy.spec)
    tick()
    card.ready = true
    tick()
    expect(card.renders).toBe(2)
    expect(frames).toHaveLength(0)
    thumbs.setNight(true)
    tick()
    expect(card.night).toBe(true)
    expect(card.renders).toBe(3)
    thumbs.dispose()
  })
})
