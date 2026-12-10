// Server-side PostHog events (docs/observability.md#posthog): LLM analytics
// for Lim's replies. One POST per event to the capture API; nothing waits on
// it and a failure is dropped, as the browser's analytics would be.
//
// Off without a project key, and always under `bun test`. The key is the
// browser's VITE_POSTHOG_KEY: a public, write-only key, and Railway gives the
// running service the same variables as its build.

type Env = Record<string, string | undefined>;

const CAPTURE_URL = "https://us.i.posthog.com/i/v0/e/";
/** posthog-js's tracing headers (`tracing_headers` in frontend/src/lib/posthogClient.ts). */
const DISTINCT_ID_HEADER = "x-posthog-distinct-id";
const SESSION_ID_HEADER = "x-posthog-session-id";
/** An id posthog-js makes is a UUID or a Clerk user id; anything longer was not made by it. */
const MAX_ID_LENGTH = 100;

export function posthogKey(env: Env = process.env): string | null {
  if (env.NODE_ENV === "test") return null;
  return env.VITE_POSTHOG_KEY?.trim() || null;
}

const headerId = (headers: Headers, name: string) => {
  const value = headers.get(name)?.trim();
  return value && value.length <= MAX_ID_LENGTH ? value : null;
};

/** Who an event is about: the browser's PostHog visitor and replay session when it sent them. */
export function posthogSubject(headers: Headers): { distinctId: string; properties: Record<string, unknown> } {
  const distinctId = headerId(headers, DISTINCT_ID_HEADER);
  const sessionId = headerId(headers, SESSION_ID_HEADER);
  return {
    distinctId: distinctId ?? crypto.randomUUID(),
    properties: {
      ...(sessionId ? { $session_id: sessionId } : {}),
      // A visitor PostHog has not seen gets no person profile from the server.
      ...(distinctId ? {} : { $process_person_profile: false }),
    },
  };
}

export function capturePosthog(
  event: string,
  subject: { distinctId: string; properties: Record<string, unknown> },
  properties: Record<string, unknown>,
  { env = process.env, fetch: doFetch = fetch }: { env?: Env; fetch?: typeof fetch } = {},
): void {
  const key = posthogKey(env);
  if (!key) return;
  const environment = env.RAILWAY_ENVIRONMENT_NAME || env.NODE_ENV || "development";
  void doFetch(CAPTURE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      event,
      distinct_id: subject.distinctId,
      timestamp: new Date().toISOString(),
      properties: { ...subject.properties, ...properties, environment, $lib: "anthonyl.im-server" },
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}
