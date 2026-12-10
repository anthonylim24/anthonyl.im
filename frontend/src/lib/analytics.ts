import { importWithRetry } from './lazyRetry'

// Product analytics (PostHog, docs/observability.md#posthog) and Inflect.
// This file is all the entry carries: the PostHog SDK is the lazy
// `posthogClient` chunk, fetched after the page's `load`, only in a
// production build with VITE_POSTHOG_KEY set and no browser opt-out signal.
// Before then, and when it never loads, `track` and `identify` are held or
// dropped: no caller waits on analytics or learns whether it is on.

type Client = typeof import('./posthogClient')

interface PostHogEnv {
  VITE_POSTHOG_KEY?: string
  PROD?: boolean
}

interface AnalyticsPrivacyRuntime {
  doNotTrack?: string | null
  globalPrivacyControl?: boolean
}

/**
 * Events go to our own server, which passes them on to PostHog's US cloud
 * (server/src/posthogProxy.ts): an address blockers do not list, so the
 * numbers count everyone, not only visitors without one.
 */
export const POSTHOG_PROXY_PATH = '/_lens'

/**
 * The class that keeps an element's text out of PostHog: replay draws a blank
 * box in its place and a click on it is not recorded. On anything that shows
 * what someone wrote or who they are.
 */
export const NO_CAPTURE = 'ph-no-capture'

export interface PostHogConfig {
  key: string
  apiHost: string
}

/**
 * Every event this site sends by hand, and what it carries. Nothing here
 * holds a message, a trip's contents or a name: counts, ids of our own
 * catalogue, and flags.
 */
export interface AnalyticsEvents {
  /** A question went to Lim (typed, a suggestion, or a retry). */
  lim_question_asked: Record<string, never>
  /** Lim finished an answer. `local`: answered on the page (a trick, a toy) without the model. */
  lim_reply_finished: { first_reply: boolean; local: boolean }
  lim_reply_failed: Record<string, never>
  breathwork_session_started: { technique: string; rounds: number }
  breathwork_session_completed: { technique: string; rounds: number; planned_rounds: number; journey_step: boolean }
  trip_created: { destinations: number; ai_draft: boolean }
  trip_joined: Record<string, never>
}

export type AnalyticsEventName = keyof AnalyticsEvents

type Held =
  | { kind: 'track'; name: AnalyticsEventName; props: AnalyticsEvents[AnalyticsEventName] }
  | { kind: 'identify'; userId: string | null }

/** Calls kept for an SDK that has not loaded yet. */
const MAX_HELD = 20

function getDefaultPrivacyRuntime(): AnalyticsPrivacyRuntime | undefined {
  if (typeof navigator === 'undefined') {
    return undefined
  }

  return navigator as AnalyticsPrivacyRuntime
}

export function hasAnalyticsPrivacyOptOut(
  runtime: AnalyticsPrivacyRuntime | undefined = getDefaultPrivacyRuntime()
): boolean {
  if (!runtime) {
    return false
  }

  return runtime.globalPrivacyControl === true || runtime.doNotTrack === '1'
}

export function getPostHogConfig(
  env: PostHogEnv = import.meta.env,
  privacyRuntime?: AnalyticsPrivacyRuntime,
  origin: string = typeof location === 'undefined' ? '' : location.origin
): PostHogConfig | null {
  const key = env.VITE_POSTHOG_KEY?.trim()

  if (!env.PROD || !key || hasAnalyticsPrivacyOptOut(privacyRuntime)) {
    return null
  }

  return { key, apiHost: `${origin}${POSTHOG_PROXY_PATH}` }
}

let config: PostHogConfig | null = null
let client: Client | null = null
let held: Held[] = []

function deliver(module: Client, call: Held): void {
  if (call.kind === 'track') module.capture(call.name, call.props)
  else module.identify(call.userId)
}

function hold(call: Held): void {
  if (!config) return
  if (client) return deliver(client, call)
  // The newest identity is the only one that matters.
  if (call.kind === 'identify') held = held.filter((h) => h.kind !== 'identify')
  if (held.length < MAX_HELD) held.push(call)
}

/** Start PostHog after the page's `load`. Does nothing without a key, in development, or under an opt-out. */
export function installAnalytics(target: Window = window, found: PostHogConfig | null = getPostHogConfig()): void {
  config = found
  if (!found) return
  const start = () => {
    void importWithRetry(() => import('./posthogClient'))
      .then((module) => {
        module.initPostHog(found)
        client = module
        for (const call of held.splice(0)) deliver(module, call)
      })
      // A blocked chunk: the page works without analytics.
      .catch(() => {
        config = null
        held = []
      })
  }
  if (target.document.readyState === 'complete') start()
  else target.addEventListener('load', start, { once: true })
}

/** Record a product event. */
export function track<N extends AnalyticsEventName>(name: N, props: AnalyticsEvents[N]): void {
  hold({ kind: 'track', name, props })
}

/** Tie this browser's events to a signed-in Clerk user, or forget the user after sign-out. */
export function identify(userId: string | null): void {
  hold({ kind: 'identify', userId })
}

/** The page moved to `pathname` (AppRoutes): replay stops on pages that show someone's own data. */
export function analyticsRouteChanged(pathname: string): void {
  client?.routeChanged(pathname)
}

// Inflect (marketing analytics). Loaded by the SPA after the page has loaded,
// never on sign-in or Trips: their URLs carry invite tokens and shared links.
const INFLECT_SRC = 'https://www.useinflect.ai/inflect-tracking.js'
const INFLECT_TRACKING_KEY = 'inf_g1QPFf_RBSCCmqq81XE4FLcr7GQdGCMu'
const INFLECT_INSTALL_VERSION = '2026-08-12.1'
const UNTRACKED_PATHS = /^\/(trips|korea|sign-in|sign-up)(\/|$)/

export function shouldLoadInflect(
  pathname: string,
  privacyRuntime: AnalyticsPrivacyRuntime | undefined = getDefaultPrivacyRuntime()
): boolean {
  if (hasAnalyticsPrivacyOptOut(privacyRuntime)) return false
  const appPath = pathname.replace(/^\/preview\/pr\/\d+(?=\/|$)/, '') || '/'
  return !UNTRACKED_PATHS.test(appPath)
}

/** Adds the Inflect script once. Returns whether it was added. */
export function loadInflectTracking(
  doc: Document = document,
  pathname: string = location.pathname,
  privacyRuntime: AnalyticsPrivacyRuntime | undefined = getDefaultPrivacyRuntime()
): boolean {
  if (!shouldLoadInflect(pathname, privacyRuntime)) return false
  if (doc.querySelector(`script[src="${INFLECT_SRC}"]`)) return false
  const script = doc.createElement('script')
  script.src = INFLECT_SRC
  script.async = true
  script.dataset.trackingKey = INFLECT_TRACKING_KEY
  script.dataset.inflectInstallVersion = INFLECT_INSTALL_VERSION
  doc.head.appendChild(script)
  return true
}
