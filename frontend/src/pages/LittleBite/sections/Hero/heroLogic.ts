/*
 * The hero's pure parts: how a sticker leans in the hand, and when the eye is ready for the
 * press-on. No DOM in the first; the second takes its DOM through arguments so it can be tested.
 */

/** Degrees of lean per px/s of sideways travel, and the most a sticker leans (direction 2.7). */
export const LEAN_PER_VELOCITY = 0.02
export const LEAN_MAX = 10

/** A sticker in the hand rotates toward its travel: `clamp(velocityX × 0.02, -10°, 10°)`. */
export function leanFor(velocityX: number): number {
  if (!Number.isFinite(velocityX)) return 0
  const lean = Math.min(LEAN_MAX, Math.max(-LEAN_MAX, velocityX * LEAN_PER_VELOCITY))
  // Never a negative zero in a transform string.
  return lean === 0 ? 0 : lean
}

/** The press-on waits this long after the page is first seen, so the eye has found the wordmark. */
export const SEEN_MS = 350
/** If the boot screen never goes (it always does), the stickers arrive anyway. */
export const BOOT_PATIENCE_MS = 4000

export interface SeenEnv {
  /** Whether the boot screen still covers the page. */
  covered(): boolean
  /** Call `done` when the cover may have gone. Returns a stop function. */
  watch(done: () => void): () => void
  setTimeout(run: () => void, ms: number): unknown
}

/**
 * Resolves `SEEN_MS` after the page is in sight: after the boot screen has left the document, or
 * straight from the call when nothing covers the page.
 */
export function pageSeen(env: SeenEnv, seenMs = SEEN_MS, patienceMs = BOOT_PATIENCE_MS): Promise<void> {
  return new Promise((resolve) => {
    let started = false
    let stop: () => void = () => {}
    const start = () => {
      if (started) return
      started = true
      stop()
      env.setTimeout(resolve, seenMs)
    }
    if (!env.covered()) {
      start()
      return
    }
    stop = env.watch(() => {
      if (!env.covered()) start()
    })
    env.setTimeout(start, patienceMs)
  })
}

/** The page's own cover: the boot screen `index.html` paints as `#boot` and removes when the route is up. */
export function bootCover(doc: Document = document): SeenEnv {
  return {
    covered: () => doc.getElementById('boot') !== null,
    watch: (done) => {
      if (typeof MutationObserver !== 'function') return () => {}
      const observer = new MutationObserver(done)
      observer.observe(doc.body, { childList: true })
      return () => observer.disconnect()
    },
    setTimeout: (run, ms) => setTimeout(run, ms),
  }
}
