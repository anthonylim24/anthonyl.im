// The worker half of watchdog.ts: runs off the main thread, so it still
// runs when the main thread does not.
import {
  createWatchdog,
  WATCHDOG_INTERVAL_MS,
  WATCHDOG_THRESHOLD,
  WATCHDOG_TIMEOUT_MS,
  type WatchdogSettings,
} from "./watchdog.ts"

declare const self: Worker

self.onmessage = (event: MessageEvent<WatchdogSettings>) => {
  const { port, intervalMs = WATCHDOG_INTERVAL_MS, timeoutMs = WATCHDOG_TIMEOUT_MS, threshold = WATCHDOG_THRESHOLD } = event.data
  const url = `http://127.0.0.1:${port}/health`
  const watchdog = createWatchdog({
    threshold,
    check: async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
      return res.ok && (await res.text()).includes('"status":"ok"')
    },
    // The whole process, not this thread: `process.exit` in a worker would
    // end only the worker.
    kill: () => process.kill(process.pid, "SIGKILL"),
  })
  setInterval(() => void watchdog.tick(), intervalMs)
  // Printed from the worker, so the line in the log means the worker runs.
  console.log(`[watchdog] checking ${url} every ${Math.round(intervalMs / 1000)}s`)
}
