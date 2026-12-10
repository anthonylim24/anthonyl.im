import { replayIntegration } from "@sentry/react"
import { scrubEvent } from "./privacyScrub"

// Session Replay's SDK and options, in a chunk of its own (`sentry-replay`,
// 40 kB gzip). When it is fetched and where it records: `sentryReplayGate.ts`.

/** rrweb's event types that carry an address: the page's (meta) and Sentry's own (requests, navigations). */
const RRWEB_META = 4
const RRWEB_CUSTOM = 5

/**
 * The SDK hands this hook only its own events (requests, navigations), whose
 * addresses are scrubbed here. The page's address and its elements never pass
 * through it; the integration masks their text and the attributes below,
 * and the transport masks link addresses.
 */
export function scrubRecordingEvent<E extends { type: number }>(event: E): E {
  return event.type === RRWEB_META || event.type === RRWEB_CUSTOM ? scrubEvent(event) : event
}

/**
 * Every text, input and picture masked; no request or response body or header
 * from any address. A link's address (an invite link is one) is masked by the
 * transport (`sentryReplayLinks.ts`), which needs the recording uncompressed.
 */
export const REPLAY_OPTIONS = {
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
  maskAttributes: ["title", "placeholder", "aria-label"],
  useCompression: false,
  networkDetailAllowUrls: [],
  beforeAddRecordingEvent: scrubRecordingEvent,
} satisfies Parameters<typeof replayIntegration>[0]

export const replay = () => replayIntegration(REPLAY_OPTIONS)
