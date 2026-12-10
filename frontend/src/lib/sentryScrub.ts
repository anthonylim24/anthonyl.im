// What leaves the browser in a Sentry event is scrubbed here first. The
// server's copy of the same rule: `redactInviteTokens` and `scrubText` in
// server/src/observability.ts and server/src/sentry.ts.

const INVITE_TOKEN = /(\/trips\/join\/|\/trips\/[^/?#\s]+\/invites\/)[^/?#\s"'\\]+/gi
const URL_QUERY = /(https?:\/\/[^\s"'?#]+)\?[^\s"']*/gi

/** An invite token is a key to a trip, and a query string can hold one or an API key. */
export const scrubText = (value: string): string =>
  value.replace(URL_QUERY, "$1?[query]").replace(INVITE_TOKEN, "$1[token]")

export interface ScrubbableEvent {
  message?: string
  exception?: { values?: { value?: string }[] }
  request?: { url?: string; headers?: Record<string, string> }
}

/** Scrub the page address, the referrer and the error's own words. */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  if (event.message) event.message = scrubText(event.message)
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubText(exception.value)
  }
  if (event.request?.url) event.request.url = scrubText(event.request.url)
  const headers = event.request?.headers
  for (const name of Object.keys(headers ?? {})) {
    if (name.toLowerCase() === "referer") headers![name] = scrubText(headers![name])
  }
  return event
}
