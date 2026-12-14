// What leaves the browser for Sentry or PostHog is scrubbed here first. The
// server's rule: `redactInviteTokens` in server/src/observability.ts and
// `scrubEvent` in server/src/sentry.ts (those match the path as written;
// this one also matches it percent-encoded).

// The router decodes a path before matching it, so `/trips/%6aoin/<token>`
// opens the invite page too: each letter is itself or its percent-encoding.
const word = (text: string) =>
  [...text]
    .map((letter) => {
      const codes = [letter.toLowerCase(), letter.toUpperCase()].map((form) => `%${form.charCodeAt(0).toString(16)}`)
      return `(?:${letter}|${codes.join("|")})`
    })
    .join("")
const INVITE_TOKEN = new RegExp(
  `(\\/${word("trips")}\\/${word("join")}\\/|\\/${word("trips")}\\/[^/?#\\s]+\\/${word("invites")}\\/)[^/?#\\s"'\\\\]+`,
  "gi",
)
// An absolute URL's query, or a relative path's (`/rest/v1/trips?id=eq.…`).
const URL_QUERY = /((?:https?:\/\/|\/)[^\s"'?#]*)\?[^\s"']*/gi

// Google resource timings can carry a Gmail message id in the path, even
// when no query or header is recorded. A span may also hold just the path.
const MAIL_RESOURCE = /(?:https?:\/\/gmail\.googleapis\.com)?\/gmail\/v1\/users\/[^\s"'?#]+/gi

/** An invite token is a key to a trip, and a query string can hold one, a row id or an API key. */
export const scrubText = (value: string): string =>
  value.replace(URL_QUERY, "$1?[query]").replace(INVITE_TOKEN, "$1[token]").replace(MAIL_RESOURCE, "[mail]")

// Stack frames name our own files and quote our own source; the rest describes the SDK and the build.
const KEPT_AS_IS = new Set(["stacktrace", "debug_meta", "sdk", "modules"])
const MAX_DEPTH = 12
// A span's attribute that is a query string or a fragment on its own (`url.query`, `http.fragment`).
const QUERY_KEY = /(^|\.)(query|fragment)$/

function scrubDeep(value: unknown, depth: number): unknown {
  if (typeof value === "string") return scrubText(value)
  if (depth >= MAX_DEPTH || typeof value !== "object" || value === null) return value
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = scrubDeep(value[i], depth + 1)
    return value
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (KEPT_AS_IS.has(key)) continue
    record[key] = QUERY_KEY.test(key) && typeof record[key] === "string" && record[key] ? "[query]" : scrubDeep(record[key], depth + 1)
  }
  return value
}

/**
 * Scrub every string in an event: the error's words, the page address, the
 * referrer, a transaction's spans, and whatever the SDK copied in from a thrown or rejected value
 * that was not an Error (`extra.__serialized__`).
 */
export function scrubEvent<E extends object>(event: E): E {
  return scrubDeep(event, 0) as E
}
