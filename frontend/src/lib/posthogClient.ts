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

/**
 * Apps whose pages show someone's own data (trips, invites, sign-in): no
 * replay, and no event that quotes the page's text.
 */
const PRIVATE_APPS: ReadonlySet<AppName> = new Set(['trips', 'sign-in'])

/** Events that carry the text of what was clicked or copied. */
const TEXT_EVENTS: ReadonlySet<string> = new Set([
  '$autocapture',
  '$rageclick',
  '$dead_click',
  '$dead_swipe',
  '$copy_autocapture',
])

export function appAt(pathname: string): AppName {
  const segment = pathname.replace(/^\/preview\/pr\/\d+(?=\/|$)/, '').split('/')[1] ?? ''
  return APP_BY_SEGMENT[segment.toLowerCase()] ?? 'other'
}

const isPrivate = (pathname: string) => PRIVATE_APPS.has(appAt(pathname))

/**
 * `before_send`: tags each event with its app, scrubs invite tokens and
 * query strings from every string in it, and drops what a private page
 * would quote. Replay snapshots pass untouched: they are masked as
 * recorded, and never recorded on a private page.
 */
export function prepareEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event === '$snapshot') return event
  const path = typeof event.properties.$pathname === 'string' ? event.properties.$pathname : location.pathname
  const app = appAt(path)
  if (PRIVATE_APPS.has(app) && TEXT_EVENTS.has(event.event)) return null
  // The tab title still names the page being left when a page view is sent,
  // and a trip's title is its name: `app` and the path say where it was.
  delete event.properties.title
  scrubEvent(event)
  event.properties.app = app
  return event
}

let pausedHere = false

export function initPostHog({ key, apiHost }: PostHogConfig): void {
  pausedHere = isPrivate(location.pathname)
  posthog.init(key, {
    api_host: apiHost,
    ui_host: 'https://us.posthog.com',
    defaults: CONFIG_DEFAULTS,
    person_profiles: 'identified_only',
    // Sentry reports errors (docs/observability.md#sentry); one reporter, one set of rules.
    capture_exceptions: false,
    disable_session_recording: pausedHere,
    session_recording: {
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

/** Replay pauses on a private page and picks up again on the next public one. */
export function routeChanged(pathname: string): void {
  if (isPrivate(pathname)) {
    if (!pausedHere) posthog.stopSessionRecording()
    pausedHere = true
  } else if (pausedHere) {
    pausedHere = false
    posthog.startSessionRecording()
  }
}
