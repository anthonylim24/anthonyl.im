import { describe, expect, it } from 'vitest'
import { CRAWL_MS, GRACE_MS, ours, parseFit, shed, startTier, strike, type Tier } from '../scene/quality'

const desk = { webgpu: true, phone: false }
const gl2 = { webgpu: false, phone: false }
const phone = { webgpu: true, phone: true }
const slow = (median: number, density = 1, floor = 1) => ({ median, density, floor })

describe('where the stage starts', () => {
  it('starts Auto at full quality, or where it settled last time on this device', () => {
    expect(startTier('auto', desk, null)).toBe('high')
    expect(startTier('auto', desk, 'mid')).toBe('mid')
    expect(startTier('auto', desk, 'low')).toBe('low')
  })

  it('starts Auto on a phone on medium, and never goes above it', () => {
    expect(startTier('auto', phone, null)).toBe('mid')
    expect(startTier('auto', phone, 'high')).toBe('mid')
    expect(startTier('auto', phone, 'low')).toBe('low')
    expect(startTier('high', phone, null)).toBe('high')
  })

  it('gives High and Low exactly what they say, whatever Auto learned', () => {
    expect(startTier('high', desk, 'low')).toBe('high')
    expect(startTier('low', desk, 'high')).toBe('low')
  })

  it('has one picture on the WebGL2 fallback, unless Low is asked for', () => {
    expect(startTier('auto', gl2, 'high')).toBe('mid')
    expect(startTier('high', gl2, null)).toBe('mid')
    expect(startTier('low', gl2, null)).toBe('low')
  })
})

describe('Auto shedding load', () => {
  it('gives up bounced light first, then pixels, then the lens', () => {
    let tier: Tier = 'high'
    tier = shed(tier, slow(25, 1.35, 0.8))
    expect(tier).toBe('mid')
    // The same tier back: the loop traces fewer pixels.
    expect(shed(tier, slow(25, 1.35, 0.8))).toBe('mid')
    expect(shed(tier, slow(25, 0.8, 0.8))).toBe('low')
    expect(shed('low', slow(80, 0.55, 0.55))).toBe('low')
  })

  it('drops every extra at once when frames crawl', () => {
    expect(shed('high', slow(CRAWL_MS + 10, 1.35, 0.8))).toBe('low')
  })
})

describe('whose fault a slow window is', () => {
  it('blames the stage when its work cannot fit the frame', () => {
    expect(ours(22, 33)).toBe(true)
    expect(ours(120, 130)).toBe(true)
    expect(ours(7, 11)).toBe(true)
  })

  it('holds on a display capped at 30 Hz with the stage mostly idle', () => {
    expect(ours(5, 33)).toBe(false)
    expect(ours(12, 33)).toBe(false)
  })
})

describe('when Auto acts', () => {
  const start = 0
  it('never in the first seconds, and only on a second slow window in a row', () => {
    expect(strike({ count: 0, at: 0 }, GRACE_MS - 100, start, 30).act).toBe(false)
    const first = strike({ count: 0, at: 0 }, GRACE_MS + 1000, start, 30)
    expect(first.act).toBe(false)
    expect(strike(first.strikes, GRACE_MS + 2500, start, 30).act).toBe(true)
  })

  it('starts counting again after a smooth stretch', () => {
    const first = strike({ count: 0, at: 0 }, GRACE_MS + 1000, start, 30)
    expect(strike(first.strikes, GRACE_MS + 9000, start, 30).act).toBe(false)
  })

  it('counts windows in a row however long a slow device takes to fill one', () => {
    const first = strike({ count: 0, at: 0 }, GRACE_MS + 1000, start, 50)
    expect(first.act).toBe(false)
    expect(strike(first.strikes, GRACE_MS + 1000 + 90 * 50, start, 50).act).toBe(true)
  })

  it('acts on the first window when frames crawl', () => {
    expect(strike({ count: 0, at: 0 }, GRACE_MS + 1000, start, CRAWL_MS + 10).act).toBe(true)
  })
})

describe('what Auto remembers', () => {
  const now = 1_000_000_000_000
  const day = 24 * 3600 * 1000
  it('keeps medium for a week and low for a day, and forgets what it cannot read', () => {
    const kept = (tier: unknown, age: number) => parseFit(JSON.stringify({ tier, at: now - age }), now)
    expect(kept('mid', 3 * day)).toBe('mid')
    expect(kept('mid', 8 * day)).toBeNull()
    expect(kept('low', 1000)).toBe('low')
    expect(kept('low', 2 * day)).toBeNull()
    expect(kept('ultra', 0)).toBeNull()
    // What the old renderer saved starts afresh.
    expect(parseFit(JSON.stringify({ look: 'lit', rung: 'ssr', at: now }), now)).toBeNull()
    expect(parseFit('{', now)).toBeNull()
    expect(parseFit(null, now)).toBeNull()
  })
})
