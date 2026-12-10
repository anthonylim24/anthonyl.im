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

/** Errors thrown before the SDK loaded that are kept for it. */
const MAX_EARLY = 5

export const sentryDsn = (env: SentryEnv = import.meta.env): string | null =>
  env.PROD ? env.VITE_SENTRY_DSN?.trim() || null : null

let client: Promise<Client> | null = null

function load(dsn: string): Promise<Client> {
  client ??= importWithRetry(() => import("./sentryClient")).then((module) => {
    module.initSentry(dsn)
    return module
  })
  return client
}

/**
 * Start Sentry after the page's `load`. Errors from our own code that happen
 * before then are held and reported once the SDK is in.
 */
export function installSentry(target: Window = window, dsn = sentryDsn()): void {
  if (!dsn) return
  const early: unknown[] = []
  const keep = (error: unknown) => {
    if (error && early.length < MAX_EARLY) early.push(error)
  }
  const onError = (event: ErrorEvent) => {
    if (event.filename && !event.filename.startsWith(target.location.origin)) return
    keep(event.error)
  }
  const onRejection = (event: PromiseRejectionEvent) => keep(event.reason)
  target.addEventListener("error", onError)
  target.addEventListener("unhandledrejection", onRejection)

  const start = () => {
    void load(dsn)
      .then((module) => {
        // From here the SDK's own handlers see them.
        target.removeEventListener("error", onError)
        target.removeEventListener("unhandledrejection", onRejection)
        for (const error of early.splice(0)) module.captureError(error)
      })
      // A blocked or missing chunk: the page works without it.
      .catch(() => {})
  }
  if (target.document.readyState === "complete") start()
  else target.addEventListener("load", start, { once: true })
}

/** Report an error a boundary caught. Does nothing with Sentry off. */
export function captureClientError(error: unknown, tags?: Record<string, string>, dsn = sentryDsn()): void {
  if (!dsn) return
  void load(dsn)
    .then((module) => module.captureError(error, tags))
    .catch(() => {})
}
