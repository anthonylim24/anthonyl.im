import { describe, expect, it } from 'vitest'
import { streakTilt } from '../scene/env'

// A streak is drawn vertical, then turned by streakTilt about z. Its top end
// (0, 1) lands at (-sin θ, cos θ), which must point back along the motion.
const top = (vx: number, vy: number) => {
  const θ = streakTilt(vx, vy)
  return [-Math.sin(θ), Math.cos(θ)]
}

describe('rain streaks', () => {
  it('trail straight back along the drop’s motion, whatever the wind', () => {
    for (const vx of [-1.8, -0.8, 0, 0.2, 1.2]) {
      const vy = -9
      const [x, y] = top(vx, vy)
      const back = [-vx / Math.hypot(vx, vy), -vy / Math.hypot(vx, vy)]
      expect(x).toBeCloseTo(back[0], 9)
      expect(y).toBeCloseTo(back[1], 9)
    }
  })

  it('lean further the way the wind blows as it strengthens', () => {
    const drift = -0.8
    const tilts = [-1, -0.5, 0, 0.5, 1].map((wind) => streakTilt(drift + wind, -9))
    for (let i = 1; i < tilts.length; i++) expect(tilts[i]).toBeGreaterThan(tilts[i - 1])
  })

  it('keep the still-air angle the scene has always drawn', () => {
    expect(streakTilt(-0.8, -9)).toBeCloseTo(-0.09, 2)
  })
})
