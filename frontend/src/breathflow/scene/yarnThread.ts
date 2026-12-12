// A loose end in the plane of the illustration, measured in cat units.
// Its first knot hides inside the ball. Only the thread follows the ball,
// so a constraint can never pull the toy away from a finger.
export const KNOTS = 19
const LENGTH = 0.05
const STEP = 1 / 120
// Winding memory. A loose strand keeps two shallow arches when it
// rests on the paper. Once pulled taut it hangs under gravity.
const curl = Float32Array.from({ length: KNOTS }, (_, i) => 0.05 * (1 - Math.cos(i * 0.78)))

export class YarnThread {
  readonly x = new Float32Array(KNOTS)
  readonly y = new Float32Array(KNOTS)
  private oldX = new Float32Array(KNOTS)
  private oldY = new Float32Array(KNOTS)
  private carry = 0
  private ready = false

  reset(x: number, y: number) {
    this.carry = 0
    this.ready = true
    for (let i = 0; i < KNOTS; i++) {
      this.x[i] = this.oldX[i] = x + i * LENGTH * 0.87
      this.y[i] = this.oldY[i] = Math.max(0, y - i * 0.04) + curl[i]
    }
  }

  advance(x: number, y: number, dt: number) {
    const dx = x - this.x[0]
    const dy = y - this.y[0]
    if (!this.ready || dt <= 0 || dt > 0.1 || dx * dx + dy * dy > 2.25) {
      this.reset(x, y)
      return
    }
    this.carry += dt
    const steps = Math.floor(this.carry / STEP)
    this.carry -= steps * STEP
    for (let i = steps; i > 0; i--) {
      this.x[0] += (x - this.x[0]) / i
      this.y[0] += (y - this.y[0]) / i
      this.integrate()
    }
  }

  private integrate() {
    const { x, y, oldX, oldY } = this
    for (let i = 1; i < KNOTS; i++) {
      const vx = (x[i] - oldX[i]) * (y[i] < 0.006 ? 0.78 : 0.98)
      const vy = (y[i] - oldY[i]) * 0.98
      oldX[i] = x[i]
      oldY[i] = y[i]
      x[i] += vx
      const onPaper = y[i] < 0.13 && y[0] < 0.27
      y[i] += onPaper ? vy * 0.82 + (curl[i] - y[i]) * 0.065 : vy - 10 * STEP * STEP
    }
    // Project segment lengths and keep every free knot above the paper.
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 1; i < KNOTS; i++) {
        const dx = x[i] - x[i - 1]
        const dy = y[i] - y[i - 1]
        const correction = (1 - LENGTH / Math.max(0.0001, Math.sqrt(dx * dx + dy * dy))) * (i === 1 ? 1 : 0.5)
        if (i > 1) {
          x[i - 1] += dx * correction
          y[i - 1] = Math.max(0, y[i - 1] + dy * correction)
        }
        x[i] -= dx * correction
        y[i] = Math.max(0, y[i] - dy * correction)
      }
    }
    // A fast pointer can outrun the iterations. Cap residual stretch
    // in order from the pinned end so the ribbon never tears away.
    for (let i = 1; i < KNOTS; i++) {
      const dx = x[i] - x[i - 1]
      const dy = y[i] - y[i - 1]
      const max = LENGTH * 1.12
      const d2 = dx * dx + dy * dy
      if (d2 <= max * max) continue
      const k = max / Math.sqrt(d2)
      x[i] = x[i - 1] + dx * k
      y[i] = Math.max(0, y[i - 1] + dy * k)
    }
  }
}
