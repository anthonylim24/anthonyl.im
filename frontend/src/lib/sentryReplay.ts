import { replayIntegration } from "@sentry/react"
import { scrubEvent } from "./sentryScrub"

// Session Replay, in a chunk of its own (`sentry-replay`): it is twice the
// size of the rest of the SDK, so `sentryClient.ts` fetches it when the
// browser is idle and not at all for someone saving data. It keeps the last
// minute in memory and sends it only when an error is reported.

/** rrweb's event types that carry an address: the page's (meta) and Sentry's own (requests, navigations). */
const RRWEB_META = 4
const RRWEB_CUSTOM = 5

/** A replay's recording: addresses are scrubbed; the page itself is masked by the integration. */
export function scrubRecordingEvent<E extends { type: number }>(event: E): E {
  return event.type === RRWEB_META || event.type === RRWEB_CUSTOM ? scrubEvent(event) : event
}

/** Every text, input and picture masked; no request or response body or header from any address. */
export const REPLAY_OPTIONS = {
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
  networkDetailAllowUrls: [],
  beforeAddRecordingEvent: scrubRecordingEvent,
} satisfies Parameters<typeof replayIntegration>[0]

export const replay = () => replayIntegration(REPLAY_OPTIONS)
