import { scheduleIdle } from "@/lib/idle"
import { importWithRetry } from "@/lib/lazyRetry"

// Sentry error reporting for the browser (docs/observability.md#sentry).
// This file is all the entry carries: the SDK is a lazy chunk that starts
// once the page has loaded, and never without VITE_SENTRY_DSN, in a dev
// server or under Vitest. It runs beside `lib/telemetry.ts`, which keeps
// reporting to our own server on networks that block third parties.

type Client = typeof import("./sentryClient")

interface SentryEnv {
  VITE_SENTRY_DSN?: string
  PROD: boolean
}

interface Held {
  error: unknown
  tags?: Record<string, string>
}

/** Errors that are kept for an SDK that has not loaded yet. */
const MAX_HELD = 5

export const sentryDsn = (env: SentryEnv = import.meta.env): string | null =>
  env.PROD ? env.VITE_SENTRY_DSN?.trim() || null : null

let client: Promise<Client> | null = null
/** Whether the page has loaded: before that, nothing fetches the SDK. */
let pageLoaded = false
const held: Held[] = []
/** Removes the listeners that hold uncaught errors until the SDK has its own. */
let stopHolding: (() => void) | null = null

const hold = (error: unknown, tags?: Record<string, string>) => {
  if (error && held.length < MAX_HELD) held.push({ error, tags })
}

function load(dsn: string): Promise<Client> {
  client ??= importWithRetry(() => import("./sentryClient"))
    .then((module) => {
      module.initSentry(dsn)
      return module
    })
    .catch((error: unknown) => {
      // A chunk that did not load this time may load the next: do not keep the failure.
      client = null
      throw error
    })
  return client
}

/** Load the SDK if it is not in yet and give it what is held. */
function send(dsn: string): void {
  void load(dsn)
    .then((module) => {
      // From here the SDK's own handlers see uncaught errors.
      stopHolding?.()
      stopHolding = null
      for (const { error, tags } of held.splice(0)) module.captureError(error, tags)
    })
    // A blocked or missing chunk: the page works without it, and what is
    // held waits for the next report to try again.
    .catch(() => {})
}

/**
 * Start Sentry after the page's `load`. Errors from our own code that happen
 * before then are held and reported once the SDK is in.
 */
export function installSentry(target: Window = window, dsn = sentryDsn()): void {
  if (!dsn) return
  const onError = (event: ErrorEvent) => {
    if (event.filename && !event.filename.startsWith(target.location.origin)) return
    hold(event.error)
  }
  const onRejection = (event: PromiseRejectionEvent) => hold(event.reason)
  target.addEventListener("error", onError)
  target.addEventListener("unhandledrejection", onRejection)
  stopHolding = () => {
    target.removeEventListener("error", onError)
    target.removeEventListener("unhandledrejection", onRejection)
  }

  const start = () => {
    pageLoaded = true
    scheduleIdle(target, () => send(dsn))
  }
  if (target.document.readyState === "complete") start()
  else target.addEventListener("load", start, { once: true })
}

/**
 * Report an error a boundary caught. Before the page has loaded it is held
 * with the rest, so the SDK still never competes with the first paint. Does
 * nothing with Sentry off.
 */
export function captureClientError(error: unknown, tags?: Record<string, string>, dsn = sentryDsn()): void {
  if (!dsn) return
  hold(error, tags)
  if (pageLoaded) send(dsn)
}
