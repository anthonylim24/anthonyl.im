/**
 * Lim's voice and foley: short samples played with WebAudio (docs/lim-sounds.md has the set and how
 * it was made). Off until the visitor turns it on; while off every call is a no-op and nothing is
 * downloaded. A cue that has not loaded yet is skipped, never played late.
 */
import { Effect } from 'effect'
import { DecodeError, HttpStatusError } from '@/effect/errors'
import { fetchExternal } from '@/effect/http'
import { runPromise } from '@/effect/runtime'

const KEY = 'lim-chat-sound'
/** Cached for a year: changed audio goes in a new folder, never over an old file. */
const BASE = 'https://lim-sounds.anthonyl.im/v1'

/** How many takes each cue has: `<cue>-1.mp3`, `<cue>-2.mp3`… Lim's own and the stage's, loaded when sound goes on. */
const CORE = {
  beep: 2, blip: 6, boing: 3, bonk: 3, bubble: 3, burp: 2, chime: 1, clink: 3, fizz: 1, gulp: 2, hat: 1, hum: 1, kalimba: 1,
  kick: 1, munch: 3, musicbox: 1, pop: 3, rain: 1, snore: 2, sparkle: 2, squawk: 2, squeak: 3, thud: 3, toot: 2, whoosh: 3, yawn: 1,
} as const
/** What toys are made of and what they say (world/toyVoice.ts), each loaded when a toy that needs it arrives. */
const TOYS = {
  balloon: 3, balloonrub: 2, basketball: 3, beachball: 3, bell: 1, clay: 2, crunch: 3, dough: 2, drum: 3, drumrim: 2, duck: 3, fruit: 3,
  ghost: 2, honk: 2, horn: 2, ice: 3, leather: 3, meow: 2, metal: 3, paper: 3, piano: 1, plastic: 3, plush: 3, rim: 3, roar: 2, rubber: 2,
  strum: 2, swish: 2, woof: 2,
} as const
const TAKES = { ...CORE, ...TOYS }
export type Cue = keyof typeof TAKES
/** `from`: where the sound starts, past any silence the MP3 encoder put in front. */
type Take = { buffer: AudioBuffer; from: number }

let enabled = false
let ctx: AudioContext | null = null
let master: GainNode | null = null
/** Pitch of Lim's voice: tiny Lim squeaks, big Lim rumbles. */
let voice = 1

const takes = new Map<string, Take>()
/** The cues this visit needs so far. */
const wanted = new Set(Object.keys(CORE) as Cue[])
let retryAt = 0

const fetchTake = Effect.fn('Sound.fetchTake')(function* (ac: AudioContext, name: string) {
  const res = yield* fetchExternal(`${BASE}/${name}.mp3`)
  if (!res.ok) return yield* new HttpStatusError({ status: res.status, message: `${name}: HTTP ${res.status}` })
  const buffer = yield* Effect.tryPromise({
    try: async () => ac.decodeAudioData(await res.arrayBuffer()),
    catch: (cause) => new DecodeError({ message: `${name}: ${String(cause)}` }),
  })
  const data = buffer.getChannelData(0)
  const first = data.findIndex((v) => Math.abs(v) > 0.01)
  takes.set(name, { buffer, from: Math.max(0, first) / buffer.sampleRate })
})

const asked = new Map<string, Promise<unknown>>()
/** Takes waiting their turn in a batch. */
const queued = new Set<string>()
/** One take, fetched once however many ask. Resolves with the error if it failed, else null. */
function loadTake(ac: AudioContext, name: string): Promise<unknown> {
  if (takes.has(name)) return Promise.resolve(null)
  let p = asked.get(name)
  if (!p) {
    p = runPromise(fetchTake(ac, name).pipe(Effect.as(null), Effect.catch((error) => Effect.succeed(error)))).finally(() => asked.delete(name))
    asked.set(name, p)
  }
  return p
}

/** Fetches whatever of `cues` is missing and not on its way. After a failure (offline, say) it waits before trying again. */
function loadTakes(ac: AudioContext, cues: Iterable<Cue> = wanted, force = false) {
  if (!force && performance.now() < retryAt) return
  const missing = [...cues]
    .flatMap((cue) => Array.from({ length: TAKES[cue] }, (_, i) => `${cue}-${i + 1}`))
    .filter((name) => !takes.has(name) && !asked.has(name) && !queued.has(name))
  if (!missing.length) return
  for (const name of missing) queued.add(name)
  let failed: unknown = null
  void runPromise(
    Effect.forEach(
      missing,
      (name) =>
        Effect.promise(() => loadTake(ac, name)).pipe(
          Effect.map((error) => {
            queued.delete(name)
            if (!error) return
            failed ??= error
            retryAt = performance.now() + 30_000
          }),
        ),
      { concurrency: 8, discard: true },
    ),
  ).then(() => failed && console.warn('[chat] some sounds did not load:', failed))
}

const context = (): AudioContext | null => {
  if (!enabled || typeof window === 'undefined' || !('AudioContext' in window)) return null
  if (!ctx) {
    ctx = new AudioContext()
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -14
    limiter.ratio.value = 8
    master = ctx.createGain()
    master.gain.value = 0.32
    master.connect(limiter).connect(ctx.destination)
  }
  return ctx
}

const ensure = (): AudioContext | null => {
  const ac = context()
  if (!ac) return null
  loadTakes(ac)
  if (ac.state === 'suspended') void ac.resume().catch(() => {})
  return ac.state === 'running' ? ac : null
}

// Share nine fixed positions. Overlapping hits never drag a ringing note across the stage.
const positions = new Map<number, StereoPannerNode>()
function output(ac: AudioContext, bus: GainNode, pan: number) {
  const slot = Math.round(Math.max(-1, Math.min(1, pan)) * 4)
  if (!slot || !ac.createStereoPanner) return bus
  let node = positions.get(slot)
  if (!node || node.context !== ac) {
    node = ac.createStereoPanner()
    node.pan.value = slot * 0.2
    node.connect(bus)
    positions.set(slot, node)
  }
  return node
}

type Play = {
  gain: number
  pan?: number
  delay?: number
  /** Playback speed: pitch and pace together. */
  rate?: number
  /** Random pitch, up to this many semitones either way, so a repeat never sounds pasted. */
  vary?: number
  /** Fades out by this many seconds; without it the take plays to its end. */
  dur?: number
}

const last = new Map<Cue, number>()
/** Any loaded take but the one just heard, unless it is the only one. */
function pick(cue: Cue): Take | undefined {
  const ready = Array.from({ length: TAKES[cue] }, (_, i) => i + 1).filter((i) => takes.has(`${cue}-${i}`))
  const fresh = ready.length > 1 ? ready.filter((i) => i !== last.get(cue)) : ready
  if (!fresh.length) return undefined
  const i = fresh[Math.floor(Math.random() * fresh.length)]
  last.set(cue, i)
  return takes.get(`${cue}-${i}`)
}

const play = (cue: Cue, { gain, pan = 0, delay = 0, rate = 1, vary = 0.6, dur }: Play) => {
  const ac = ensure()
  if (!ac || !master) return
  const take = pick(cue)
  if (!take) return
  const t0 = ac.currentTime + delay
  const src = ac.createBufferSource()
  const g = ac.createGain()
  src.buffer = take.buffer
  src.playbackRate.value = rate * 2 ** (((Math.random() * 2 - 1) * vary) / 12)
  g.gain.setValueAtTime(gain, t0)
  if (dur) {
    g.gain.setValueAtTime(gain, t0 + dur * 0.7)
    g.gain.linearRampToValueAtTime(0, t0 + dur)
  }
  src.connect(g).connect(output(ac, master, pan))
  src.start(t0, take.from)
  if (dur) src.stop(t0 + dur + 0.02)
}

/** Lim's own noises follow Lim's size, within what a sample can take. */
const say = (cue: Cue, how: Play) => play(cue, { ...how, rate: Math.min(2, Math.max(0.5, voice)) * (how.rate ?? 1) })

export type Instrument = 'kalimba' | 'musicbox'
/** The pitch each instrument was recorded at. */
const ROOT: Record<Instrument, number> = { kalimba: 440, musicbox: 880 }
const note = (instrument: Instrument, hz: number, how: Play) => play(instrument, { ...how, rate: hz / ROOT[instrument], vary: 0 })

const unit = (amt: number) => Math.min(1, Math.max(0.1, amt))

let lastBlip = -1
/** Counts the times sound went on, so a quick off and on answers with one chime. */
let switches = 0

export const sound = {
  get on() {
    return enabled
  },
  load() {
    try {
      enabled = localStorage.getItem(KEY) === '1'
    } catch {
      enabled = false
    }
    return enabled
  },
  setEnabled(on: boolean) {
    enabled = on
    try {
      localStorage.setItem(KEY, on ? '1' : '0')
    } catch {
      /* private mode */
    }
    if (!on) {
      void ctx?.suspend().catch(() => {})
      return
    }
    const ac = context()
    if (!ac) return
    // Resume inside the tap (iOS asks for that). The chime goes first and waits for no other file.
    const turn = ++switches
    void Promise.all([ac.resume(), loadTake(ac, 'chime-1')]).then(() => turn === switches && sound.chime(), () => {})
    loadTakes(ac, wanted, true)
  },
  /** Toys on stage will need these. While sound is off they are only remembered. */
  expect(cues: readonly Cue[]) {
    const fresh = cues.filter((cue) => !wanted.has(cue))
    for (const cue of fresh) wanted.add(cue)
    if (enabled && ctx) loadTakes(ctx, fresh, true)
  },
  setVoice(pitch: number) {
    voice = pitch
  },
  /** A toy's own sound (scene/foley.ts); `power` 0..1 is how hard. A harder knock is louder and a touch brighter. */
  toy(cue: Cue, { power, pan, delay, rate = 1, gain = 1 }: { power: number; pan?: number; delay?: number; rate?: number; gain?: number }) {
    const p = unit(power)
    play(cue, { pan, delay, gain: gain * (0.08 + 0.92 * p), rate: rate * (0.97 + p * 0.06), vary: 0.8 })
  },
  /** Rubbery bounce; `amt` 0..1 is how hard. */
  boing(amt = 0.5) {
    const a = unit(amt)
    say('boing', { gain: 0.5 + a * 0.6, rate: 0.9 + a * 0.2 })
  },
  /** Soft floor landing. */
  thud(amt = 0.5, pan = 0) {
    const a = unit(amt)
    play('thud', { pan, gain: 0.35 + a * 0.75, rate: 1.1 - a * 0.25 })
  },
  squeak(pan = 0) {
    say('squeak', { pan, gain: 0.45, vary: 1.5 })
  },
  pop() {
    play('pop', { gain: 1, vary: 1.5 })
  },
  /** One syllable of Lim's babble while a reply streams. Chunks can outrun a mouth, so some are skipped. */
  blip() {
    const now = ensure()?.currentTime
    if (now === undefined || (lastBlip >= 0 && now - lastBlip < 0.12)) return
    lastBlip = now
    say('blip', { gain: 0.24, rate: 1.15, vary: 3 })
  },
  /** One chew. */
  munch() {
    say('munch', { gain: 0.6, vary: 1.5 })
  },
  gulp() {
    say('gulp', { gain: 1 })
  },
  burp() {
    say('burp', { gain: 0.45 })
  },
  bonk(amt = 0.6, pan = 0) {
    const a = unit(amt)
    play('bonk', { pan, gain: 0.45 + a * 0.6, vary: 2 })
  },
  chime() {
    play('chime', { gain: 0.45, vary: 0 })
  },
  yawn() {
    say('yawn', { gain: 0.4 })
  },
  snore() {
    say('snore', { gain: 0.18 })
  },
  whoosh() {
    play('whoosh', { gain: 0.35, vary: 2 })
  },
  sparkle() {
    play('sparkle', { gain: 0.22, vary: 1 })
  },
  /** A melody: semitones above A4, one every `step` seconds. */
  tune(semis: readonly number[], step = 0.16, instrument: Instrument = 'kalimba') {
    semis.forEach((n, i) => note(instrument, 440 * 2 ** (n / 12), { gain: 0.32, delay: i * step }))
  },
  squawk() {
    play('squawk', { gain: 0.35, vary: 1 })
  },
  toot() {
    play('toot', { gain: 0.5, vary: 2 })
  },
  /** A spinning top's whirr, slowing down. */
  hum(dur = 2.4) {
    play('hum', { gain: 0.5, dur })
  },
  beep() {
    play('beep', { gain: 0.2, rate: [1.5, 2, 1.78][Math.floor(Math.random() * 3)], vary: 0 })
  },
  /** A fizzing fuse or a sparkler. */
  fizz(dur = 0.4) {
    play('fizz', { gain: 0.25, dur })
  },
  /** Soap bubbles popping, a few at a time. */
  bubbles(count = 4) {
    for (let i = 0; i < count; i++) play('bubble', { gain: 0.3, vary: 5, delay: 0.25 + i * (0.12 + Math.random() * 0.2) })
  },
  rain(dur = 2) {
    play('rain', { gain: 0.45, dur })
  },
  /** Dance floor: kick on the beat, shaker and a bass note between, a kalimba on top. */
  beat(step: number) {
    if (step % 2 === 0) play('kick', { gain: 1.1, vary: 0 })
    else {
      play('hat', { gain: 0.16, vary: 0.5 })
      note('kalimba', [110, 110, 146.8, 98][Math.floor(step / 2) % 4], { gain: 0.4, dur: 0.24 })
    }
    note('kalimba', [659, 784, 880, 784, 988, 880, 784, 659][step % 8], { gain: 0.22, dur: 0.3 })
  },
}
