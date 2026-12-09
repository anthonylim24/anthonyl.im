import { describe, expect, it } from 'vitest'
import {
  SCAN_FOODS,
  STAGES,
  THRESHOLDS,
  TIMELINE,
  dimAt,
  flightAt,
  flightPose,
  peelAt,
  raiseAt,
  REGISTER,
  registeredBox,
  stageAt,
  stageIndexAt,
  traceAt,
  type Box,
} from '../timeline'

describe('stageAt', () => {
  it('reproduces the table of the direction', () => {
    expect(stageAt(0)).toMatchObject({ step: 0, status: 'none', labelled: [], landed: [], kcal: 0 })
    expect(stageAt(0.1)).toMatchObject({ step: 0, status: 'looking' })
    expect(stageAt(0.2)).toMatchObject({ step: 1, status: 'looking', labelled: [] })
    expect(stageAt(0.3)).toMatchObject({ labelled: ['croissant'], status: 'looking' })
    expect(stageAt(0.43)).toMatchObject({ labelled: ['croissant', 'latte'], status: 'found', phase: { croissant: 'photo', latte: 'photo' } })
    expect(stageAt(0.45).phase).toEqual({ croissant: 'cut', latte: 'photo' })
    expect(stageAt(0.48).phase).toEqual({ croissant: 'cut', latte: 'cut' })
  })

  it('is mid-peel at 0.53 with the figure at 0, down at 0.69 with 457, and 517 at 0.87', () => {
    expect(stageAt(0.53)).toMatchObject({ step: 2, kcal: 0, landed: [], phase: { croissant: 'peel', latte: 'cut' } })
    expect(peelAt(0.53, 'croissant')).toBeGreaterThan(0.3)
    expect(flightAt(0.53, 'croissant')).toBe(0)
    expect(stageAt(0.62)).toMatchObject({ kcal: 0, phase: { croissant: 'flight' } })
    expect(stageAt(0.69)).toMatchObject({ kcal: 457, landed: ['croissant'], phase: { croissant: 'down', latte: 'cut' } })
    expect(stageAt(0.8)).toMatchObject({ kcal: 457, phase: { latte: 'flight' } })
    expect(stageAt(0.87)).toMatchObject({ kcal: 517, landed: ['croissant', 'latte'] })
    expect(stageAt(1)).toMatchObject({ kcal: 517, step: 2, status: 'found' })
  })

  it('gives a threshold to the stage it starts, and the same object across a stage', () => {
    THRESHOLDS.forEach((at, i) => {
      expect(stageIndexAt(at)).toBe(i + 1)
      expect(stageIndexAt(at - 1e-9)).toBe(i)
    })
    expect(stageAt(0.51)).toBe(stageAt(0.55))
    expect(STAGES).toHaveLength(THRESHOLDS.length + 1)
    expect([...THRESHOLDS]).toEqual([...THRESHOLDS].sort((a, b) => a - b))
    expect(new Set(THRESHOLDS).size).toBe(THRESHOLDS.length)
  })

  it('holds outside 0..1 and for junk', () => {
    expect(stageIndexAt(-1)).toBe(0)
    expect(stageIndexAt(Number.NaN)).toBe(0)
    expect(stageIndexAt(7)).toBe(THRESHOLDS.length)
  })

  it('is a function of p alone: any walk ends where a jump would', () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let i = 0; i < 500; i += 1) {
      const p = random()
      const stage = stageAt(p)
      // A sticker is on the photo, in the air or on the page: one place, always.
      for (const id of SCAN_FOODS) {
        const down = stage.landed.includes(id)
        expect(down).toBe(stage.phase[id] === 'down')
        expect(down).toBe(p >= TIMELINE.foods[id].flight[1])
        if (down) expect(flightAt(p, id)).toBe(1)
      }
      expect(stage.kcal).toBe((stage.landed.includes('croissant') ? 457 : 0) + (stage.landed.includes('latte') ? 60 : 0))
    }
  })
})

describe('continuous values', () => {
  it('dims to 0.55 between 0.08 and 0.14', () => {
    expect(dimAt(0.05)).toBe(0)
    expect(dimAt(0.11)).toBeCloseTo(0.275, 6)
    expect(dimAt(0.2)).toBe(0.55)
    expect(dimAt(1)).toBe(0.55)
  })

  it('draws the croissant, then the latte', () => {
    expect(traceAt(0.14, 'croissant')).toBe(0)
    expect(traceAt(0.21, 'croissant')).toBeCloseTo(0.5, 6)
    expect(traceAt(0.28, 'croissant')).toBe(1)
    expect(traceAt(0.28, 'latte')).toBe(0)
    expect(traceAt(0.42, 'latte')).toBe(1)
  })

  it('peels to 0.42, lies back over the first quarter of the flight, and is flat once down', () => {
    expect(peelAt(0.5, 'croissant')).toBe(0)
    expect(peelAt(0.56, 'croissant')).toBeCloseTo(0.42, 6)
    expect(peelAt(0.575, 'croissant')).toBeCloseTo(0.21, 6)
    expect(peelAt(0.59, 'croissant')).toBe(0)
    expect(peelAt(0.68, 'croissant')).toBe(0)
    expect(peelAt(0.72, 'latte')).toBeGreaterThan(0.3)
    expect(peelAt(0.74, 'latte')).toBeCloseTo(0.42, 6)
    // One fold at a time.
    for (let p = 0; p <= 1; p += 0.005) expect(Math.min(peelAt(p, 'croissant'), peelAt(p, 'latte'))).toBe(0)
  })

  it('raises the page only while the croissant flies', () => {
    expect(raiseAt(0.55)).toBe(0)
    expect(raiseAt(0.7)).toBe(1)
  })
})

describe('flightPose', () => {
  const from: Box = { cx: 200, cy: 300, w: 240, h: 170 }
  const to: Box = { cx: 900, cy: 420, w: 120, h: 85 }

  it('starts exactly on the photo and ends exactly on the slot at its tilt', () => {
    expect(flightPose(from, to, -6, 120, 0)).toEqual({ x: 200, y: 300, scale: 1, rotate: 0 })
    const end = flightPose(from, to, -6, 120, 1)
    expect(end.x).toBeCloseTo(900, 9)
    expect(end.y).toBeCloseTo(420, 9)
    expect(end.scale).toBeCloseTo(0.5, 9)
    expect(end.rotate).toBeCloseTo(-6, 9)
  })

  it('bows toward the top of the screen, comes down onto the slot still moving, and clamps t', () => {
    for (const t of [0.25, 0.5, 0.75]) {
      const at = flightPose(from, to, -6, 120, t)
      const line = from.cy + ((at.x - from.cx) / (to.cx - from.cx)) * (to.cy - from.cy)
      expect(at.y).toBeLessThan(line)
    }
    // A tenth of the flight from touchdown it is still well short of the slot: it lands, it does not hang.
    const late = flightPose(from, to, -6, 120, 0.9)
    expect(Math.hypot(late.x - to.cx, late.y - to.cy)).toBeGreaterThan(20)
    expect(flightPose(from, to, -6, 120, -3)).toEqual(flightPose(from, to, -6, 120, 0))
    expect(flightPose(from, to, -6, 120, 9)).toEqual(flightPose(from, to, -6, 120, 1))
  })
})

describe('registeredBox', () => {
  it('is the die-cut box about the food, a little larger than its bounds, in the sticker aspect', () => {
    const bounds = { x: 112, y: 221, w: 379, h: 261 }
    const box = registeredBox('croissant', bounds, 1040 / 739)
    expect(box.w).toBeGreaterThan(379)
    expect(box.w).toBeCloseTo(379 / REGISTER.croissant.fit, 6)
    expect(box.h).toBeCloseTo(box.w / (1040 / 739), 6)
    expect(Math.abs(box.cx - 301.5)).toBeLessThan(2)
    expect(Math.abs(box.cy - 351.5)).toBeLessThan(2)
  })
})
