import type { Context } from "hono";
import { clientAddress } from "./clientAddress";
import { count } from "./observability";

// PostHog's US cloud served from our own origin (docs/observability.md#posthog).
// Blockers list posthog.com, so without this the numbers count only the
// visitors who have none. The browser's path is POSTHOG_PROXY_PATH in
// frontend/src/lib/analytics.ts.
export const POSTHOG_PROXY_PATH = "/_lens";

const INGEST = "https://us.i.posthog.com";
// The SDK's own scripts (the replay recorder, web vitals) and its remote config.
const ASSETS = "https://us-assets.i.posthog.com";
const ASSET_PATH = /^\/(?:static|array)\//;

/** What the browser sends that PostHog needs; cookies and our own auth stay here. */
const FORWARDED_HEADERS = ["content-type", "content-encoding", "accept", "accept-encoding", "user-agent"];
// Bun's fetch decodes the body, so the upstream's encoding and length no longer describe it.
const DROPPED_RESPONSE_HEADERS = ["content-encoding", "content-length", "transfer-encoding", "set-cookie"];

export function posthogUpstream(pathname: string, search: string): string {
  const path = pathname.slice(POSTHOG_PROXY_PATH.length) || "/";
  return `${ASSET_PATH.test(path) ? ASSETS : INGEST}${path}${search}`;
}

export function createPosthogProxy({ fetch: doFetch = fetch, timeoutMs = 10_000 }: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
  return async (c: Context) => {
    const url = new URL(c.req.url);
    const headers = new Headers();
    for (const name of FORWARDED_HEADERS) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    // PostHog places a visitor by the address it sees; without this every visitor is in Railway's region.
    const ip = clientAddress(c.req.raw.headers);
    if (ip) headers.set("X-Forwarded-For", ip);

    const method = c.req.method;
    const body = method === "GET" || method === "HEAD" ? undefined : c.req.raw.body ?? undefined;
    let upstream: Response;
    try {
      upstream = await doFetch(posthogUpstream(url.pathname, url.search), {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        ...(body ? { duplex: "half" } : {}),
      } as RequestInit);
    } catch {
      // Analytics is best effort: the SDK retries, and nothing else waits on it.
      count("posthog_proxy.failures");
      c.header("Cache-Control", "no-store");
      return c.body(null, 502);
    }
    const responseHeaders = new Headers(upstream.headers);
    for (const name of DROPPED_RESPONSE_HEADERS) responseHeaders.delete(name);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  };
}
