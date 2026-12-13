import type { MiddlewareHandler } from 'hono';
import { createPublicKey } from 'node:crypto';
import { verifyToken as clerkVerify } from '@clerk/backend';
import { decodeJwt } from '@clerk/backend/jwt';
import { secretsEqual } from '../agentTasks';
import { isPreviewEnvironment, railwayPublicHost } from '../railwayEnv';

type SigningKey = JsonWebKey & { kid: string };

const CLERK_JWKS_URL = 'https://api.clerk.com/v1/jwks';

async function fetchClerkJwks(url: string, secretKey?: string, signal = AbortSignal.timeout(5_000)): Promise<SigningKey[]> {
  const res = await fetch(url, {
    headers: secretKey ? { Authorization: `Bearer ${secretKey}` } : undefined,
    redirect: 'error',
    signal,
  });
  if (!res.ok) throw new Error(`Clerk JWKS answered ${res.status}`);
  return ((await res.json()) as { keys: SigningKey[] }).keys;
}

function signingPems(keys: SigningKey[]) {
  if (!Array.isArray(keys)) throw new Error('Invalid Clerk signing keys');
  const pems = new Map<string, string>();
  for (const key of keys) {
    if (!key.kid) throw new Error('Clerk signing key has no ID');
    const publicKey = createPublicKey({ key, format: 'jwk' });
    pems.set(key.kid, publicKey.export({ type: 'spki', format: 'pem' }) as string);
  }
  return pems;
}

// Readiness must exercise the same key source and parsing as sign-in.
export async function checkPreviewClerkKeys(
  signal: AbortSignal,
  { clerkSecretKey, clerkPreviewJwksUrl }: { clerkSecretKey?: string; clerkPreviewJwksUrl?: string },
) {
  const url = clerkSecretKey ? CLERK_JWKS_URL : clerkPreviewJwksUrl;
  if (!url) throw new Error('Missing Clerk configuration');
  const keys = await fetchClerkJwks(url, clerkSecretKey, signal);
  if (!signingPems(keys).size) throw new Error('Clerk returned no signing keys');
}

// @clerk/backend empties its key cache every 5 minutes when it verifies with
// secretKey, and the next request waits on api.clerk.com. Here keys refresh in
// the background instead, so a request waits only for a key id not seen yet.
// Fetches are spaced by `missCooldownMs` whether they worked or not: while
// api.clerk.com is down, a request with an unknown key id fails at once
// instead of each one waiting up to 5 s on its own fetch. Requests that arrive
// during a fetch wait on that one.
export function createClerkVerifier(
  fetchJwks: () => Promise<SigningKey[]>,
  {
    missCooldownMs = 10_000,
    refreshAfterMs = 5 * 60_000,
    now = Date.now,
    env = process.env,
  }: {
    missCooldownMs?: number;
    refreshAfterMs?: number;
    now?: () => number;
    env?: Record<string, string | undefined>;
  } = {},
) {
  // Both preview projects use one Clerk instance. Only trust a session
  // issued for this deployment's own origin, supplied by Railway.
  const preview = isPreviewEnvironment(env);
  const host = railwayPublicHost(env);
  const authorizedParties = preview && host ? [`https://${host}`] : undefined;
  let pems = new Map<string, string>();
  let fetchedAt = -Infinity;
  let triedAt = -Infinity;
  let fetching: Promise<void> | null = null;

  function refresh(): Promise<void> {
    if (fetching) return fetching;
    triedAt = now();
    fetching = fetchJwks()
      .then((keys) => {
        pems = signingPems(keys);
        fetchedAt = now();
      })
      .finally(() => { fetching = null; });
    return fetching;
  }

  async function pemFor(kid: string): Promise<string> {
    const cooled = now() - triedAt >= missCooldownMs;
    if (pems.has(kid)) {
      const lastFailed = triedAt > fetchedAt;
      if (now() - fetchedAt >= refreshAfterMs && (cooled || !lastFailed) && !fetching) {
        refresh().catch((err) => console.warn('[auth] Clerk key refresh failed:', err instanceof Error ? err.message : err));
      }
    } else if (fetching || cooled) {
      await refresh();
    }
    const pem = pems.get(kid);
    if (!pem) throw new Error(`no Clerk signing key with id ${kid}`);
    return pem;
  }

  return async (token: string): Promise<{ sub: string }> => {
    if (preview && !authorizedParties) throw new Error('Missing Railway preview domain');
    const { kid } = decodeJwt(token).header;
    const payload = await clerkVerify(token, { jwtKey: await pemFor(kid), authorizedParties });
    return { sub: payload.sub };
  };
}

const verifiers = new Map<string, (token: string) => Promise<{ sub: string }>>();

function clerkVerifierFor(secretKey: string | undefined) {
  if (!secretKey) return async (): Promise<{ sub: string }> => { throw new Error('CLERK_SECRET_KEY is not set'); };
  let verify = verifiers.get(secretKey);
  if (!verify) {
    verify = createClerkVerifier(() => fetchClerkJwks(CLERK_JWKS_URL, secretKey));
    verifiers.set(secretKey, verify);
  }
  return verify;
}

export function createPreviewClerkVerifier(jwksUrl: string) {
  return createClerkVerifier(() => fetchClerkJwks(jwksUrl));
}

export interface ClerkAuthDeps {
  verifyToken?: (token: string) => Promise<{ sub: string }>;
  secretKey?: string;
  // If set, a request bearing exactly one of these strings is accepted.
  // Accepts an array so local dev can honor both the server's explicit
  // IG_DEV_BEARER and the frontend build's VITE_DEV_BEARER when they differ.
  devBearer?: string | string[];
  devUserId?: string;       // userId to set when devBearer matches; defaults to 'dev-user'
}

const DEV_USER_ID_RE = /^dev-[a-zA-Z0-9_-]{1,60}$/;

function matchesDevBearer(token: string, devBearer: string | string[] | undefined): boolean {
  if (!devBearer) return false;
  // Constant-time, and every candidate is compared, so timing reveals neither
  // the bearer nor which of several matched.
  const candidates = Array.isArray(devBearer) ? devBearer : [devBearer];
  return candidates.reduce((matched, candidate) => secretsEqual(candidate, token) || matched, false);
}

/**
 * Resolves a local dev bearer to a userId, or null when it does not match.
 * Accepts `<devBearer>` (maps to `devUserId`) and `<devBearer>:<userId>`
 * (multi-user local/E2E testing). Inert in production and on Railway because
 * `resolveDevBearers()` returns undefined there.
 */
function resolveDevBearerUser(token: string, deps: Pick<ClerkAuthDeps, 'devBearer' | 'devUserId'>): string | null {
  if (!deps.devBearer) return null;
  if (matchesDevBearer(token, deps.devBearer)) {
    return deps.devUserId ?? 'dev-user';
  }
  const sep = token.indexOf(':');
  if (sep <= 0) return null;
  const prefix = token.slice(0, sep);
  const userId = token.slice(sep + 1);
  if (!DEV_USER_ID_RE.test(userId)) return null;
  return matchesDevBearer(prefix, deps.devBearer) ? userId : null;
}

export function createClerkAuth(deps: ClerkAuthDeps = {}): MiddlewareHandler {
  const verify = deps.verifyToken ?? clerkVerifierFor(deps.secretKey);
  return async (c, next) => {
    const header = c.req.header('Authorization');
    if (!header?.startsWith('Bearer ')) {
      return c.json({ error: 'missing or malformed Authorization header' }, 401);
    }
    const token = header.slice('Bearer '.length).trim();
    const devUser = resolveDevBearerUser(token, deps);
    if (devUser) {
      c.set('userId' as never, devUser as never);
      await next();
      return;
    }
    try {
      const { sub } = await verify(token);
      c.set('userId' as never, sub as never);
      await next();
    } catch {
      return c.json({ error: 'invalid token' }, 401);
    }
  };
}

/**
 * Optional auth helper: verifies a Bearer token when present but does NOT
 * reject the request when missing. Returns the userId (sub) or null.
 *
 * Used by routes that serve public data but can augment the response with
 * user-specific data when the caller is authenticated.
 */
export async function verifyClerkOptional(
  authHeader: string | undefined,
  deps: ClerkAuthDeps = {},
): Promise<string | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  const devUser = resolveDevBearerUser(token, deps);
  if (devUser) {
    return devUser;
  }
  try {
    const verify = deps.verifyToken ?? clerkVerifierFor(deps.secretKey);
    const { sub } = await verify(token);
    return sub;
  } catch {
    return null;
  }
}
