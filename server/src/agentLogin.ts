import { AgentTaskError, DEFAULT_UPSTREAM_TIMEOUT_MS, fetchWithTimeout } from "./agentTasks";

/** Query param Clerk FAPI expects to bypass bot detection. */
export const CLERK_TESTING_TOKEN_PARAM = "__clerk_testing_token";

/** Default Chrome DevTools endpoint used by Cursor cloud / computerUse. */
export const DEFAULT_CLERK_AGENT_CDP_URL = "http://127.0.0.1:9222";

/** Applied agent sessions last long enough for a full PR screenshot pass. */
export const AGENT_LOGIN_SESSION_SECONDS = 4 * 60 * 60;

export type ClerkTestingToken = {
  token: string;
  expiresAt: number;
};

export function redactClerkUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "[invalid-url]";
  }
}

export function isClerkBackendApiHost(hostname: string): boolean {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase() === "api.clerk.com";
}

/** True for Clerk Frontend API hosts. Never matches the Backend API. */
export function isClerkFrontendApiHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isClerkBackendApiHost(host)) return false;
  return host === "clerk.accounts.dev" || host.endsWith(".clerk.accounts.dev");
}

/**
 * Host that served the Agent Task URL. Accepts `*.clerk.accounts.dev` and
 * custom Clerk satellite domains (`clerk.example.com`). Never the Backend
 * API (`api.clerk.com`) — a testing token must not be attached there.
 */
export function clerkFrontendApiHostFromUrl(raw: string): string | null {
  try {
    const host = new URL(raw).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!host || isClerkBackendApiHost(host)) return null;
    if (isClerkFrontendApiHost(host)) return host;
    if (host.startsWith("clerk.")) return host;
    return null;
  } catch {
    return null;
  }
}

export function isClerkFrontendApiRequest(raw: string, knownFapiHost?: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isClerkBackendApiHost(host)) return false;
  if (knownFapiHost && host === knownFapiHost.replace(/^\[|\]$/g, "").toLowerCase()) {
    return url.pathname.startsWith("/v1/");
  }
  return isClerkFrontendApiHost(host) && url.pathname.startsWith("/v1/");
}

export function withClerkTestingToken(raw: string, token: string): string {
  const url = new URL(raw);
  url.searchParams.set(CLERK_TESTING_TOKEN_PARAM, token);
  return url.toString();
}

/** Another page on the origin a sign-in was sent to (production, a preview, localhost). */
export function siblingPreviewUrl(redirectUrl: string, path: `/${string}`): string {
  return new URL(path, new URL(redirectUrl).origin).toString();
}

export function clerkAgentTaskFailed(text: string): boolean {
  return (
    /ticket is invalid/i.test(text) ||
    /bot traffic detected/i.test(text) ||
    /task (is )?(invalid|expired|already used)/i.test(text)
  );
}

export function clerkSignInWallPresent(text: string): boolean {
  return clerkAgentTaskFailed(text) || /sign in to (continue|view|plan)/i.test(text);
}

/** Signed-in Trips copy. The sign-in card's own heading does not count. */
export function clerkSignedInCopyPresent(text: string): boolean {
  if (clerkSignInWallPresent(text)) return false;
  return (
    /your trips/i.test(text) ||
    /open a trip to edit/i.test(text) ||
    /where to next/i.test(text) ||
    /no trips yet/i.test(text) ||
    /enhance trip/i.test(text) ||
    /edit this day/i.test(text)
  );
}

export function clerkSessionCookiePresent(names: readonly string[]): boolean {
  return names.some((name) => name === "__session" || name.startsWith("__session_"));
}

/**
 * Whether a Chrome cookie row belongs to the app at `appHost`: that host, or
 * a parent domain that covers it (`.anthonyl.im` for `www.anthonyl.im`). Each
 * PR preview has a host of its own, so a session on one says nothing about
 * another.
 */
export function isAppCookieHost(hostKey: string, appHost: string): boolean {
  const host = hostKey.replace(/^\./, "").toLowerCase();
  const app = appHost.toLowerCase();
  if (!host) return false;
  if (host === app) return true;
  // A domain cookie (leading dot) also covers subdomains.
  return hostKey.startsWith(".") && app.endsWith(`.${host}`);
}

/** Chrome `expires_utc` is microseconds since 1601-01-01. `0` is a session cookie. */
const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

export function chromeCookieUnexpired(expiresUtc: number, nowMs = Date.now()): boolean {
  if (expiresUtc <= 0) return true;
  return expiresUtc / 1000 - CHROME_EPOCH_OFFSET_MS > nowMs;
}

export function parseClerkTestingTokenResponse(json: unknown): ClerkTestingToken {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  const nested =
    record?.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : null;
  const token =
    (typeof record?.token === "string" && record.token) ||
    (typeof nested?.token === "string" && nested.token) ||
    "";
  if (!token) {
    throw new AgentTaskError("Clerk testing token response missing token", 502);
  }
  const expiresAtRaw =
    record?.expires_at ?? record?.expiresAt ?? nested?.expires_at ?? nested?.expiresAt;
  const expiresAt = typeof expiresAtRaw === "number" ? expiresAtRaw : 0;
  return { token, expiresAt };
}

export async function createClerkTestingToken(opts: {
  secretKey: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ClerkTestingToken> {
  const apiUrl = (opts.apiUrl ?? "https://api.clerk.com").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetchWithTimeout(
      opts.fetchImpl ?? fetch,
      `${apiUrl}/v1/testing_tokens`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.secretKey}` },
      },
      opts.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
    );
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "AbortError";
    throw new AgentTaskError(
      timedOut ? "Clerk testing token request timed out" : "Clerk testing token request failed",
      502,
    );
  }

  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AgentTaskError(
      `Clerk testing token failed (${res.status})`,
      res.status >= 400 && res.status < 500 ? res.status : 502,
    );
  }
  return parseClerkTestingTokenResponse(json);
}
