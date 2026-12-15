import type { Context } from "hono";
import { ORIGIN_AUTH_HEADER, clientAddress } from "./clientAddress";
import { count, logPath } from "./observability";

export const CLERK_PROXY_PATH = "/__clerk";
export const CLERK_FRONTEND_API = "https://frontend-api.clerk.dev";

// Bun's fetch decodes the body, so the upstream's encoding and length no
// longer describe what we send on.
const DROPPED_RESPONSE_HEADERS = ["content-encoding", "content-length", "transfer-encoding"];

const RETRY_PAUSE_MS = 150;

/** A token or touch request carries a few form fields. Its body is held in
 *  memory (to send it twice), so anything past this is refused unread. */
const REPEATABLE_BODY_MAX_BYTES = 64 * 1024;

/** The whole body, or null as soon as it runs past `max` bytes. */
async function readCapped(request: Request, max: number): Promise<ArrayBuffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

// Hop-by-hop headers describe the connection a request arrived on (RFC 9110
// §7.6.1), not the request. A proxy in front can send Bun `Connection: close`
// (nginx did); passed on, it made Bun open a new TLS connection to Clerk for
// every request, and each new connection can lose its SYN and stall 1 s, then 3 s.
const HOP_BY_HOP = ["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

// Writes that are safe to send twice: minting a session token and marking the
// session active. These are almost all of the proxy's traffic (a token every
// minute per open tab), and a stalled one leaves clerk-js stuck until a reload.
const REPEATABLE_WRITE = /^\/v1\/client\/sessions\/[^/]+\/(?:tokens(?:\/[^/]+)?|touch)$/;

function storedOn(host: string, cookie: string): boolean {
  const domain = /;\s*domain=\.?([^;]+)/i.exec(cookie)?.[1].trim().toLowerCase();
  return !domain || host === domain || host.endsWith(`.${domain}`);
}

export interface ClerkProxyDeps {
  secretKey: string;
  proxyUrl: string;
  fetch?: typeof fetch;
  /** Deadline for one upstream attempt. */
  timeoutMs?: number;
  /** Deadline for one attempt at a repeatable write: a token answers in
   *  ~120 ms (p99 ~700 ms), so one this late is better sent again. */
  repeatableWriteTimeoutMs?: number;
}

/** Headers Clerk's Frontend API needs to treat a request as proxied. */
export function clerkProxyHeaders(base: Headers, { secretKey, proxyUrl }: Pick<ClerkProxyDeps, "secretKey" | "proxyUrl">) {
  const headers = new Headers(base);
  const named = (base.get("connection") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  for (const name of [...HOP_BY_HOP, ...named]) headers.delete(name);
  // Cloudflare's own request headers describe the visitor's hop to us, and
  // Clerk sits behind Cloudflare too: it answers 403 "DNS points to
  // prohibited IP" to a request that carries cf-connecting-ip without the
  // cdn-loop header, which Railway's edge drops.
  // The visitor's address travels as X-Forwarded-For, set by the caller.
  for (const name of [...headers.keys()]) if (name.startsWith("cf-")) headers.delete(name);
  headers.delete(ORIGIN_AUTH_HEADER);
  headers.delete("host");
  headers.set("Clerk-Proxy-Url", proxyUrl);
  headers.set("Clerk-Secret-Key", secretKey);
  return headers;
}

// Serves Clerk's Frontend API from our own origin, so sign-in works on
// networks that block the clerk.<domain> subdomain.
export function createClerkProxy({
  secretKey,
  proxyUrl,
  fetch: doFetch = fetch,
  timeoutMs = 10_000,
  repeatableWriteTimeoutMs = 5_000,
}: ClerkProxyDeps) {
  const siteHost = new URL(proxyUrl).hostname.toLowerCase();
  return async (c: Context) => {
    const url = new URL(c.req.url);
    const path = url.pathname.slice(CLERK_PROXY_PATH.length) || "/";
    const target = `${CLERK_FRONTEND_API}${path}${url.search}`;

    const headers = clerkProxyHeaders(c.req.raw.headers, { secretKey, proxyUrl });
    const clientIp = clientAddress(c.req.raw.headers);
    if (clientIp) headers.set("X-Forwarded-For", clientIp);
    else headers.delete("X-Forwarded-For");

    const method = c.req.method;
    const hasBody = method !== "GET" && method !== "HEAD";
    // A read is safe to repeat; most writes may already have happened upstream.
    const repeatable = !hasBody || REPEATABLE_WRITE.test(path);
    // A repeatable write's body (a few bytes) is read first so it can be sent
    // again; any other body streams straight through.
    // A write with no body at all (sign-out is one) has a null stream.
    const capped = hasBody && repeatable ? await readCapped(c.req.raw, REPEATABLE_BODY_MAX_BYTES) : undefined;
    const body = !hasBody ? undefined : repeatable ? capped : c.req.raw.body ?? undefined;
    if (capped === null) {
      c.header("Cache-Control", "no-store");
      return c.json({ errors: [{ code: "request_body_too_large", message: "Request body too large." }] }, 413);
    }
    const deadline = hasBody && repeatable ? repeatableWriteTimeoutMs : timeoutMs;
    const attempt = () =>
      doFetch(target, {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(deadline),
        ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
      } as RequestInit);

    // At most two attempts: a second on a network error or a gateway error.
    const attempts = repeatable ? 2 : 1;
    let upstream: Response | null = null;
    let failure: unknown = null;
    for (let tried = 1; tried <= attempts; tried++) {
      if (tried > 1) {
        count("clerk_proxy.retries");
        await Bun.sleep(RETRY_PAUSE_MS);
      }
      try {
        upstream = await attempt();
      } catch (error) {
        upstream = null;
        failure = error;
        continue;
      }
      if (tried === attempts || upstream.status < 502 || upstream.status > 504) break;
      await upstream.body?.cancel();
    }
    if (!upstream) return unreachable(c, failure);

    const responseHeaders = new Headers(upstream.headers);
    for (const name of DROPPED_RESPONSE_HEADERS) responseHeaders.delete(name);
    // Clerk's Cloudflare sets __cf_bm and _cfuvid for its own domains, pinned
    // clerk-js included. Browsers here reject them, and Cloudflare will not
    // cache a response that sets a cookie.
    responseHeaders.delete("set-cookie");
    for (const cookie of upstream.headers.getSetCookie()) {
      if (storedOn(siteHost, cookie)) responseHeaders.append("set-cookie", cookie);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  };
}

// Clerk's own error shape, so clerk-js reports it instead of failing to parse.
function unreachable(c: Context, error: unknown) {
  count("clerk_proxy.failures");
  console.error(`[clerk-proxy] ${c.req.method} ${logPath(c.req.path)} failed:`, error instanceof Error ? error.message : error);
  c.header("Cache-Control", "no-store");
  c.header("Retry-After", "2");
  return c.json(
    { errors: [{ code: "proxy_upstream_unreachable", message: "Sign-in service is temporarily unreachable.", long_message: "The sign-in service could not be reached. Try again in a moment." }] },
    502,
  );
}
