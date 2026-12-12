/** Air caught in the jelly, in rest units about its centre: each rises on its own clock and is gone at the top. */
export const BUBBLES = [
  { x: -0.42, z: 0.12, r: 0.085, speed: 0.045, phase: 0.1 },
  { x: 0.5, z: -0.04, r: 0.06, speed: 0.06, phase: 0.55 },
  { x: -0.16, z: -0.36, r: 0.05, speed: 0.072, phase: 0.8 },
  { x: 0.26, z: 0.3, r: 0.04, speed: 0.083, phase: 0.3 },
  { x: 0.08, z: -0.12, r: 0.07, speed: 0.05, phase: 0.95 },
  { x: -0.56, z: -0.18, r: 0.045, speed: 0.066, phase: 0.45 },
  { x: 0.36, z: 0.42, r: 0.03, speed: 0.09, phase: 0.7 },
]

type Sphere = { value: { set(x: number, y: number, z: number, inverseRadius: number): void } }

function fade(k: number) {
  const x = Math.min(1, Math.max(0, k))
  return x * x * (3 - 2 * x)
}

/**
 * A pocket of air is lighter than the gel. Under acceleration it moves
 * towards the low-pressure side, then the gel pulls it back. Integrate
 * x'' + 14 x' + 170 x = 0 analytically between kicks, even at idle cadence.
 */
export class GelAir {
  private previous = new Float64Array(3)
  private offset = new Float64Array(3)
  private speed = new Float64Array(3)
  private started = false

  step(spheres: Sphere[], time: number, dt: number, velocity: readonly number[], rotation: readonly number[]) {
    const decay = Math.exp(-7 * dt)
    const c = decay * Math.cos(11 * dt)
    const s = decay * Math.sin(11 * dt) / 11
    for (let i = 0; i < 3; i++) {
      const x = this.offset[i]
      const v = this.speed[i] + (velocity[i] - this.previous[i]) * 0.19
      this.offset[i] = this.started && dt > 0 ? x * c + (v + 7 * x) * s : 0
      this.speed[i] = this.started && dt > 0 ? v * c - (170 * x + 7 * v) * s : 0
      this.previous[i] = velocity[i]
    }
    this.started = dt > 0
    // The impulse lives in world space. Project onto the body's axes so
    // the air keeps its direction through a tumble. Soften violent throws.
    const [x, y, z] = this.offset
    const scale = 1 / Math.sqrt(1 + 64 * (x * x + y * y + z * z))
    const dx = (rotation[0] * x + rotation[1] * y + rotation[2] * z) * scale
    const dy = (rotation[3] * x + rotation[4] * y + rotation[5] * z) * scale
    const dz = (rotation[6] * x + rotation[7] * y + rotation[8] * z) * scale
    for (let i = 0; i < BUBBLES.length; i++) {
      const b = BUBBLES[i]
      const k = (time * b.speed + b.phase) % 1
      const radius = fade(k / 0.12) * fade((1 - k) / 0.18) * b.r
      const response = radius * 12
      spheres[i].value.set(
        b.x + Math.sin(time * 0.9 + i * 1.7) * 0.035 + dx * response,
        -0.62 + 1.12 * k + dy * response,
        b.z + dz * response,
        1 / Math.max(0.0001, radius),
      )
    }
  }
}
