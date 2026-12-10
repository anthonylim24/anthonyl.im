import { captureException, init } from "@sentry/react"
import { scrubEvent } from "./privacyScrub"

// The Sentry SDK and its one init call. Loaded only by `lib/sentry.ts`, after
// the page has loaded, so it never sits in the entry (docs/bundles.md).

/**
 * The default integrations that only describe an error. Left out: breadcrumbs
 * (clicks, console lines and request URLs), sessions, and the wrappers around
 * timers and event listeners.
 */
const INTEGRATIONS = new Set(["EventFilters", "FunctionToString", "GlobalHandlers", "LinkedErrors", "Dedupe", "HttpContext"])

export function initSentry(dsn: string): void {
  init({
    dsn,
    // One build serves production and every PR preview; the host tells them apart.
    environment: window.location.hostname === "anthonyl.im" ? "production" : "preview",
    integrations: (defaults) => defaults.filter((integration) => INTEGRATIONS.has(integration.name)),
    // Errors thrown by extensions and third-party scripts are not ours to fix.
    allowUrls: [window.location.origin],
    ignoreErrors: [/ResizeObserver loop/],
    // Unset, each of these collects.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: (event) => scrubEvent(event),
  })
}

export function captureError(error: unknown, tags?: Record<string, string>): void {
  captureException(error, tags ? { tags } : undefined)
}
