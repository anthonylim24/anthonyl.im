import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Stage, type Dish, type Scan } from '../nib/stage'
import type { Vec3 } from '../nib/math'
import type { Nib } from '../nib/nib'

/* The fur and the meadow take seconds to lay and have no part in this. */
vi.mock('../nib/painter', async (real) => ({ ...(await real<typeof import('../nib/painter')>()), Painter: class { show = 0; dressing = false; draw() {} } }))
vi.mock('../nib/world', async (real) => ({ ...(await real<typeof import('../nib/world')>()), World: class { show = 0; mat = [0, 0, 0, 0]; fit() {} draw() {} } }))

/* Everything asked of Nib has to be answered, whatever it is doing at the time. The stage runs here for real, on a graphics
 * context that draws nothing. */

const gl = new Proxy({} as Record<string, unknown>, {
  get: (_, name) => {
    if (name === 'getAttribLocation' || name === 'getError') return () => 0
    if (name === 'isContextLost') return () => false
    if (name === 'getExtension') return () => null
    return typeof name === 'string' && /^[A-Z]/.test(name) ? 1 : () => ({})
  },
})

let frames: FrameRequestCallback[] = []
let load: (src: string) => Promise<void> = () => Promise.resolve()

const dish = (id: string): Dish => ({ id, picture: `${id}.webp`, relief: `${id}-relief.webp`, crumbs: ['#aa3322', '#bb4433', '#cc5544'] })
const SCAN: Scan = {
  photo: 'photo.webp',
  found: ['eggs', 'toast', 'bacon'].map((id, i) => ({ ...dish(id), food: id, box: [i * 0.3, 0.2, i * 0.3 + 0.25, 0.6] as const })),
}
const HOME = { x: 400, y: 300, R: 150 }
const SPOT = { berry: { x: 250, y: 500 }, salmon: { x: 550, y: 500 } }
const MOUTH = { x: 400, y: 310 }

const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}
/** Lets the page run for a while. */
const run = async (seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) {
    vi.advanceTimersByTime(1000 / 60)
    const due = frames
    frames = []
    for (const f of due) f(performance.now())
    await Promise.resolve()
  }
}

async function open(calm: boolean, laid = true) {
  const eaten: string[] = []
  const steps: string[] = []
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => gl) as unknown as typeof canvas.getContext
  const stage = await Stage.create(canvas, { say: () => {}, eaten: (ids) => eaten.push(...ids), photo: (s) => steps.push(s), lost: () => {} }, { calm, hour: 12 })
  if (!stage) throw Error('no stage')
  stage.fit(800, 600, [HOME])
  stage.stand(HOME, 'once')
  stage.show(true)
  const lay = () => stage.lay(Object.entries(SPOT).map(([id, at]) => ({ dish: dish(id), ...at, wide: 70 })))
  if (laid) {
    await lay()
    await run(1.5)
  }
  const drag = async (food: keyof typeof SPOT, to = MOUTH, seconds = 0.4) => {
    const from = SPOT[food]
    stage.grab(1, food, from.x, from.y)
    for (let i = 1; i <= 8; i++) {
      stage.move(1, from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8, false)
      if (seconds) await run(seconds / 8)
    }
    return stage.up(1, false)
  }
  return { stage, eaten, steps, lay, drag }
}

beforeEach(() => {
  frames = []
  load = () => Promise.resolve()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
  vi.stubGlobal('Image', class {
    src = ''
    naturalWidth = 100
    naturalHeight = 80
    decode() {
      return load(this.src)
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each([['moving', false], ['with reduced motion', true]])('feeding from the grass, %s', (_, calm) => {
  it('feeds a drag let go before the food has caught up with the hand', async () => {
    const { drag, eaten } = await open(calm)
    expect(await drag('berry', MOUTH, 0)).toBe(true)
    await run(3)
    expect(eaten).toEqual(['berry'])
  })

  it('puts back a food let go away from it', async () => {
    const { drag, eaten } = await open(calm)
    expect(await drag('berry', { x: 60, y: 80 })).toBe(false)
    await run(3)
    expect(eaten).toEqual([])
    await drag('berry')
    await run(3)
    expect(eaten).toEqual(['berry'])
  })

  it('takes a food let go at its feet, and puts back one brought to where it was picked up there', async () => {
    const { stage, drag, eaten } = await open(calm)
    const { x, y, R } = (stage as unknown as { view: { x: number; y: number; R: number } }).view
    const feet = { x, y: y + R * 1.02 }
    stage.grab(1, 'berry', feet.x, feet.y)
    stage.move(1, x + R * 2, y, false)
    stage.move(1, feet.x + 4, feet.y, false)
    expect(stage.up(1, false)).toBe(false)
    await run(3)
    expect(eaten).toEqual([])
    expect(await drag('berry', feet)).toBe(true)
    await run(6)
    /* A slow short drag never left, so it is meant for Nib. */
    stage.grab(1, 'berry', feet.x, feet.y)
    stage.move(1, feet.x, feet.y - 12, false)
    await run(0.6)
    expect(stage.up(1, false)).toBe(true)
    await run(6)
    expect(eaten).toEqual(['berry', 'berry'])
  })

  it('takes a food let go on its pleats or topknot', async () => {
    const { stage, drag, eaten } = await open(calm)
    const inside = stage as unknown as { at(p: Vec3): { x: number; y: number }; nib: Nib; view: { x: number; y: number; R: number } }
    const { x, y, R } = inside.view
    expect(await drag('berry', { x, y: y - R * 0.9 })).toBe(true)
    await run(6)
    /* Nib sways as the food comes, so the hand ends where the topknot is now. */
    const top = () => inside.at(inside.nib.topknot())
    stage.grab(1, 'berry', SPOT.berry.x, SPOT.berry.y)
    const was = top()
    stage.move(1, was.x, was.y, false)
    await run(0.4)
    const now = top()
    stage.move(1, now.x, now.y, false)
    expect(stage.up(1, false)).toBe(true)
    await run(6)
    expect(eaten).toEqual(['berry', 'berry'])
  })

  it('puts back a food carried out and quickly brought home', async () => {
    const { stage, eaten } = await open(calm)
    stage.grab(1, 'berry', 250, 500)
    stage.move(1, 360, 420, false)
    stage.move(1, 252, 501, false)
    expect(stage.up(1, false)).toBe(false)
    await run(3)
    expect(eaten).toEqual([])
  })

  it('takes a tap with a wobble in it for a tap', async () => {
    const { stage, eaten } = await open(calm)
    stage.grab(1, 'berry', 250, 500)
    stage.move(1, 262, 504, false)
    expect(stage.up(1, false)).toBe(true)
    await run(3)
    expect(eaten).toEqual(['berry'])
  })

  it('remembers what is asked for while it is eating, once each', async () => {
    const { stage, eaten } = await open(calm)
    stage.serve('berry')
    await run(0.01)
    stage.serve('salmon')
    stage.serve('salmon')
    await run(8)
    expect(eaten).toEqual(['berry', 'salmon'])
  })

  it('feeds a food asked for or dragged over while it is growing back', async () => {
    const { stage, drag, eaten } = await open(calm)
    stage.serve('berry')
    for (let i = 0; !eaten.length && i < 300; i++) await run(1 / 60)
    await drag('berry', MOUTH, 0.1)
    await run(5)
    stage.serve('berry')
    await run(5)
    expect(eaten).toEqual(['berry', 'berry', 'berry'])
  })

  it('feeds a food asked for before its picture has loaded, or whose picture never does', async () => {
    let arrive = () => {}
    load = (src) => (src.startsWith('berry') ? new Promise((done) => (arrive = done)) : Promise.reject(Error('offline')))
    const { stage, lay, eaten } = await open(calm, false)
    load = (src) => (src.startsWith('berry') ? Promise.resolve() : Promise.reject(Error('offline')))
    stage.serve('berry')
    stage.serve('salmon')
    arrive()
    await lay()
    await run(5)
    expect(eaten.sort()).toEqual(['berry', 'salmon'])
    expect(stage.serve('salmon')).toBe(false)
  })

  it('puts down what it holds when a second finger picks something up', async () => {
    const { stage, drag, eaten } = await open(calm)
    stage.grab(7, 'salmon', 550, 500)
    stage.move(7, 500, 200, false)
    await run(0.2)
    await drag('berry')
    await run(4)
    await drag('salmon')
    await run(4)
    expect(eaten).toEqual(['berry', 'salmon'])
  })
})

describe('feeding from the photo', () => {
  it('eats when asked during the show, without being asked again', async () => {
    const { stage, eaten, steps } = await open(false)
    expect(await stage.scan(SCAN)).toBe('playing')
    await run(0.2)
    expect(steps[steps.length - 1]).toBe('look')
    expect(stage.feedScan()).toBe(true)
    await run(12)
    expect(eaten.sort()).toEqual(['bacon', 'eggs', 'toast'])
    expect(steps[steps.length - 1]).toBe('done')
  })

  it('eats at once with reduced motion', async () => {
    const { stage, eaten, steps } = await open(true)
    await stage.scan(SCAN)
    expect(stage.feedScan()).toBe(true)
    expect(eaten).toEqual(['eggs', 'toast', 'bacon'])
    expect(steps[steps.length - 1]).toBe('done')
  })

  it('says so when there is no photo to eat yet, and lets only the last scan asked for play', async () => {
    const { stage, steps } = await open(true)
    expect(stage.feedScan()).toBe(false)
    const first = stage.scan(SCAN)
    const second = stage.scan(SCAN)
    expect([await first, await second]).toEqual(['dropped', 'playing'])
    expect(steps).toEqual(['ready', 'ready'])
  })

  it('calls off a scan that is put away while it loads, and reports one that fails', async () => {
    const { stage, steps } = await open(false)
    const late = stage.scan(SCAN)
    stage.endScan()
    expect(await late).toBe('dropped')
    load = () => Promise.reject(Error('offline'))
    expect(await stage.scan(SCAN)).toBe('failed')
    await settle()
    expect(steps).toEqual([])
  })
})
