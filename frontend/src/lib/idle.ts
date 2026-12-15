/**
 * Runs `fn` once the browser is idle (falling back to a short timeout where
 * `requestIdleCallback` is unavailable, e.g. Safari or jsdom). Used to keep
 * post-`load` analytics and observability SDKs off the hydration/LCP main thread.
 */
export function scheduleIdle(target: Window, fn: () => void, timeout = 2500): void {
  const ric = (target as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback
  if (typeof ric === 'function') {
    ric(fn, { timeout })
    return
  }
  setTimeout(fn, 150)
}
