/**
 * Every knock on the stage, in the toy's own voice (world/toyVoice.ts). The scene reports what
 * happened and how hard; this decides whether it is heard, how loud, and in which sound, so a toy
 * rolling to a stop falls quiet and a heap of them never turns to noise.
 */
import { sound, type Cue } from '../sound'
import type { ToyVoice } from '../world/toyVoice'

type Sounding = { readonly voice: ToyVoice }

/** The same toy is not heard again within this many seconds, unless hit much harder. */
const GAP = 0.11
/** At most this many knocks in any such stretch, over the whole stage. */
const CROWD = { knocks: 4, seconds: 0.12 }

/** Hand patterns for a tapped drum, after the tap itself: when, where on the skin, how hard. */
const FILLS: readonly (readonly (readonly [number, 'drum' | 'drumrim', number])[])[] = [
  [[0.16, 'drumrim', 0.5], [0.24, 'drumrim', 0.6], [0.4, 'drum', 0.9]],
  [[0.13, 'drum', 0.6], [0.26, 'drum', 0.7], [0.39, 'drumrim', 0.8]],
  [[0.2, 'drum', 0.7], [0.3, 'drumrim', 0.5], [0.4, 'drumrim', 0.6], [0.5, 'drum', 0.9]],
]

/** A fixture's sounds: what a ball rings on it, and the net. */
const FIXTURE = {
  hoop: { knock: 'rim', rate: 1, net: 1 },
  goal: { knock: 'metal', rate: 0.75, net: 0.8 },
} as const
type FixtureKind = keyof typeof FIXTURE

/** Speed or impulse to 0..1: silent below `least`, full at `most`. */
const force = (x: number, least: number, most: number) => (x < least ? 0 : Math.min(1, 0.1 + (0.9 * (x - least)) / (most - least)))

/** `now`: seconds on the scene's clock. */
export function createFoley(now: () => number) {
  const heard = new WeakMap<Sounding, { at: number; power: number }>()
  let recent: number[] = []
  let fill = 0

  const hit = (voice: ToyVoice, power: number, pan: number, cue: Cue = voice.hit) =>
    sound.toy(cue, { power, pan, rate: voice.rate, gain: voice.gain })

  /** A knock nobody asked for: heard if this toy has been quiet and the stage is not too busy. */
  const knock = (toy: Sounding, power: number, pan: number) => {
    if (power <= 0) return false
    const t = now()
    const before = heard.get(toy)
    if (before && t - before.at < GAP && power < before.power * 1.5) return false
    recent = recent.filter((at) => t - at < CROWD.seconds)
    if (recent.length >= CROWD.knocks) return false
    recent.push(t)
    heard.set(toy, { at: t, power })
    hit(toy.voice, power, pan)
    return true
  }
  /** The visitor or Lim did it: always heard, and the bump that comes with it is not. */
  const act = (toy: Sounding, power: number) => void heard.set(toy, { at: now(), power })

  return {
    /** Loads what a toy will need. */
    meet({ voice }: Sounding) {
      const cues = [voice.hit, voice.say, voice.squeeze, voice.chew].filter((cue) => cue !== undefined)
      sound.expect(voice.hit === 'drum' ? [...cues, 'drumrim'] : cues)
    },
    meetFixture: (kind: FixtureKind) => sound.expect([FIXTURE[kind].knock, 'swish']),
    meetPit: () => sound.expect(['rubber']),

    /** It met the floor or a wall at `speed`. A toy in hand has to be slammed. */
    bounce: (toy: Sounding, speed: number, pan: number, held = false) => void knock(toy, force(speed, held ? 3 : 1.6, 10), pan),
    /** Two toys ran into each other. */
    collide(a: Sounding, b: Sounding, impulse: number, pan: number) {
      const power = force(impulse, 2.5, 10)
      knock(a, power, pan)
      knock(b, power * 0.8, pan)
    },
    /** It ran into Lim: the toy, and jelly under it if it was a real thump. Lim's breathing nudges what leans on it, unheard. */
    lim(toy: Sounding, impulse: number, pan: number) {
      const power = force(impulse, 4, 14)
      if (knock(toy, power, pan) && power > 0.4) sound.thud(power * 0.5, pan)
    },
    /** Kicked, headed or shot. */
    strike(toy: Sounding, power: number, pan: number) {
      act(toy, power)
      hit(toy.voice, power, pan)
    },
    /** Tapped, `edge` 0 in the middle to 1 at the side. */
    tap(toy: Sounding, edge: number, pan: number) {
      act(toy, 1)
      const { voice } = toy
      if (voice.say !== 'drum') {
        hit(voice, voice.say ? 0.3 : 0.6, pan)
        if (voice.say) hit({ ...voice, gain: 0.7 }, 0.8, pan, voice.say)
        return
      }
      hit(voice, 0.9, pan, edge > 0.6 ? 'drumrim' : 'drum')
      for (const [delay, cue, power] of FILLS[fill++ % FILLS.length]) sound.toy(cue, { power, pan, delay, rate: voice.rate, gain: voice.gain })
    },
    /** Picked up or hugged. */
    squeeze(toy: Sounding, pan: number) {
      const { voice } = toy
      hit(voice, voice.squeeze ? 0.5 : 0.15, pan, voice.squeeze)
    },
    /** Lim's `bite`th chew of it. A crisp thing crunches until it is mush. */
    chew(toy: Sounding, bite: number) {
      if (toy.voice.chew && bite < 2) hit({ ...toy.voice, gain: 1 }, 0.9 - bite * 0.3, 0, toy.voice.chew)
      else sound.munch()
    },
    /** Something knocked the hoop or the goal at `speed`. */
    fixture: (kind: FixtureKind, speed: number, pan: number) =>
      sound.toy(FIXTURE[kind].knock, { power: force(speed, 2, 12), pan, rate: FIXTURE[kind].rate, gain: 0.8 }),
    net: (kind: FixtureKind, pan: number) => sound.toy('swish', { power: 0.8, pan, rate: FIXTURE[kind].net, gain: 0.8 }),
    /** The ball pit took a knock. */
    pit: (speed: number) => sound.toy('rubber', { power: force(speed, 3, 14), rate: 1.2, gain: 0.7 }),
  }
}
