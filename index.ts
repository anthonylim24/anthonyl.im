import app from './server/app.ts'
import { BUN_IDLE_TIMEOUT_SEC } from './server/src/httpIdleTimeout.ts'
import { HTTP_DRAIN_MS, onShutdown } from './server/src/shutdown.ts'
import { flushSentry, reportError } from './server/src/sentry.ts'
import { flushTracing } from './server/src/tracing.ts'
import { startWatchdog, watchdogEnabled } from './server/src/watchdog.ts'

const server = Bun.serve({
  port: process.env.PORT || 3000,
  idleTimeout: BUN_IDLE_TIMEOUT_SEC,
  fetch: app.fetch,
})

console.log(`Listening on http://localhost:${server.port} ...`)

// Railway restarts a process that exits, not one that hangs; the watchdog
// ends a server that stops answering its own /health (server/src/watchdog.ts).
if (watchdogEnabled(process.env) && server.port) startWatchdog({ port: server.port })

// On SIGTERM, stop listening at once (Railway already routes new requests to
// the next deployment) and let the requests already here finish, for a bounded
// time. Their spans and error reports are sent once they have (no-ops with
// tracing and Sentry off).
onShutdown('http', async () => {
  await Promise.race([server.stop(), Bun.sleep(HTTP_DRAIN_MS)])
  await Promise.race([Promise.all([flushTracing(), flushSentry()]), Bun.sleep(2_000)])
})

// A rejected promise nobody awaited must not take the server down; log it
// and keep serving. Railway still restarts the process on a real crash.
process.on('unhandledRejection', (reason) => {
  console.error('[process] unhandled rejection:', reason)
  reportError(reason, { source: 'unhandled_rejection' })
})
