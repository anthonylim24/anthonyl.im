import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { CUES, POP_S, createFlash, createLevels, cueOf, drift, easeRig, flashStep, flashed, hit, rigTarget, swell, type Cue, type RigInput } from '../scene/rig'

const input = (over: Partial<RigInput> = {}): RigInput => ({
  cue: 'calm', night: 0, place: 0, placeKey: new THREE.Color('#FFD27A'), placeSky: new THREE.Color('#7EC8FF'), toys: null, pop: 0,
  focus: null, pit: 0, pitColor: new THREE.Color('#FF8FA8'), flash: 0, ...over,
})
const at = (over: Partial<RigInput> = {}) => rigTarget(input(over), createLevels())
const warmth = (c: THREE.Color) => c.r - c.b

describe('cueOf', () => {
  const base = { mood: 'idle', face: 'idle', conjuring: false, sleeping: false }
  it('puts a reply in the making first', () => {
    expect(cueOf({ ...base, mood: 'thinking', face: 'happy' })).toBe('thinking')
    expect(cueOf({ ...base, conjuring: true })).toBe('thinking')
  })
  it('reads the face and the mood', () => {
    expect(cueOf({ ...base, face: 'happy' })).toBe('happy')
    expect(cueOf({ ...base, mood: 'sad' })).toBe('sad')
    expect(cueOf({ ...base, mood: 'talking' })).toBe('talking')
    expect(cueOf({ ...base, sleeping: true })).toBe('sleepy')
    expect(cueOf(base)).toBe('calm')
  })
  it('lets the mood outrank a face still showing', () => {
    expect(cueOf({ ...base, mood: 'sad', face: 'happy' })).toBe('sad')
    expect(cueOf({ ...base, mood: 'happy', face: 'sad' })).toBe('happy')
  })
})

describe('rigTarget', () => {
  it('keeps the studio as it was when calm', () => {
    const day = at()
    expect(day.key).toBeCloseTo(1.6)
    expect(day.env).toBeCloseTo(0.78)
    expect(day.keyColor.getHexString()).toBe(new THREE.Color('#FFF3E6').getHexString())
    const night = at({ night: 1 })
    expect(night.key).toBeCloseTo(0.85)
    expect(night.rim).toBeCloseTo(1.4)
    expect(night.keyColor.getHexString()).toBe(new THREE.Color('#C4D2F2').getHexString())
  })

  it('warms the key and pinks the rim when happy, cools it when sad', () => {
    const calm = at()
    const happy = at({ cue: 'happy' })
    const sad = at({ cue: 'sad' })
    expect(warmth(happy.keyColor)).toBeGreaterThan(warmth(calm.keyColor))
    expect(happy.rimColor.r).toBeGreaterThan(happy.rimColor.g)
    expect(happy.key).toBeGreaterThan(calm.key)
    expect(warmth(sad.keyColor)).toBeLessThan(warmth(calm.keyColor))
    expect(sad.fillColor.b).toBeGreaterThan(sad.fillColor.r)
    expect(sad.key).toBeLessThan(calm.key)
  })

  it('sweeps the key only while thinking, and lifts the front while talking', () => {
    for (const cue of Object.keys(CUES) as Cue[]) expect(at({ cue }).sweep).toBe(cue === 'thinking' ? 1 : 0)
    expect(at({ cue: 'talking' }).front).toBeGreaterThan(at().front)
  })

  it('never dims a light with a gel, and never goes garish', () => {
    for (const cue of Object.keys(CUES) as Cue[]) {
      for (const night of [0, 1]) {
        const l = at({ cue, night, place: 1, toys: new THREE.Color('#FF0000'), pit: 1, pitColor: new THREE.Color('#FFD25E') })
        for (const c of [l.keyColor, l.frontColor, l.fillColor, l.rimColor, l.sky]) {
          // In sRGB, the brightest channel near 1 and none under 60% of it: a tint, not a coloured lamp.
          const { r, g, b } = c.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace)
          expect(Math.max(r, g, b)).toBeGreaterThan(0.85)
          expect(Math.min(r, g, b) / Math.max(r, g, b)).toBeGreaterThan(0.6)
        }
        expect(l.key / CUES[cue].key).toBeCloseTo(at({ night }).key)
      }
    }
  })

  it('takes a place\'s sun on the key and its sky on the fill, by its share', () => {
    const half = at({ place: 0.5 })
    const whole = at({ place: 1 })
    expect(warmth(whole.keyColor)).toBeGreaterThan(warmth(half.keyColor))
    expect(whole.fillColor.b).toBeGreaterThan(whole.fillColor.r)
    expect(at({ place: 0 }).fillColor.getHexString()).toBe(at().fillColor.getHexString())
  })

  it('tints the fill toward the toys', () => {
    const red = at({ toys: new THREE.Color('#FF4040') })
    expect(red.fillColor.r - red.fillColor.b).toBeGreaterThan(at().fillColor.r - at().fillColor.b)
  })

  it('swells the key on a reveal, smoothly, and lets it go', () => {
    expect(swell(0)).toBe(0)
    expect(swell(POP_S)).toBe(0)
    expect(swell(POP_S / 2)).toBeCloseTo(1)
    // No step anywhere: a twentieth of the swell moves it by under a fifth.
    for (let s = 0; s < POP_S; s += POP_S / 20) expect(Math.abs(swell(s + POP_S / 20) - swell(s))).toBeLessThan(0.2)
    expect(at({ pop: 1 }).key).toBeGreaterThan(at().key * 1.5)
    expect(at({ pop: 1 }).back).toBeGreaterThan(0.4)
    expect(at().back).toBe(0)
  })

  it('is off its calm studio only under a cue or a reveal, so a calm stage skips the rig terms', () => {
    expect(at().off).toBe(0)
    expect(at({ night: 1, toys: new THREE.Color('#FF4040') }).off).toBe(0)
    expect(at({ cue: 'happy' }).off).toBe(1)
    expect(at({ pop: 0.2 }).off).toBe(1)
  })
})

describe('following the action', () => {
  it('leans the key toward the action and follows it, and lets it go', () => {
    const right = at({ focus: new THREE.Vector3(3, 0.5, 0) })
    const left = at({ focus: new THREE.Vector3(-3, 0.5, 0) })
    expect(right.follow).toBe(1)
    expect(right.lean).toBeGreaterThan(0.2)
    expect(left.lean).toBeLessThan(-0.2)
    // However far out, the lean stays a lean.
    expect(Math.abs(at({ focus: new THREE.Vector3(40, 0, 0) }).lean)).toBeLessThanOrEqual(0.5)
    expect(at().follow).toBe(0)
    // Following alone is no cue: a calm stage with a toy in flight still skips the rig's per-pixel terms.
    expect(right.off).toBe(0)
  })

  it('turns the follow dials faster than the mood', () => {
    const cur = rigTarget(input(), createLevels())
    const target = rigTarget(input({ cue: 'happy', focus: new THREE.Vector3(3, 0, 0) }), createLevels())
    easeRig(cur, target, 0.05, 0.5)
    expect(cur.follow).toBeCloseTo(0.5)
    expect(cur.key - 1.6).toBeLessThan((target.key - 1.6) * 0.1)
  })

  it('bounces the pit\'s colour into the fill and the room, by how full it is', () => {
    const pink = new THREE.Color('#FF8FA8')
    const tint = (l: ReturnType<typeof at>) => l.fillColor.r - l.fillColor.b
    expect(tint(at({ pit: 1, pitColor: pink }))).toBeGreaterThan(tint(at({ pit: 0.3, pitColor: pink })))
    expect(tint(at({ pit: 0.3, pitColor: pink }))).toBeGreaterThan(tint(at()))
    expect(at({ pit: 1, pitColor: pink }).sky.r - at({ pit: 1, pitColor: pink }).sky.b).toBeGreaterThan(at().sky.r - at().sky.b)
  })

  it("carries the pit's own colour, and invents none where the pit has none", () => {
    // A pit of blue gumballs throws blue and one of green throws green: the fill used to be gelled towards
    // the mean of all six, which is a beige whose hue is what is left over after they cancel, so every pit
    // threw the same salmon however it was made up.
    const blue = at({ pit: 1, pitColor: new THREE.Color('#9FD3FF') }).fillColor
    const green = at({ pit: 1, pitColor: new THREE.Color('#B7F0A6') }).fillColor
    expect(blue.b - blue.r).toBeGreaterThan(green.b - green.r + 0.04)
    expect(green.g - green.r).toBeGreaterThan(blue.g - blue.r + 0.02)
    // And a colourless pit adds no colour: it lightens the fill and leaves it the cool one it was, where
    // forcing the gel's chroma up read a grey as a red and warmed the fill with it.
    const grey = at({ pit: 1, pitColor: new THREE.Color('#BFBFBF') }).fillColor
    expect(grey.r - grey.b).toBeLessThan(0)
  })
})

describe('a landing\'s pop', () => {
  it('rises fast, falls away within a second, and never strobes under repeated hits', () => {
    const f = createFlash()
    hit(f, 1)
    const levels: number[] = []
    for (let i = 0; i < 60; i++) levels.push(flashStep(f, 1 / 60))
    const top = Math.max(...levels)
    expect(top).toBeGreaterThan(0.5)
    expect(levels.indexOf(top)).toBeLessThan(15)
    expect(levels[levels.length - 1]).toBeLessThan(0.1)
    for (let i = 0; i < 60; i++) flashStep(f, 1 / 60)
    expect(f.level).toBe(0)
    // Hits every tenth of a second: the light holds up, it does not pulse.
    const g = createFlash()
    const held: number[] = []
    for (let i = 0; i < 120; i++) {
      if (i % 6 === 0) hit(g, 0.6)
      held.push(flashStep(g, 1 / 60))
    }
    const late = held.slice(60)
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(0.3)
  })

  it('lifts and warms the key on top of the eased dials, and leaves a calm frame calm', () => {
    const calm = rigTarget(input(), createLevels())
    const popped = flashed(rigTarget(input({ flash: 1 }), createLevels()), createLevels())
    expect(popped.key).toBeGreaterThan(calm.key * 1.4)
    expect(warmth(popped.keyColor)).toBeGreaterThan(warmth(calm.keyColor))
    expect(popped.back).toBeGreaterThan(0.2)
    expect(popped.off).toBe(1)
    const same = flashed(calm, createLevels())
    expect(same.key).toBe(calm.key)
    expect(same.off).toBe(0)
    expect(same.keyColor.equals(calm.keyColor)).toBe(true)
  })
})

describe('easeRig', () => {
  it('eases toward the target, then settles and reports still', () => {
    const cur = rigTarget(input(), createLevels())
    const target = rigTarget(input({ cue: 'happy' }), createLevels())
    expect(easeRig(cur, target, 0.2)).toBe(true)
    expect(cur.key).toBeGreaterThan(1.6)
    expect(cur.key).toBeLessThan(target.key)
    let frames = 0
    while (easeRig(cur, target, 0.2) && frames < 200) frames++
    expect(frames).toBeLessThan(40)
    expect(cur.key).toBe(target.key)
    expect(easeRig(cur, target, 0.2)).toBe(false)
  })

  it('snaps with k = 1, as reduced motion asks', () => {
    const cur = rigTarget(input(), createLevels())
    const target = rigTarget(input({ cue: 'sad', night: 1 }), createLevels())
    expect(easeRig(cur, target, 1)).toBe(false)
    expect(cur.fillColor.equals(target.fillColor)).toBe(true)
  })
})

it('drifts the softbox slowly: under a hundredth of a radian a second', () => {
  for (let t = 0; t < 60; t += 0.5) {
    const [a, b] = drift(t)
    const [c, d] = drift(t + 0.1)
    expect(Math.hypot(c - a, d - b) / 0.1).toBeLessThan(0.016)
  }
})
