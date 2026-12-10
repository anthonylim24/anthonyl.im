import { replayIntegration } from "@sentry/react"
import { scrubEvent } from "./privacyScrub"

// Session Replay, in a chunk of its own (`sentry-replay`, 40 kB gzip), which
// `sentryClient.ts` fetches when the browser is idle and not at all for
// someone saving data. It keeps the last minute in memory and sends it only
// when an error is reported. Off until `REPLAY_ON_ERROR_SAMPLE_RATE` is
// raised: what it cannot scrub is in docs/observability.md#sentry.

/** rrweb's event types that carry an address: the page's (meta) and Sentry's own (requests, navigations). */
const RRWEB_META = 4
const RRWEB_CUSTOM = 5

/**
 * The SDK hands this hook only its own events (requests, navigations), whose
 * addresses are scrubbed here. The page's address and its elements never pass
 * through it; the integration masks their text and the attributes below.
 */
export function scrubRecordingEvent<E extends { type: number }>(event: E): E {
  return event.type === RRWEB_META || event.type === RRWEB_CUSTOM ? scrubEvent(event) : event
}

/**
 * Every text, input and picture masked, and a link's address with them (an
 * invite link is one); no request or response body or header from any address.
 */
export const REPLAY_OPTIONS = {
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
  maskAttributes: ["title", "placeholder", "aria-label", "href"],
  networkDetailAllowUrls: [],
  beforeAddRecordingEvent: scrubRecordingEvent,
} satisfies Parameters<typeof replayIntegration>[0]

export const replay = () => replayIntegration(REPLAY_OPTIONS)
