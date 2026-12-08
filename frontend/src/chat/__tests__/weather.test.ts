import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { Weather, streakTilt } from '../scene/env'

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

describe('weather in a still frame (reduced motion draws only on demand)', () => {
  const box = { w: 3, h: 4 }
  const camera = new THREE.PerspectiveCamera()
  const alpha = (w: Weather) => (w as unknown as { alpha: { value: number } }).alpha.value

  it('shows new weather in the very frame that asks for it', () => {
    const weather = new Weather()
    weather.set('snow', '#FFFFFF')
    weather.step(0, 0, box, camera, 0)
    expect(weather.mesh.visible).toBe(true)
    expect(alpha(weather)).toBeGreaterThan(0.5)
  })

  it('swaps one weather for another in a single still frame', () => {
    const weather = new Weather()
    weather.set('snow', '#FFFFFF')
    weather.step(0, 0, box, camera, 0)
    weather.set('rain', '#9CC7EE')
    weather.step(0, 0, box, camera, 0)
    expect(weather.mesh.count).toBe(90)
    expect(alpha(weather)).toBeGreaterThan(0.3)
    weather.set('none', '#FFFFFF')
    weather.step(0, 0, box, camera, 0)
    expect(weather.mesh.visible).toBe(false)
  })
})

