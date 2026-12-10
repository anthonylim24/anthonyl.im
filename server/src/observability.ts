import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/bun";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { secretsEqual } from "./agentTasks";

// Request ids, a one-line access log, in-memory counters, deep health checks
// and the browser error beacon. Everything here is process-local: a restart
// resets it, which is fine for a single server process.

const LATENCY_SAMPLES = 200;
const startedAt = Date.now();

type Group = "api" | "clerk" | "asset" | "page";

interface GroupStats {
  count: number;
  errors4xx: number;
  errors5xx: number;
  latencies: number[];
  next: number;
}

const groups = new Map<Group, GroupStats>();
const counters = new Map<string, number>();

export function count(name: string, by = 1): void {
  counters.set(name, (counters.get(name) ?? 0) + by);
}

function groupOf(path: string): Group {
  if (path.startsWith("/__clerk/")) return "clerk";
  if (path.startsWith("/api/")) return "api";
  if (path.startsWith("/assets/") || /\.[a-z0-9]{2,5}$/i.test(path)) return "asset";
  return "page";
}

export function recordRequest(path: string, status: number, ms: number): void {
  const group = groupOf(path);
  let stats = groups.get(group);
  if (!stats) {
    stats = { count: 0, errors4xx: 0, errors5xx: 0, latencies: [], next: 0 };
    groups.set(group, stats);
  }
  stats.count++;
  if (status >= 500) stats.errors5xx++;
  else if (status >= 400) stats.errors4xx++;
  stats.latencies[stats.next] = ms;
  stats.next = (stats.next + 1) % LATENCY_SAMPLES;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

export function metricsSnapshot() {
  const memory = process.memoryUsage();
  const requests: Record<string, unknown> = {};
  for (const [group, stats] of groups) {
    const sorted = [...stats.latencies].sort((a, b) => a - b);
    requests[group] = {
      count: stats.count,
      errors4xx: stats.errors4xx,
      errors5xx: stats.errors5xx,
      p50Ms: Math.round(percentile(sorted, 50)),
      p95Ms: Math.round(percentile(sorted, 95)),
    };
  }
  return {
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    rssMb: Math.round(memory.rss / 1048576),
    heapUsedMb: Math.round(memory.heapUsed / 1048576),
    requests,
    counters: Object.fromEntries(counters),
  };
}

/** For tests. */
export function resetMetrics(): void {
  groups.clear();
  counters.clear();
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * A request made inside the container or on a dev machine
 * (`curl localhost:3000/...`). The socket alone cannot tell: a proxy on the
 * same host also connects from 127.0.0.1. Anything that came through
 * Cloudflare or Railway's edge carries a forwarding header, so a loopback
 * peer without one is local.
 */
export function isLocalRequest(c: Context): boolean {
  if (c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for") || c.req.header("x-real-ip")) {
    return false;
  }
  try {
    return LOOPBACK.has(getConnInfo(c).remote.address ?? "");
  } catch {
    // No Bun server in the env (app.request in tests): not a socket at all.
    return false;
  }
}

/** `/health/metrics`: a local request, or `Authorization: Bearer $METRICS_TOKEN`. */
export function canReadMetrics(c: Context, token: string | undefined): boolean {
  const header = c.req.header("Authorization");
  if (token && header?.startsWith("Bearer ") && secretsEqual(token, header.slice("Bearer ".length).trim())) {
    return true;
  }
  return isLocalRequest(c);
}

/** The path arrives percent-decoded, so a %0A in it would start a log line of its own. */
const oneLine = (value: string) => value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ");

// A router decodes a path before matching it, so `/trips/%6aoin/<token>` is
// the invite page too, and a span or a browser's report carries the path as
// written: each letter is itself or its percent-encoding. The browser's copy
// is in frontend/src/lib/privacyScrub.ts.
const word = (text: string) =>
  [...text]
    .map((letter) => {
      const codes = [letter.toLowerCase(), letter.toUpperCase()].map((form) => `%${form.charCodeAt(0).toString(16)}`);
      return `(?:${letter}|${codes.join("|")})`;
    })
    .join("");
const INVITE_TOKEN = new RegExp(
  `(\\/${word("trips")}\\/${word("join")}\\/|\\/${word("trips")}\\/[^/?#\\s]+\\/${word("invites")}\\/)[^/?#\\s"'\\\\]+`,
  "gi",
);

/**
 * An invite token is a key to a trip: whoever holds one can join it. The page
 * (`/trips/join/<token>`), the join call (`/api/trips/join/<token>`) and the
 * owner's revoke (`/api/trips/<id>/invites/<token>`) carry it in the path, so
 * every path that reaches a log line goes through this first.
 */
export const redactInviteTokens = (value: string) => value.replace(INVITE_TOKEN, "$1[token]");

/** A request path as it may appear in a log line: one line, no invite token. */
export const logPath = (path: string) => oneLine(redactInviteTokens(path));

const QUIET = /^\/(assets\/|health$|favicon|icons\/|cf-fonts\/|_lens\/)/;

/** Tags each request with an id (Cloudflare's ray id when there is one),
 *  times it, and logs one line once it is answered. */
export function requestLog(log: (line: string) => void = console.log): MiddlewareHandler {
  return async (c, next) => {
    const started = performance.now();
    const id = c.req.header("cf-ray") ?? crypto.randomUUID().slice(0, 12);
    c.set("requestId" as never, id as never);
    await next();
    const ms = performance.now() - started;
    const status = c.res.status;
    c.header("X-Request-Id", id);
    recordRequest(c.req.path, status, ms);
    if (status < 400 && QUIET.test(c.req.path)) return;
    log(`${c.req.method} ${logPath(c.req.path)} ${status} ${Math.round(ms)}ms id=${id}`);
  };
}

/**
 * Hono routes thrown errors to `onError`, not to middleware around `next()`.
 * Only an `HTTPException` (ours or Hono's, such as malformed JSON) answers
 * with its own 4xx status and message. Anything else is a logged 500: an SDK
 * error's `status` and message describe its upstream call, sometimes with a
 * key in them, never this request.
 */
export function onError(error: Error, c: Context): Response {
  const id = c.get("requestId" as never) as string | undefined;
  const status = error instanceof HTTPException && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) {
    count("unhandled_errors");
    console.error(`[error] ${c.req.method} ${logPath(c.req.path)} id=${id ?? "-"}`, error);
    return c.json({ success: false, error: "Internal server error", requestId: id }, 500);
  }
  return c.json({ success: false, error: error.message, requestId: id }, status);
}

// ── Deep health ──────────────────────────────────────────────────────────

export interface HealthCheck {
  name: string;
  /** Resolves when healthy, rejects with the reason when not. */
  run: (signal: AbortSignal) => Promise<void>;
}

export interface ReadyReport {
  status: "ok" | "degraded";
  checkedAt: string;
  checks: Record<string, { ok: boolean; ms: number; error?: string }>;
}

/** Runs every check with a deadline and remembers the answer for `ttlMs`, so
 *  a monitor polling this cannot hammer the upstreams. */
export function createReadiness(checks: HealthCheck[], { ttlMs = 20_000, timeoutMs = 4_000 } = {}) {
  let cached: { at: number; report: ReadyReport } | null = null;
  let inFlight: Promise<ReadyReport> | null = null;

  const runAll = async (): Promise<ReadyReport> => {
    const results = await Promise.all(
      checks.map(async (check) => {
        const started = performance.now();
        try {
          await check.run(AbortSignal.timeout(timeoutMs));
          return [check.name, { ok: true, ms: Math.round(performance.now() - started) }] as const;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return [check.name, { ok: false, ms: Math.round(performance.now() - started), error: message.slice(0, 200) }] as const;
        }
      }),
    );
    const report: ReadyReport = {
      status: results.every(([, r]) => r.ok) ? "ok" : "degraded",
      checkedAt: new Date().toISOString(),
      checks: Object.fromEntries(results),
    };
    cached = { at: Date.now(), report };
    return report;
  };

  return async (): Promise<ReadyReport> => {
    if (cached && Date.now() - cached.at < ttlMs) return cached.report;
    inFlight ??= runAll().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

export function httpCheck(name: string, url: string, init: RequestInit = {}, doFetch: typeof fetch = fetch): HealthCheck {
  return {
    name,
    run: async (signal) => {
      const res = await doFetch(url, { ...init, signal, redirect: "manual" });
      await res.body?.cancel();
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
    },
  };
}

// ── Browser error beacon ─────────────────────────────────────────────────

const ClientEvent = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  message: z.string().max(500),
  route: z.string().max(200).optional(),
  detail: z.record(z.string().max(40), z.union([z.string().max(300), z.number(), z.boolean(), z.null()])).optional(),
});

const MAX_EVENT_CHARS = 4_000;

// A page's own address (an invite link) can be in any field the browser sends.
const printable = (value: string) => redactInviteTokens(value).replace(/[^\x20-\x7e]+/g, " ");

/** `POST /` takes one small event from the browser (an error, a stalled
 *  sign-in) and writes it to the log, so failures on networks that block
 *  third-party analytics are still visible. Nothing is stored. */
export function createTelemetryRouter(log: (line: string) => void = console.warn) {
  const router = new Hono();
  const tooLarge = (c: Context) => c.json({ error: "too_large" }, 413);
  // 4,000 characters are at most 12,000 bytes of UTF-8. Capped before the
  // read, so a huge body is refused without being held in memory first.
  router.post("/", bodyLimit({ maxSize: MAX_EVENT_CHARS * 3, onError: tooLarge }), async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_EVENT_CHARS) return tooLarge(c);
    let parsed;
    try {
      parsed = ClientEvent.safeParse(JSON.parse(text));
    } catch {
      return c.json({ error: "invalid" }, 400);
    }
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const { kind, message, route, detail } = parsed.data;
    count(`client.${kind}`);
    const ray = c.req.header("cf-ray") ?? "-";
    const country = c.req.header("cf-ipcountry") ?? "-";
    log(
      `[client] ${kind} route=${printable(route ?? "-")} ray=${ray} country=${country} ` +
        `msg=${JSON.stringify(printable(message))} detail=${printable(JSON.stringify(detail ?? {}))}`,
    );
    return c.body(null, 204);
  });
  return router;
}
