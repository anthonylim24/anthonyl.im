import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Started = { name: string; at: number; offset: number; rate: number; stop?: number }

let started: Started[]
let fetched: string[]
let clock: { now: number }
let broken: (name: string) => boolean
let stuck: (name: string) => boolean

const param = () => ({ value: 0, setValueAtTime: () => {}, linearRampToValueAtTime: () => {} })
const node = () => ({ connect: <T>(next: T) => next })

class FakeAudioContext {
  state = 'suspended'
  sampleRate = 1000
  destination = node()
  get currentTime() {
    return clock.now
  }
  resume() {
    this.state = 'running'
    return Promise.resolve()
  }
  suspend() {
    this.state = 'suspended'
    return Promise.resolve()
  }
  createDynamicsCompressor = () => ({ ...node(), threshold: param(), ratio: param() })
  createGain = () => ({ ...node(), gain: param() })
  createStereoPanner = () => ({ ...node(), pan: param(), context: this })
  createBufferSource() {
    const src = {
      ...node(),
      buffer: null as { name: string } | null,
      playbackRate: param(),
      start(at: number, offset: number) {
        started.push({ name: src.buffer!.name, at, offset, rate: src.playbackRate.value })
      },
      stop(at: number) {
        started[started.length - 1].stop = at
      },
    }
    return src
  }
  // Each fake file is 50 ms of encoder silence, then sound.
  decodeAudioData = (bytes: ArrayBuffer) =>
    Promise.resolve({
      name: new TextDecoder().decode(bytes),
      sampleRate: 1000,
      getChannelData: () => new Float32Array(200).fill(0.5, 50),
    })
}

async function loadSound() {
  vi.resetModules()
  return (await import('../sound')).sound
}

beforeEach(() => {
  started = []
  fetched = []
  clock = { now: 0 }
  broken = () => false
  stuck = () => false
  localStorage.clear()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('fetch', (url: string) => {
    const name = url.split('/').pop()!.replace('.mp3', '')
    fetched.push(name)
    if (stuck(name)) return new Promise(() => {})
    return broken(name) ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(new Response(name))
  })
})
afterEach(() => vi.unstubAllGlobals())

const turnOn = async (sound: Awaited<ReturnType<typeof loadSound>>) => {
  sound.setEnabled(true)
  await vi.waitFor(() => expect(started.map((s) => s.name)).toEqual(['chime-1']))
  await new Promise((done) => setTimeout(done, 20))
  started.length = 0
}

describe('sound', () => {
  it('downloads and plays nothing while off', async () => {
    const sound = await loadSound()
    sound.pop()
    sound.blip()
    sound.tune([0, 4])
    expect(fetched).toEqual([])
    expect(started).toEqual([])
  })

  it('answers the switch with the chime once it has loaded, past the encoder silence', async () => {
    const sound = await loadSound()
    sound.setEnabled(true)
    expect(started).toEqual([])
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]).toMatchObject({ name: 'chime-1', offset: 0.05, rate: 1 })
    expect(new Set(fetched).size).toBe(fetched.length)
  })

  it('chimes without waiting for a slow file, and fetches the chime once', async () => {
    stuck = (name) => name !== 'chime-1'
    const sound = await loadSound()
    await turnOn(sound)
    expect(fetched.filter((name) => name === 'chime-1')).toHaveLength(1)
  })

  it('answers a quick on, off and on with one chime', async () => {
    const sound = await loadSound()
    sound.setEnabled(true)
    sound.setEnabled(false)
    await turnOn(sound)
    await new Promise((done) => setTimeout(done, 5))
    expect(started).toEqual([])
  })

  it('alternates between the takes that have loaded while one is missing', async () => {
    stuck = (name) => name === 'pop-3'
    const sound = await loadSound()
    await turnOn(sound)
    await vi.waitFor(() => expect(fetched).toContain('yawn-1'))
    await new Promise((done) => setTimeout(done, 5))
    for (let i = 0; i < 20; i++) sound.pop()
    const names = started.map((s) => s.name)
    expect(names).toHaveLength(20)
    expect(names.some((name, i) => name === names[i - 1])).toBe(false)
  })

  it('stays quiet when it is switched off before the chime arrives', async () => {
    const sound = await loadSound()
    sound.setEnabled(true)
    sound.setEnabled(false)
    await vi.waitFor(() => expect(fetched).toContain('yawn-1'))
    await new Promise((done) => setTimeout(done, 5))
    expect(started).toEqual([])
  })

  it('never plays the same take twice running, and uses them all', async () => {
    const sound = await loadSound()
    await turnOn(sound)
    for (let i = 0; i < 60; i++) sound.pop()
    const names = started.map((s) => s.name)
    expect(names.some((name, i) => name === names[i - 1])).toBe(false)
    expect(new Set(names)).toEqual(new Set(['pop-1', 'pop-2', 'pop-3']))
  })

  it("pitches Lim's voice by size, within limits, and leaves toys alone", async () => {
    const sound = await loadSound()
    await turnOn(sound)
    sound.setVoice(9)
    sound.gulp()
    sound.setVoice(0.1)
    sound.gulp()
    sound.chime()
    const nudge = 2 ** (0.6 / 12)
    expect(started[0].rate).toBeGreaterThanOrEqual(2 / nudge)
    expect(started[0].rate).toBeLessThanOrEqual(2 * nudge)
    expect(started[1].rate).toBeLessThanOrEqual(0.5 * nudge)
    expect(started[2].rate).toBe(1)
  })

  it('plays melodies in tune and in time on either instrument', async () => {
    const sound = await loadSound()
    await turnOn(sound)
    sound.tune([0, 12], 0.2)
    sound.tune([12], 0.2, 'musicbox')
    expect(started.map((s) => [s.name, s.at, s.rate])).toEqual([['kalimba-1', 0, 1], ['kalimba-1', 0.2, 2], ['musicbox-1', 0, 1]])
  })

  it('babbles no faster than a mouth can move', async () => {
    const sound = await loadSound()
    await turnOn(sound)
    for (let i = 0; i < 100; i++) {
      clock.now = i * 0.01
      sound.blip()
    }
    expect(started.length).toBeGreaterThan(5)
    expect(started.length).toBeLessThan(10)
  })

  it('ends a timed sound on time', async () => {
    const sound = await loadSound()
    await turnOn(sound)
    sound.rain(2.5)
    expect(started[0].stop).toBeCloseTo(2.52)
  })

  it('keeps the rest when a file fails, and fetches only that one on the next switch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    broken = (name) => name === 'gulp-1' || name === 'gulp-2'
    const sound = await loadSound()
    await turnOn(sound)
    sound.gulp()
    sound.pop()
    expect(started.map((s) => s.name.split('-')[0])).toEqual(['pop'])
    expect(warn).toHaveBeenCalledOnce()
    broken = () => false
    fetched.length = 0
    started.length = 0
    await turnOn(sound)
    expect(fetched.sort()).toEqual(['gulp-1', 'gulp-2'])
    sound.gulp()
    expect(started).toHaveLength(1)
    warn.mockRestore()
  })

  it("fetches a toy's sounds only once the toy is here and sound is on", async () => {
    const sound = await loadSound()
    sound.expect(['drum'])
    expect(fetched).toEqual([])
    await turnOn(sound)
    expect(fetched).toEqual(expect.arrayContaining(['drum-1', 'drum-2', 'drum-3']))
    expect(fetched).not.toContain('balloon-1')
    sound.expect(['balloon', 'drum'])
    await vi.waitFor(() => expect(fetched).toContain('balloon-3'))
    await new Promise((done) => setTimeout(done, 5))
    expect(new Set(fetched).size).toBe(fetched.length)
    sound.toy('balloon', { power: 1 })
    expect(started[0].name).toMatch(/^balloon-/)
  })

  it("does not keep a new toy's sounds waiting for a file that is stuck", async () => {
    stuck = (name) => name.startsWith('gulp')
    const sound = await loadSound()
    await turnOn(sound)
    sound.expect(['drum'])
    await vi.waitFor(() => expect(fetched).toContain('drum-1'))
  })
})
