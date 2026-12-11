import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { CUES, POP_S, createLevels, cueOf, drift, easeRig, rigTarget, swell, type Cue, type RigInput } from '../scene/rig'

const input = (over: Partial<RigInput> = {}): RigInput => ({
  cue: 'calm', night: 0, place: 0, placeKey: new THREE.Color('#FFD27A'), placeSky: new THREE.Color('#7EC8FF'), toys: null, pop: 0, ...over,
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
        const l = at({ cue, night, place: 1, toys: new THREE.Color('#FF0000') })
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
