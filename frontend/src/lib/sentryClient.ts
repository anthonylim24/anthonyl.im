import {
  addEventProcessor,
  browserSessionIntegration,
  browserTracingIntegration,
  captureException,
  getClient,
  init,
} from "@sentry/react"
import type { Event } from "@sentry/react"
import { appOf, routeName } from "./sentryRoutes"
import { browserContext } from "./sentryBrowser"
import { importWithRetry } from "./lazyRetry"
import { scrubEvent } from "./privacyScrub"

// The Sentry SDK and its one init call. Loaded only by `lib/sentry.ts`, after
// the page has loaded, so it never sits in the entry (docs/bundles.md).
// What is on and why: docs/observability.md#sentry.

/**
 * The default integrations that only describe an error. Left out: breadcrumbs
 * (clicks, console lines and request URLs) and the wrappers around timers and
 * event listeners.
 */
const INTEGRATIONS = new Set(["EventFilters", "FunctionToString", "GlobalHandlers", "LinkedErrors", "Dedupe", "HttpContext"])

/**
 * Half of all page loads are traced. A page load is about 50 spans and the
 * plan holds 5 million a month, so this is under it up to 200,000 page views.
 */
export const TRACES_SAMPLE_RATE = 0.5
/**
 * Session Replay of a session that had an error. Off: at 0 its chunk is never
 * fetched. A recording's text and inputs are masked, but the SDK offers no
 * hook over the page's address or an element's attributes inside it, so an
 * invite link's token would leave with it (docs/observability.md#sentry).
 * Read that before raising this; the plan holds 50 replays a month.
 */
export const REPLAY_ON_ERROR_SAMPLE_RATE: number = 0

/** The commit this build is of, which the build wrote into index.html (vite.config.ts). */
export const appCommit = (): string | undefined =>
  document.querySelector<HTMLMetaElement>('meta[name="app-commit"]')?.content.trim() || undefined

/**
 * What every error and replay goes through before `beforeSend`: it is filed
 * under its route, never its address, it says which app and which browser
 * it came from,
 * and a replay's list of addresses is scrubbed (a replay never reaches
 * `beforeSend`).
 */
export function describeEvent(event: Event, pathname: string = window.location.pathname): Event {
  if (event.transaction?.startsWith("/")) event.transaction = routeName(event.transaction)
  const route = event.transaction?.startsWith("/") ? event.transaction : routeName(pathname)
  event.tags = { app: appOf(route), route, ...event.tags }
  event.contexts = { ...event.contexts, ...browserContext() }
  return (event.type as string | undefined) === "replay_event" ? scrubEvent(event) : event
}

/** A page load or a navigation, named by its route and marked with its app. */
export function named<O extends { name: string; attributes?: Record<string, unknown> }>(options: O, pathname: string): O {
  const route = routeName(pathname)
  return { ...options, name: route, attributes: { ...options.attributes, "sentry.segment.name.source": "route", app: appOf(route) } }
}

/** Whether this visitor asked their browser to save data. */
const savesData = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true

/** Fetch Session Replay when the browser has nothing better to do, and start its buffer. */
export function addReplayWhenIdle(rate: number = REPLAY_ON_ERROR_SAMPLE_RATE): void {
  if (rate <= 0 || savesData()) return
  const start = () =>
    void importWithRetry(() => import("./sentryReplay"))
      .then(({ replay }) => getClient()?.addIntegration(replay()))
      // Without it errors are still reported; they just have no replay.
      .catch(() => {})
  if (typeof requestIdleCallback === "function") requestIdleCallback(start, { timeout: 10_000 })
  else setTimeout(start, 3_000)
}

export function initSentry(dsn: string): void {
  init({
    dsn,
    // One build serves production and every PR preview; the host tells them apart.
    environment: window.location.hostname === "anthonyl.im" ? "production" : "preview",
    // The commit the build was made from, the same one its source maps were uploaded under.
    release: appCommit(),
    integrations: (defaults) => [
      ...defaults.filter((integration) => INTEGRATIONS.has(integration.name)),
      // One session a page load, for the crash-free rate of a release.
      browserSessionIntegration({ lifecycle: "page" }),
      browserTracingIntegration({
        // `fetch` and XHR stay unwrapped: Lim streams over fetch, and the
        // browser's own resource timings already list every request.
        traceFetch: false,
        traceXHR: false,
        // A page load's address is the window's; a navigation's is named below.
        beforeStartSpan: (options) => (options.op === "pageload" ? named(options, window.location.pathname) : options),
      }),
    ],
    tracesSampleRate: TRACES_SAMPLE_RATE,
    // No trace headers on any request: the server's traces are OpenTelemetry's
    // (server/src/tracing.ts), and a third party's CORS is not ours to test.
    tracePropagationTargets: [],
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: REPLAY_ON_ERROR_SAMPLE_RATE,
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
    beforeSendSpan: (span) => {
      // The SDK puts the whole User-Agent on a Web Vital's span.
      delete (span as { attributes?: Record<string, unknown> }).attributes?.["user_agent.original"]
      return scrubEvent(span)
    },
  })
  addEventProcessor((event) => describeEvent(event))
  // The SDK tells this hook where a navigation is going before the address
  // bar has changed, and starts the span from the options it was handed.
  getClient()?.on("beforeStartNavigationSpan", (options, navigation) => {
    const { pathname } = new URL(navigation?.url ?? window.location.href, window.location.href)
    Object.assign(options, named(options, pathname))
  })
  addReplayWhenIdle()
}

export function captureError(error: unknown, tags?: Record<string, string>): void {
  captureException(error, tags ? { tags } : undefined)
}
