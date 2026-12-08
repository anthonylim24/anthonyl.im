import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The scene's own bring-up, on a stand-in stage: what happens when the GPU fails or goes away
 * before the scene is handed to the page.
 */
const fake = vi.hoisted(() => ({
  compile: (async () => {}) as () => Promise<void>,
  stage: null as null | { dispose: () => void; start: () => void },
  /** The scene the stage last drew. */
  drawn: null as null | { traverse(fn: (o: unknown) => void): void },
  /** Pictures the stage has drawn. */
  draws: 0,
  lose: [] as ((reason: string) => void)[],
}))

vi.mock('../../three/stage', async () => {
  const { vi } = await import('vitest')
  return {
    createStage: async () => {
      fake.lose = []
      fake.stage = {
        renderer: { backend: {}, setClearColor: vi.fn(), compileAsync: () => fake.compile(), render: (scene: never) => {
          fake.drawn = scene
          fake.draws++
        }, info: { render: {} } },
        time: 0,
        size: { w: 800, h: 600 },
        start: vi.fn(),
        requestRender: vi.fn(),
        onResize: (fn: (w: number, h: number) => void) => fn(800, 600),
        onStruggle: vi.fn(),
        onLost: (fn: (reason: string) => void) => fake.lose.push(fn),
        setHost: vi.fn(),
        dispose: vi.fn(),
      } as never
      return fake.stage
    },
  }
})

import { createLimScene } from '../scene/limScene'
import { ITEMS } from '../world/spec'

/** A host that keeps count of the listeners on it. */
function watchedHost() {
  const host = document.createElement('div')
  const live = new Set<string>()
  const add = host.addEventListener.bind(host)
  const remove = host.removeEventListener.bind(host)
  const key = (type: string, fn: unknown) => `${type}:${String(fn)}`
  host.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, o?: AddEventListenerOptions) => {
    live.add(key(type, fn))
    add(type, fn, o)
  }) as typeof host.addEventListener
  host.removeEventListener = ((type: string, fn: EventListenerOrEventListenerObject, o?: EventListenerOptions) => {
    live.delete(key(type, fn))
    remove(type, fn, o)
  }) as typeof host.removeEventListener
  return { host, live }
}

const options = (host: HTMLElement) => ({ canvas: document.createElement('canvas'), host, reducedMotion: false, night: false, mood: 'idle' as const, graphics: 'low' as const })

afterEach(() => {
  fake.compile = async () => {}
})

describe('createLimScene bring-up', () => {
  it('builds, and lets go of the host and the stage when disposed', async () => {
    const { host, live } = watchedHost()
    const scene = await createLimScene(options(host))
    expect(live.size).toBeGreaterThan(0)
    scene.dispose()
    expect(live.size).toBe(0)
    expect(fake.stage!.dispose).toHaveBeenCalledOnce()
  })

  it('lets go of the host and the stage when the GPU fails while it loads', async () => {
    const { host, live } = watchedHost()
    fake.compile = async () => {
      throw new Error('pipeline failed')
    }
    await expect(createLimScene(options(host))).rejects.toThrow('pipeline failed')
    expect(live.size).toBe(0)
    expect(fake.stage!.dispose).toHaveBeenCalledOnce()
  })

  it('never hands over a scene whose GPU went away while it loaded', async () => {
    const { host, live } = watchedHost()
    const onLost = vi.fn()
    fake.compile = async () => {
      for (const fn of fake.lose) fn('webgpu: destroyed')
    }
    await expect(createLimScene({ ...options(host), onLost })).rejects.toThrow(/lost/)
    expect(onLost).toHaveBeenCalledWith('webgpu: destroyed')
    expect(live.size).toBe(0)
    expect(fake.stage!.dispose).toHaveBeenCalledOnce()
    expect(fake.stage!.start).not.toHaveBeenCalled()
  })
})

describe('createLimScene warm-up', () => {
  it('rehearses the simulation without drawing its frames: only the warm-up batches and the still frame are drawn', async () => {
    const { host } = watchedHost()
    fake.draws = 0
    const scene = await createLimScene(options(host))
    // One draw after the first compile, one per probe batch (3), one still frame. Each rehearsal
    // (six frames after every draw) used to draw too: 29 whole frames for the GPU to work through.
    expect(fake.draws).toBe(5)
    scene.dispose()
  })
})

describe('createLimScene under reduced motion', () => {
  it('keeps nothing of a jelly bean Lim has eaten, however many it is fed', async () => {
    const { host } = watchedHost()
    const scene = await createLimScene({ ...options(host), reducedMotion: true, world: { items: [], place: null } })
    const meshes = () => {
      let n = 0
      fake.drawn!.traverse(() => n++)
      return n
    }
    const bean = ITEMS.bean.spec
    scene.addItem(bean)
    scene.act('eat', bean.name)
    const once = meshes()
    for (let k = 0; k < 10; k++) {
      scene.addItem(bean)
      expect(scene.world().items.map((item) => item.name)).toEqual([bean.name])
      scene.act('eat', bean.name)
    }
    expect(meshes()).toBe(once)
    expect(scene.world().items).toEqual([])
    scene.dispose()
  })
})

