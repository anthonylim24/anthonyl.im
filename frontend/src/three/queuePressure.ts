/** Sample queue completion, including backlog and callback delay. This is
 * a pressure signal, not a GPU timestamp. Keep one request outstanding
 * even when a driver stalls, and ignore results from before a reset. */
export class QueuePressure {
  private generation = 0
  private pending = false
  private frame = 0
  private samples: number[] = []

  constructor(private readonly queue: Pick<GPUQueue, 'onSubmittedWorkDone'> | undefined) {}

  reset() {
    this.samples.length = 0
    this.generation++
    this.frame = 0
  }

  sample() {
    // Five walks all phases of Lim’s four-frame lighting cycle.
    if (!this.queue || ++this.frame % 5 || this.pending) return
    this.pending = true
    const generation = this.generation
    const start = performance.now()
    void this.queue.onSubmittedWorkDone().then(() => {
      this.pending = false
      if (generation !== this.generation) return
      this.samples.push(performance.now() - start)
      if (this.samples.length > 12) this.samples.shift()
    }, () => {
      // The renderer owns device loss.
      this.pending = false
    })
  }

  median() {
    if (!this.samples.length) return 0
    const sorted = [...this.samples].sort((a, b) => a - b)
    return sorted[sorted.length >> 1]
  }
}

/** Lab's full-screen transmission runs on its own loop. Change resolution
 * only after sustained trouble, then require much longer spare capacity
 * to move back up. A 30 Hz display alone never counts as a busy GPU. */
export function heroDensity(dpr: number, ceiling: number, intervalMs: number, pressureMs: number, spareWindows: number) {
  if (intervalMs > 20 && pressureMs > 13) return Math.min(dpr, Math.max(1, dpr - 0.25))
  if (spareWindows >= 6 && pressureMs > 0 && pressureMs < 7 && intervalMs < 18) return Math.min(ceiling, dpr + 0.125)
  return dpr
}
