// Ends a server that is running but no longer answering, so the platform
// starts a fresh one. Railway restarts a process that exits (restart policy
// ALWAYS) and asks /health only while a deployment starts; nothing there
// notices a process that hangs afterwards. On the droplet this is the
// anthonyl-watchdog timer (deploy/watchdog/), which restarts the unit after
// three failed checks a minute apart. Same rule here, from inside:
//
// a worker thread asks this process's own /health over loopback. A worker
// keeps running while the main thread is stuck, which is the failure this is
// for. After THRESHOLD failures in a row it kills the process with SIGKILL:
// a SIGTERM handler would need the event loop that is not turning.
//
// On by default only on Railway (it sets RAILWAY_ENVIRONMENT_ID); WATCHDOG=1
// or WATCHDOG=0 forces it either way. Never on the droplet, where killing
// the process would race the timer and restart.sh's bridge.

export const WATCHDOG_INTERVAL_MS = 60_000
export const WATCHDOG_TIMEOUT_MS = 5_000
export const WATCHDOG_THRESHOLD = 3

export function watchdogEnabled(env: Record<string, string | undefined>): boolean {
  if (env.WATCHDOG === "1") return true
  if (env.WATCHDOG === "0") return false
  return Boolean(env.RAILWAY_ENVIRONMENT_ID)
}

/** The counting rule, apart from timers and the network so it can be tested.
 *  `check` resolves true when /health answered. Returns what one round did. */
export function createWatchdog(opts: {
  check: () => Promise<boolean>
  kill: () => void
  threshold?: number
  log?: (line: string) => void
}) {
  const threshold = opts.threshold ?? WATCHDOG_THRESHOLD
  const log = opts.log ?? ((line: string) => console.error(line))
  let fails = 0
  return {
    async tick(): Promise<"ok" | "failed" | "killed"> {
      if (await opts.check().catch(() => false)) {
        fails = 0
        return "ok"
      }
      fails += 1
      log(`[watchdog] /health did not answer (${fails}/${threshold})`)
      if (fails < threshold) return "failed"
      log("[watchdog] ending the process so the platform restarts it")
      opts.kill()
      return "killed"
    },
  }
}

export interface WatchdogSettings {
  port: number
  intervalMs?: number
  timeoutMs?: number
  threshold?: number
}

/** Starts the worker. It never keeps the process alive by itself. */
export function startWatchdog(settings: WatchdogSettings): Bun.Worker {
  // The DOM lib's Worker type wins over Bun's here; Bun's is the one with unref().
  const worker = new Worker(new URL("./watchdogWorker.ts", import.meta.url).href) as unknown as Bun.Worker
  worker.unref()
  // A watchdog that cannot start must not take the server down with it.
  worker.addEventListener("error", (event) => {
    console.error("[watchdog] worker failed; the server runs without it:", event.message)
  })
  worker.postMessage(settings)
  return worker
}
