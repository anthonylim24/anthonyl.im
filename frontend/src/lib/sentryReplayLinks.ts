import type { makeFetchTransport } from "@sentry/react"

type Envelope = Parameters<ReturnType<typeof makeFetchTransport>["send"]>[0]

// A replay's link addresses, masked on the way out. rrweb turns every `href`
// into an absolute address before the integration's `maskAttributes` is
// consulted, and `beforeAddRecordingEvent` sees only the SDK's own events, so
// neither can mask one. The transport is the one place every recording
// passes; `REPLAY_OPTIONS.useCompression` is off so it is still text there.

const RRWEB_FULL_SNAPSHOT = 2
const RRWEB_INCREMENTAL = 3
/** An incremental event's `source` for a DOM mutation, and a serialized node's `type` for an element. */
const RRWEB_MUTATION = 0
const RRWEB_ELEMENT = 2

const LINK_TAGS = new Set(["a", "area"])
const LINK_ATTRIBUTES = ["href", "xlink:href"]

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

function maskAddress(attributes: Record<string, unknown>): void {
  for (const name of LINK_ATTRIBUTES) {
    const value = attributes[name]
    if (typeof value === "string") attributes[name] = value.replace(/\S/g, "*")
  }
}

/** A link's address in a serialized node and its descendants. A stylesheet's `href` stays: the player needs it. */
function maskLinks(node: unknown): void {
  if (!isRecord(node)) return
  if (node.type === RRWEB_ELEMENT && typeof node.tagName === "string" && LINK_TAGS.has(node.tagName.toLowerCase())) {
    if (isRecord(node.attributes)) maskAddress(node.attributes)
  }
  if (Array.isArray(node.childNodes)) for (const child of node.childNodes) maskLinks(child)
}

/** Masks every link address in a recording's events, in place. A changed attribute names a node id, not its tag, so every changed `href` is masked. */
export function maskRecordingLinks(events: unknown): void {
  if (!Array.isArray(events)) return
  for (const event of events) {
    if (!isRecord(event) || !isRecord(event.data)) continue
    const data = event.data
    if (event.type === RRWEB_FULL_SNAPSHOT) maskLinks(data.node)
    if (event.type !== RRWEB_INCREMENTAL || data.source !== RRWEB_MUTATION) continue
    if (Array.isArray(data.adds)) for (const add of data.adds) if (isRecord(add)) maskLinks(add.node)
    if (Array.isArray(data.attributes)) {
      for (const change of data.attributes) if (isRecord(change) && isRecord(change.attributes)) maskAddress(change.attributes)
    }
  }
}

/** A recording item's payload (`<segment header>\n<events>`) with its links masked, or undefined when it cannot be read. */
function maskedPayload(payload: unknown): string | undefined {
  if (typeof payload !== "string") return undefined
  const cut = payload.indexOf("\n")
  if (cut < 0) return undefined
  try {
    const events: unknown = JSON.parse(payload.slice(cut + 1))
    if (!Array.isArray(events)) return undefined
    maskRecordingLinks(events)
    return `${payload.slice(0, cut + 1)}${JSON.stringify(events)}`
  } catch {
    return undefined
  }
}

const REPLAY_ITEMS = new Set(["replay_recording", "replay_event"])

/**
 * The envelope with every recording's link addresses masked. A recording
 * that cannot be read (compressed, or not the shape expected) is not sent,
 * and neither is the replay it belongs to. Anything else passes untouched.
 */
export function maskReplayEnvelope<E extends Envelope>(envelope: E): E {
  const items = envelope[1] as [Record<string, unknown>, unknown][]
  if (!items.some(([header]) => header.type === "replay_recording")) return envelope
  let readable = true
  const masked = items.map(([header, payload]): [Record<string, unknown>, unknown] => {
    if (header.type !== "replay_recording") return [header, payload]
    const text = maskedPayload(payload)
    if (text === undefined) {
      readable = false
      return [header, payload]
    }
    return [{ ...header, length: new TextEncoder().encode(text).length }, text]
  })
  const kept = readable ? masked : masked.filter(([header]) => !REPLAY_ITEMS.has(header.type as string))
  return [envelope[0], kept] as unknown as E
}
