import { createHash } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";

interface RateLimitOpts {
  windowMs: number;
  max: number;
  keyPrefix: string;
  /** Override the bucket key. Default is the client's network (`clientKey`). */
  key?: (c: Context) => string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export type RateLimitConsume =
  | { ok: true }
  | { ok: false; retryAfter: number };

/**
 * Memory bound. One bucket is ~100 bytes, so the cap is about 1 MB on a 1 GB
 * droplet. Past it the oldest bucket is evicted, which forgets one caller's
 * count rather than letting a flood of fresh keys grow the map without limit.
 */
export const MAX_BUCKETS = 10_000;
/** Expired buckets are swept at most this often, never on every request. */
const SWEEP_INTERVAL_MS = 30_000;

const store = new Map<string, Bucket>();
let nextSweepAt = 0;

function sweep(now: number) {
  if (now >= nextSweepAt) {
    nextSweepAt = now + SWEEP_INTERVAL_MS;
    for (const [k, v] of store) {
      if (v.resetAt < now) store.delete(k);
    }
  }
  // Map iteration is insertion order, and a bucket is re-inserted when its
  // window resets, so the first key is the stalest.
  while (store.size >= MAX_BUCKETS) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

/**
 * Spend `cost` from the caller's budget for this window, all or nothing: a
 * refusal spends none of it, so a smaller request can still fit afterwards.
 */
export function consumeRateLimit(
  key: string,
  opts: { windowMs: number; max: number },
  cost = 1,
): RateLimitConsume {
  const now = Date.now();

  let bucket = store.get(key);
  if (!bucket || bucket.resetAt < now) {
    if (bucket) store.delete(key);
    sweep(now);
    bucket = { count: 0, resetAt: now + opts.windowMs };
    store.set(key, bucket);
  }

  if (bucket.count + cost > opts.max) {
    return { ok: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  bucket.count += cost;
  return { ok: true };
}

/** Test seam: bucket count and a clean slate. */
export const rateLimitStore = {
  size: () => store.size,
  clear: () => {
    store.clear();
    nextSweepAt = 0;
  },
};

/**
 * The caller's address as our own proxies saw it. Production is
 * Cloudflare → nginx → Bun: Cloudflare sets `CF-Connecting-IP` (a client
 * cannot override it) and appends the peer to `X-Forwarded-For`; nginx
 * appends the peer it saw (`$proxy_add_x_forwarded_for`) and sets
 * `X-Real-IP`. Never use the first X-Forwarded-For value — that hop is
 * whatever the caller sent.
 */
export function trustedProxyClientAddress(c: Context): string {
  const cf = c.req.header("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }
  const realIp = c.req.header("x-real-ip")?.trim();
  return realIp || "unknown";
}

/**
 * The bucket an address belongs to. An IPv4 address is its own. An IPv6
 * address is its /64: one subscriber is handed a whole /64 and can use a
 * fresh address per request. An IPv4-mapped address (`::ffff:a.b.c.d`) is
 * its IPv4 address; anything unreadable stays as it is.
 */
export function addressBucket(address: string): string {
  if (!address.includes(":")) return address;
  const bare = address.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(bare);
  if (mapped) return mapped[1]!;
  const halves = bare.split("::");
  if (halves.length > 2) return address;
  const words = (half: string | undefined) => (half ? half.split(":") : []);
  const head = words(halves[0]);
  const tail = words(halves[1]);
  const missing = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (missing < 0) return address;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return address;
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

/** The caller's bucket: their address as our proxies saw it, IPv6 cut to its /64. */
export function clientKey(c: Context): string {
  return addressBucket(trustedProxyClientAddress(c));
}

/**
 * The signed-in user when an auth middleware ran first (`c.get("userId")`),
 * else the client's network. Users behind one NAT or office IP then get a
 * bucket each.
 */
export function userOrClientKey(c: Context): string {
  const userId = c.get("userId" as never) as string | undefined;
  return userId ? `user:${userId}` : `ip:${clientKey(c)}`;
}

export function hashedIdentityKey(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 32);
}

/**
 * `RATE_LIMITS=off` turns every limiter off on a local or e2e stack, where
 * one dev user drives many tests at once. Production ignores it.
 */
export function rateLimitsOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RATE_LIMITS === "off" && env.NODE_ENV !== "production";
}

export function createRateLimit(opts: RateLimitOpts): MiddlewareHandler {
  const { windowMs, max, keyPrefix, key: keyFn = clientKey } = opts;
  if (rateLimitsOff()) return (_c, next) => next();

  return async (c, next) => {
    // Idempotency guard: skip if this prefix was already counted for this request
    const guardKey = `rateLimited:${keyPrefix}`;
    if (c.get(guardKey as never)) {
      return next();
    }
    c.set(guardKey as never, true);

    const consumed = consumeRateLimit(`${keyPrefix}:${keyFn(c)}`, { windowMs, max });

    if (!consumed.ok) {
      c.header("Retry-After", String(consumed.retryAfter));
      return c.json({ error: "rate_limited" }, 429);
    }

    return next();
  };
}
