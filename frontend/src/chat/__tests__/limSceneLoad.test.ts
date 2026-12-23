import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The scene's own bring-up, on a stand-in painter: what happens when the GPU fails or goes away
 * before the scene is handed to the page.
 */
const fake = vi.hoisted(() => ({
  compile: (async () => {}) as () => Promise<void>,
  idle: (async () => {}) as () => Promise<unknown>,
  /** The scene the painter last drew. */
  drawn: null as null | { traverse(fn: (o: unknown) => void): void },
  /** Pictures the painter has drawn. */
  draws: 0,
  dispose: null as null | ReturnType<typeof vi.fn>,
  lose: [] as ((reason: string) => void)[],
}))

vi.mock('../render/painter', async (importOriginal) => {
  const { vi } = await import('vitest')
  const real = await importOriginal<typeof import('../render/painter')>()
  return {
    ...real,
    createPainter: async () => {
      fake.lose = []
      fake.dispose = vi.fn()
      return {
        kind: 'webgpu', quality: real.QUALITY.low, gpuMs: 0,
        compile: () => fake.compile(),
        warm: async () => {},
        render: (frame: { scene: never }) => {
          fake.drawn = frame.scene
          fake.draws++
        },
        resize: vi.fn(), cut: vi.fn(),
        idle: () => fake.idle(),
        onLost: (fn: (reason: string) => void) => fake.lose.push(fn),
        dispose: fake.dispose,
      }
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

const options = (host: HTMLElement) => ({ canvas: document.createElement('canvas'), host, reducedMotion: false, night: false, mood: 'idle' as const, character: 'mochi' as const, graphics: 'low' as const })

afterEach(() => {
  fake.compile = async () => {}
  fake.idle = async () => {}
})

describe('createLimScene bring-up', () => {
  it('builds, and lets go of the host and the stage when disposed', async () => {
    const { host, live } = watchedHost()
    const scene = await createLimScene(options(host))
    expect(live.size).toBeGreaterThan(0)
    scene.dispose()
    expect(live.size).toBe(0)
    expect(fake.dispose).toHaveBeenCalledOnce()
  })

  it('lets go of the host and the stage when the GPU fails while it loads', async () => {
    const { host, live } = watchedHost()
    fake.compile = async () => {
      throw new Error('pipeline failed')
    }
    await expect(createLimScene(options(host))).rejects.toThrow('pipeline failed')
    expect(live.size).toBe(0)
    expect(fake.dispose).toHaveBeenCalledOnce()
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
    expect(fake.dispose).toHaveBeenCalledOnce()
  })
})

describe('createLimScene warm-up', () => {
  it('hands the scene over only once the GPU has carried out the warm-up', async () => {
    const { host } = watchedHost()
    let finish = () => {}
    const gate = new Promise<void>((done) => (finish = done))
    fake.idle = () => gate
    let handed = false
    const coming = createLimScene(options(host)).then((scene) => {
      handed = true
      return scene
    })
    await new Promise((done) => setTimeout(done, 60))
    expect(handed).toBe(false)
    finish()
    ;(await coming).dispose()
  })

  it('stops waiting on the GPU when it goes away, and hands nothing over', async () => {
    const { host, live } = watchedHost()
    fake.idle = async () => {
      for (const fn of fake.lose) fn('webgpu: destroyed')
    }
    await expect(createLimScene(options(host))).rejects.toThrow(/lost/)
    expect(live.size).toBe(0)
  })
})

describe('the ball pit, which fetches its own code', () => {
  it('tells a reader who cannot see the stage that a pit is coming, reduced motion or not', async () => {
    // The stage's one live region. Five thousand gumballs burying the character is the biggest thing that
    // happens on this page, and it used to be announced only to a reader who had *also* asked for no motion.
    const { host } = watchedHost()
    const said: string[] = []
    const scene = await createLimScene({ ...options(host), onNotice: (line) => said.push(line) })
    scene.stunt('pit')
    expect(said).toEqual(['Filling the ball pit.'])
    scene.dispose()
  })

  it('says so when the chunk does not load, and lets the next pour try again', async () => {
    const { host } = watchedHost()
    const said: string[] = []
    // The one easter egg that fetches code, on a page whose network has gone.
    vi.doMock('../scene/limPit', () => {
      throw new Error('chunk 404')
    })
    const scene = await createLimScene({ ...options(host), reducedMotion: true, onNotice: (line) => said.push(line) })
    scene.stunt('pit')
    // The still pit is worked out in one message, which shows nothing while it runs: the page says so.
    expect(said).toEqual(['Filling the ball pit.'])
    await vi.waitFor(() => expect(said).toHaveLength(2))
    expect(said[1]).toMatch(/did not load/)
    // Nothing is held against it: asking again fetches the chunk again.
    scene.stunt('pit')
    await vi.waitFor(() => expect(said).toHaveLength(4))
    expect(said[3]).toMatch(/did not load/)
    vi.doUnmock('../scene/limPit')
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

