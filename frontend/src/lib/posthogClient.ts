import posthog, { type CaptureResult } from 'posthog-js'
import type { AnalyticsEventName, AnalyticsEvents, PostHogConfig } from './analytics'
import { scrubEvent, scrubText } from './privacyScrub'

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

/**
 * `before_send`: tags each event with its app and scrubs invite tokens and
 * query strings (keys to a trip, or to an account) from every string in it.
 * Everything else is sent as captured, on every app. Replay snapshots pass
 * untouched.
 */
export function prepareEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event === '$snapshot') return event
  const path = typeof event.properties.$pathname === 'string' ? event.properties.$pathname : location.pathname
  scrubEvent(event)
  event.properties.app = appAt(path)
  return event
}

export function initPostHog({ key, apiHost }: PostHogConfig): void {
  posthog.init(key, {
    api_host: apiHost,
    ui_host: 'https://us.posthog.com',
    defaults: CONFIG_DEFAULTS,
    person_profiles: 'identified_only',
    // Sentry reports errors (docs/observability.md#sentry); one reporter, one set of rules.
    capture_exceptions: false,
    session_recording: {
      // Replay records the page as seen, typed text included. Password fields stay masked.
      maskAllInputs: false,
      maskInputOptions: { password: true },
      // Request addresses in a replay's network tab lose their tokens and queries too.
      maskCapturedNetworkRequestFn: (request) => ({ ...request, name: scrubText(request.name) }),
    },
    // Links the browser's session to what the server reports for it (Lim's replies).
    tracing_headers: [location.hostname],
    before_send: prepareEvent,
  })
  posthog.register({ environment: location.hostname === 'anthonyl.im' ? 'production' : 'preview' })
}

export function capture<N extends AnalyticsEventName>(name: N, props: AnalyticsEvents[N]): void {
  posthog.capture(name, props)
}

export function identify(userId: string | null): void {
  if (userId) posthog.identify(userId)
  else if (posthog.get_property('$user_state') === 'identified') posthog.reset()
}
