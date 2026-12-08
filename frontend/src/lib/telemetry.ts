import { importWithRetry } from "@/lib/lazyRetry"

// Sends client-side failures to our own server log (`POST /api/telemetry`).
// Third-party analytics is often blocked on the same networks that break the
// page, so this goes to the one origin we know the browser can reach.

type Detail = Record<string, string | number | boolean | null>

export interface ClientEvent {
  kind: string
  message: string
  route: string
  detail?: Detail
}

const MAX_EVENTS_PER_PAGE = 10
const seen = new Set<string>()

// Every app loads this module, so the Effect runtime behind the sender comes
// with the first report instead of with every page. A sender that will not
// load (often the very chunk failure being reported) rejects like a request
// that did not get out, so the report waits for a later load.
const send = (event: ClientEvent): Promise<void> =>
  importWithRetry(() => import("./telemetrySend")).then(({ sendClientEvent }) => sendClientEvent(event))

// The failures worth hearing about most (a network that stops this site
// loading) are the ones whose report cannot get out either. A report that
// could not be sent waits in localStorage for the next load that can.
const UNSENT_KEY = "telemetry-unsent"
const MAX_UNSENT = 10
const UNSENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

interface Unsent {
  event: ClientEvent
  /** When it happened, ms since the epoch. */
  at: number
}

const isPrimitive = (value: unknown) =>
  value === null || ["string", "number", "boolean"].includes(typeof value)

/** localStorage is untrusted: keep only entries shaped like ours. */
function readUnsent(): Unsent[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(UNSENT_KEY) ?? "[]")
    if (!Array.isArray(raw)) return []
    return raw.filter((entry): entry is Unsent => {
      const event = entry?.event
      return (
        typeof entry?.at === "number" &&
        typeof event?.kind === "string" &&
        typeof event.message === "string" &&
        typeof event.route === "string" &&
        (event.detail === undefined ||
          (typeof event.detail === "object" && event.detail !== null && Object.values(event.detail).every(isPrimitive)))
      )
    })
  } catch {
    return []
  }
}

function writeUnsent(entries: Unsent[]): void {
  try {
    if (entries.length === 0) localStorage.removeItem(UNSENT_KEY)
    else localStorage.setItem(UNSENT_KEY, JSON.stringify(entries.slice(-MAX_UNSENT)))
  } catch {
    /* private mode or full: the report is lost, as before */
  }
}

const sameReport = (a: Unsent, b: Unsent) =>
  a.at === b.at && a.event.kind === b.event.kind && a.event.message === b.event.message

/** Send now; if the network will not carry it, keep it for the next load. */
function deliver(event: ClientEvent, at: number): void {
  // A non-2xx answer still reached the server, so only a rejected request is kept.
  void send(event).catch(() => writeUnsent([...readUnsent(), { event, at }]))
}

/** The intake (`server/src/observability.ts`) refuses a whole event whose
 *  detail has a key over 40 characters or a string over 300, and a refused
 *  report is not kept: cut them to fit instead. */
function fitDetail(detail: Detail | undefined): Detail | undefined {
  if (!detail) return undefined
  return Object.fromEntries(
    Object.entries(detail).map(([key, value]) => [key.slice(0, 40), typeof value === "string" ? value.slice(0, 300) : value]),
  )
}

/** Report one event. Repeats and anything past the per-page cap are dropped;
 *  one that cannot be sent is kept for `sendUnsentEvents` on a later load. */
export function reportClientEvent(kind: string, message: string, detail?: Detail): void {
  const key = `${kind}:${message}`
  if (seen.has(key) || seen.size >= MAX_EVENTS_PER_PAGE) return
  seen.add(key)
  // Reporting a failure must never become a second failure.
  try {
    deliver(
      {
        kind,
        message: message.slice(0, 500),
        route: String(window.location?.pathname ?? "").slice(0, 200),
        detail: fitDetail(detail),
      },
      Date.now(),
    )
  } catch {
    /* nothing to do */
  }
}

/** Send the reports earlier loads could not, marked `late` with their age.
 *  Call once the page has loaded. */
export function sendUnsentEvents(now = Date.now()): void {
  const waiting = readUnsent()
  const fresh = waiting.filter((entry) => now - entry.at <= UNSENT_MAX_AGE_MS)
  if (fresh.length < waiting.length) writeUnsent(fresh)
  // Each stays stored until the server has it, so a page closed mid-send
  // loses nothing; one that fails stays for the load after.
  for (const entry of fresh) {
    const { event, at } = entry
    const late: ClientEvent = { ...event, detail: { ...event.detail, late: true, ageS: Math.round((now - at) / 1000) } }
    void send(late)
      .then(() => writeUnsent(readUnsent().filter((other) => !sameReport(entry, other))))
      .catch(() => {})
  }
}

/** For tests. */
export function resetClientEvents(): void {
  seen.clear()
}

const NOISE = /ResizeObserver loop|^Script error\.?$/

const messageOf = (value: unknown): string =>
  value instanceof Error ? `${value.name}: ${value.message}` : String(value)

const STACK_FRAMES = 3
/** The intake takes detail strings up to 300 characters. */
const MAX_STACK = 300

/**
 * The first few frames of an error's stack on one line, with our own origin left off to save room:
 * where a rejection came from, which its message alone ("Failed to fetch") does not say. Chromium
 * writes `at fn (url:1:2)` under a header line; Firefox and Safari write `fn@url:1:2`.
 */
export function stackOf(value: unknown, origin: string): string | null {
  const stack = typeof value === "object" && value !== null ? (value as { stack?: unknown }).stack : undefined
  if (typeof stack !== "string") return null
  const lines = stack.split("\n").map((line) => line.trim())
  const v8 = lines.filter((line) => line.startsWith("at "))
  const frames = (v8.length ? v8 : lines.filter((line) => /@.*:\d+(:\d+)?$/.test(line))).slice(0, STACK_FRAMES)
  if (!frames.length) return null
  return frames
    .map((frame) => (origin ? frame.split(origin).join("") : frame))
    .join(" | ")
    .slice(0, MAX_STACK)
}

/** Report uncaught errors and unhandled rejections from our own code. */
export function installErrorReporting(target: Window = window): void {
  target.addEventListener("error", (event) => {
    // Errors thrown by extensions and third-party scripts are not ours to fix.
    if (event.filename && !event.filename.startsWith(target.location.origin)) return
    const message = event.error ? messageOf(event.error) : event.message
    if (!message || NOISE.test(message)) return
    reportClientEvent("js_error", message, { line: event.lineno ?? null })
  })
  target.addEventListener("unhandledrejection", (event) => {
    const message = messageOf(event.reason)
    if (NOISE.test(message)) return
    const stack = stackOf(event.reason, target.location.origin)
    reportClientEvent("unhandled_rejection", message, stack ? { stack } : undefined)
  })
}
