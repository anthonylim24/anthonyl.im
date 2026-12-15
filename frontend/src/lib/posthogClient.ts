import posthog, { type CaptureResult } from 'posthog-js'
import type { AnalyticsEventName, AnalyticsEvents, PostHogConfig } from './analytics'
import { scrubEvent, scrubText } from './privacyScrub'
import { committedPath, onRouteCommitted } from './routeCommit'
import { isPrivatePath } from './sentryRoutes'

// The lazy half of lib/analytics.ts: the PostHog SDK and what this site asks
// of it. What the project turns on (replay, heatmaps, web vitals) is set in
// PostHog; what may leave the browser is decided here
// (docs/observability.md#posthog).

/** Pinned, so an SDK upgrade never changes behaviour unasked. */
const CONFIG_DEFAULTS = '2026-08-30'

export type AppName = 'lim' | 'home' | 'lab' | 'littlebite' | 'breathwork' | 'trips' | 'sign-in' | 'other'

/** First path segment → app. `/` is Lim; anything unlisted is a 404. */
const APP_BY_SEGMENT: Record<string, AppName> = {
  '': 'lim',
  home: 'home',
  lab: 'lab',
  littlebite: 'littlebite',
  breathwork: 'breathwork',
  trips: 'trips',
  // The retired Korea app redirects into Trips.
  korea: 'trips',
  'sign-in': 'sign-in',
  'sign-up': 'sign-in',
}

/** A segment as the router reads it: decoded once, or as written when it is not valid encoding. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function appAt(pathname: string): AppName {
  const segment = pathname.replace(/^\/preview\/pr\/\d+(?=\/|$)/i, '').split('/')[1] ?? ''
  const app = APP_BY_SEGMENT[decoded(segment).toLowerCase()]
  // `Object.hasOwn`, in effect: `/constructor` is no app.
  return typeof app === 'string' ? app : 'other'
}

// rrweb's record types (`EventType`, `IncrementalSource`) that carry an address or typed text uncompressed.
const META = 4
const INCREMENTAL = 3
const CUSTOM = 5
const INPUT = 5

type ReplayRecord = { type?: unknown; data?: Record<string, unknown> }

/**
 * A replay record as it leaves: a page load's address, an input's text and a
 * custom event's payload lose their tokens and queries. The DOM itself is
 * gzipped by then; `maskInput` and `syncRecording` keep keys out of it.
 */
function scrubRecord(record: unknown): void {
  if (typeof record !== 'object' || record === null) return
  const { type, data } = record as ReplayRecord
  if (typeof data !== 'object' || data === null) return
  if (type === META && typeof data.href === 'string') data.href = scrubText(data.href)
  else if (type === INCREMENTAL && data.source === INPUT && typeof data.text === 'string') data.text = scrubText(data.text)
  else if (type === CUSTOM) scrubEvent(data)
}

/**
 * `before_send`: tags each event with its app and scrubs invite tokens and
 * query strings (keys to a trip, or to an account) from every string in it.
 * Everything else is sent as captured, on every app. A replay snapshot keeps
 * its records, minus the keys in their addresses and typed text.
 */
export function prepareEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event
  if (event.event === '$snapshot') {
    const data: unknown = event.properties.$snapshot_data
    for (const record of Array.isArray(data) ? data : [data]) scrubRecord(record)
    return event
  }
  const path = typeof event.properties.$pathname === 'string' ? event.properties.$pathname : location.pathname
  scrubEvent(event)
  event.properties.app = appAt(path)
  return event
}

/** Inputs whose value replay passes through `maskInput`: every one that can hold free text. */
const SCRUBBED_INPUTS = { text: true, search: true, url: true, email: true, tel: true, textarea: true, hidden: true, password: true }

/**
 * What replay records of an input: passwords as stars, anything else as
 * typed or shown, minus invite tokens and queries (the Share dialog shows the
 * whole invite link).
 */
export function maskInput(text: string, element?: HTMLElement): string {
  const password = element?.hasAttribute('data-rr-is-password') || (element as HTMLInputElement | undefined)?.type === 'password'
  return password || element?.closest?.('.ph-no-capture') ? '*'.repeat(text.length) : scrubText(text)
}

/** Exclude signed-in mail and consent requests entirely, including any
 *  headers and body the recording SDK may gain access to in the future. */
export function replayRequest<T extends { name: string }>(request: T): T | null {
  if (/^https:\/\/(?:gmail\.googleapis\.com|accounts\.google\.com|oauth2\.googleapis\.com)\//i.test(request.name)) return null
  if (/\/api\/trips\/[^/]+\/(?:bookings\/parse|journal\/[^/?#]+|photo-landmark)(?:[?#]|$)/.test(request.name)) return null
  return { ...request, name: scrubText(request.name) }
}

/** Whether the route on screen and the address bar are both ordinary pages: no invite link, no sign-in step. */
const mayRecord = () => ![committedPath(), location.pathname].some((path) => isPrivatePath(path))

let paused = false

/**
 * Replay stops the moment the address bar moves to a page whose address is a
 * key, before that page is on screen, and resumes once an ordinary route has
 * replaced it (`routeCommit.ts`), as Sentry's does (`sentryReplayGate.ts`).
 * Resuming defers to the project's own replay settings.
 */
export function syncRecording(): void {
  const record = mayRecord()
  if (!record && !paused) {
    paused = true
    posthog.stopSessionRecording()
  } else if (record && paused) {
    paused = false
    posthog.startSessionRecording()
  }
}

/** Hear every move of the address bar: the router's `pushState` and `replaceState`, and Back and Forward. */
function watchAddressBar(onMove: () => void): void {
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method]
    history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
      original.apply(this, args)
      onMove()
    }
  }
  addEventListener('popstate', onMove)
}

export function initPostHog({ key, apiHost }: PostHogConfig): void {
  paused = !mayRecord()
  posthog.init(key, {
    api_host: apiHost,
    ui_host: 'https://us.posthog.com',
    defaults: CONFIG_DEFAULTS,
    person_profiles: 'identified_only',
    // Sentry reports errors (docs/observability.md#sentry); one reporter, one set of rules.
    capture_exceptions: false,
    // Not on an invite or sign-in page (`syncRecording`).
    disable_session_recording: paused,
    session_recording: {
      // Replay records the page as seen, typed text included, minus invite
      // tokens and queries. Password fields stay masked.
      maskAllInputs: false,
      maskInputOptions: SCRUBBED_INPUTS,
      maskInputFn: maskInput,
      // Request addresses in a replay's network tab lose their tokens and queries too.
      maskCapturedNetworkRequestFn: replayRequest,
    },
    // Links the browser's session to what the server reports for it (Lim's replies).
    tracing_headers: [location.hostname],
    before_send: prepareEvent,
  })
  posthog.register({ environment: location.hostname === 'anthonyl.im' ? 'production' : 'preview' })
  watchAddressBar(syncRecording)
  onRouteCommitted(syncRecording)
}

export function capture<N extends AnalyticsEventName>(name: N, props: AnalyticsEvents[N]): void {
  posthog.capture(name, props)
}

export function identify(userId: string | null): void {
  if (userId) posthog.identify(userId)
  else if (posthog.get_property('$user_state') === 'identified') posthog.reset()
}
