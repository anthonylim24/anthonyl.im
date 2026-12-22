import { pick } from './math'

/**
 * The creature's voice: a small throat of two oscillators through moving vowel filters. Silent until the visitor turns
 * sound on.
 */
type Vowel = readonly [number, number]
const VOWELS: readonly Vowel[] = [[760, 1250], [420, 2100], [520, 960], [340, 780], [620, 1750]]

let ctx: AudioContext | null = null
let out: AudioNode | null = null
let on = false

/** Runs `play` with a live context, or not at all. Silence is fine. */
function sound(play: (ctx: AudioContext, out: AudioNode, t: number) => void) {
  if (!on || !ctx || !out) return
  try {
    play(ctx, out, ctx.currentTime)
  } catch {
    /* A browser that refuses a node just stays quiet. */
  }
}

function syllable(c: AudioContext, to: AudioNode, t: number, from: number, end: number, len: number, volume: number, v = Math.floor(Math.random() * 5)) {
  const throat = c.createOscillator()
  const chest = c.createOscillator()
  throat.type = 'sawtooth'
  chest.type = 'triangle'
  for (const [o, k] of [[throat, 1], [chest, 1.006]] as const) {
    o.frequency.setValueAtTime(from * k, t)
    o.frequency.exponentialRampToValueAtTime(end * k, t + len)
  }
  const gain = c.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.03, len / 3))
  gain.gain.setValueAtTime(volume, t + len * 0.55)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len)
  for (const i of [0, 1] as const) {
    const formant = c.createBiquadFilter()
    formant.type = 'bandpass'
    formant.Q.value = i ? 8 : 5
    formant.frequency.setValueAtTime(VOWELS[v][i], t)
    formant.frequency.linearRampToValueAtTime(VOWELS[(v + 1) % 5][i], t + len)
    throat.connect(formant).connect(gain)
  }
  const body = c.createGain()
  body.gain.value = 0.35
  chest.connect(body).connect(gain)
  gain.connect(to)
  for (const o of [throat, chest]) {
    o.start(t)
    o.stop(t + len + 0.02)
  }
}

function noise(c: AudioContext, to: AudioNode, t: number, len: number, pitch: number, volume: number, q = 1, type: BiquadFilterType = 'bandpass') {
  const n = Math.floor(c.sampleRate * len)
  const buffer = c.createBuffer(1, n, c.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / n)
  const source = c.createBufferSource()
  const filter = c.createBiquadFilter()
  const gain = c.createGain()
  source.buffer = buffer
  filter.type = type
  filter.frequency.value = pitch
  filter.Q.value = q
  gain.gain.value = volume
  source.connect(filter).connect(gain).connect(to)
  source.start(t)
}

export const voice = {
  /** Call from a tap: browsers only start audio from one. */
  turn(sounding: boolean) {
    on = sounding
    if (!on || typeof AudioContext === 'undefined') return
    if (!ctx) {
      ctx = new AudioContext()
      const soft = ctx.createDynamicsCompressor()
      const gain = ctx.createGain()
      gain.gain.value = 0.5
      soft.connect(gain).connect(ctx.destination)
      out = soft
    }
    void ctx.resume()
    voice.talk(3)
  },
  talk: (words: number) =>
    sound((c, to, t) => {
      for (let i = 0; i < Math.min(6, Math.max(2, words)); i++) {
        const pitch = 390 * (0.88 + Math.random() * 0.3)
        const len = 0.095 * (0.8 + Math.random() * 0.6)
        syllable(c, to, t, pitch, pitch * 1.05, len, 0.24)
        t += len * 1.12
      }
    }),
  giggle: () =>
    sound((c, to, t) => {
      for (let i = 0; i < 6; i++) syllable(c, to, t + i * 0.105, 560 + i * 18 + Math.random() * 40, 430, 0.075, 0.24, 1)
    }),
  yawn: () =>
    sound((c, to, t) => {
      syllable(c, to, t, 280, 460, 0.6, 0.16, 0)
      syllable(c, to, t + 0.6, 460, 190, 0.9, 0.16, 3)
    }),
  purr: () =>
    sound((c, to, t) => {
      for (let i = 0; i < 14; i++) noise(c, to, t + i * 0.042, 0.035, 120, 0.9, 2)
    }),
  sneeze: () =>
    sound((c, to, t) => {
      syllable(c, to, t, 300, 620, 0.42, 0.16, 0)
      noise(c, to, t + 0.52, 0.2, 2600, 0.8, 0.5, 'highpass')
      syllable(c, to, t + 0.5, 700, 260, 0.2, 0.26, 1)
    }),
  gulp: () =>
    sound((c, to, t) => {
      syllable(c, to, t, 260, 120, 0.14, 0.3, 3)
      syllable(c, to, t + 0.2, 380, 560, 0.22, 0.24, 0)
    }),
  crunch: () => sound((c, to, t) => noise(c, to, t, 0.09, pick([1100, 1500, 1900]), 1.1, 0.8)),
  whoosh: () => sound((c, to, t) => noise(c, to, t, 0.28, 900, 0.3, 0.8)),
  boop: () => sound((c, to, t) => syllable(c, to, t, 700, 900, 0.09, 0.25, 1)),
}
