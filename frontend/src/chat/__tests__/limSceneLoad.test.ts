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
  backend: {} as object,
  lose: [] as ((reason: string) => void)[],
}))

vi.mock('../../three/stage', async () => {
  const { vi } = await import('vitest')
  return {
    createStage: async () => {
      fake.lose = []
      fake.stage = {
        renderer: { backend: fake.backend, setClearColor: vi.fn(), getPixelRatio: () => 1, compileAsync: () => fake.compile(), render: (scene: never) => {
          fake.drawn = scene
          fake.draws++
        }, info: { render: {} } },
        time: 0,
        size: { w: 800, h: 600 },
        start: vi.fn(),
        requestRender: vi.fn(),
        pace: vi.fn(),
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
  fake.backend = {}
})

/** A WebGL2 context's fences: the GPU has finished the work queued so far on the `after`th look. */
function fences(after: number, onPoll: () => void = () => {}) {
  let polls = 0
  return {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    SYNC_STATUS: 0x9114,
    SIGNALED: 0x9119,
    fenceSync: vi.fn(() => ({})),
    flush: vi.fn(),
    getSyncParameter: vi.fn(() => {
      onPoll()
      return ++polls >= after ? 0x9119 : 0x9118
    }),
    deleteSync: vi.fn(),
  }
}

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
  it('rehearses the simulation without drawing its frames: only the warm-up draw and the still frame are drawn', async () => {
    const { host } = watchedHost()
    fake.draws = 0
    const scene = await createLimScene(options(host))
    // One draw after the compile and one still frame; the toy probes wait until after the entrance.
    // Each rehearsal (six frames after every draw) used to draw too: 29 whole frames for the GPU.
    expect(fake.draws).toBe(2)
    scene.dispose()
  })

  it('hands the scene over only once the GPU has carried out the warm-up, keeping the page live meanwhile', async () => {
    const { host } = watchedHost()
    const gl = fences(3)
    fake.backend = { gl }
    const scene = await createLimScene(options(host))
    expect(gl.flush).toHaveBeenCalled()
    expect(gl.getSyncParameter).toHaveBeenCalledTimes(3)
    expect(gl.deleteSync).toHaveBeenCalledOnce()
    scene.dispose()
  })

  it('stops waiting on the GPU when it goes away, and hands nothing over', async () => {
    const { host, live } = watchedHost()
    const gl = fences(Infinity, () => {
      for (const fn of fake.lose) fn('webgl: context lost')
    })
    fake.backend = { gl }
    await expect(createLimScene(options(host))).rejects.toThrow(/lost/)
    expect(gl.deleteSync).toHaveBeenCalledOnce()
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

