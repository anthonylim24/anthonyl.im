// Groundwork for telling who sent a request on Railway, where the service
// also answers on its own `*.up.railway.app` address and `CF-Connecting-IP`
// may be typed by the caller. Before the rate limiter leans on Railway's
// `X-Real-IP`, this records what the headers actually hold in production:
// Railway's request log shows the visitor's address for requests that came
// through Cloudflare, so its "remote IP" may be read from a header, not from
// the connection. Remove `logProxyHeaderShapes` once that is known.

import type { MiddlewareHandler } from "hono";

/**
 * Cloudflare's published ranges (https://www.cloudflare.com/ips/), last
 * changed in 2021. A range missing from here makes its visitors share one
 * bucket per Cloudflare address, so add to it rather than remove.
 */
const CLOUDFLARE_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
].map(parseV4Range);

/** First 32 bits of each IPv6 range, and how many of them count. */
const CLOUDFLARE_V6: ReadonlyArray<readonly [prefix: number, bits: number]> = [
  [0x2400cb00, 32], [0x26064700, 32], [0x2803f800, 32], [0x2405b500, 32],
  [0x24058100, 32], [0x2a0698c0, 29], [0x2c0ff248, 32],
];

function parseV4Range(cidr: string): readonly [network: number, mask: number] {
  const [address, bits] = cidr.split("/");
  const mask = (0xffffffff << (32 - Number(bits))) >>> 0;
  return [(v4ToInt(address!)! & mask) >>> 0, mask];
}

function v4ToInt(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out;
}

/** The first two groups of an IPv6 address as one 32-bit number. */
function v6Head(address: string): number | null {
  const bare = address.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
  const halves = bare.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const groups = [head[0] ?? "0", head[1] ?? "0"];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return (parseInt(groups[0]!, 16) * 0x10000 + parseInt(groups[1]!, 16)) >>> 0;
}

/** True when `address` is one of Cloudflare's own. */
export function isCloudflareAddress(address: string): boolean {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  const v4 = v4ToInt(mapped ? mapped[1]! : address);
  if (v4 !== null) return CLOUDFLARE_V4.some(([network, mask]) => ((v4 & mask) >>> 0) === network);
  if (!address.includes(":")) return false;
  const head = v6Head(address);
  if (head === null) return false;
  return CLOUDFLARE_V6.some(([prefix, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return ((head & mask) >>> 0) === prefix;
  });
}

/** What kind of value an address header holds, without the address itself. */
function kind(value: string | undefined, named: Record<string, string | undefined>): string {
  if (!value) return "missing";
  const family = value.includes(":") ? "v6" : "v4";
  if (isCloudflareAddress(value)) return `cloudflare-${family}`;
  for (const [name, other] of Object.entries(named)) if (other && other === value) return `same-as-${name}-${family}`;
  return `other-${family}${/^(0\.0\.0\.0|::)$/.test(value) ? "-zero" : ""}`;
}

/** The shape of the proxy headers on one request: kinds and counts, no addresses. */
export function proxyHeaderShape(headers: Headers): string {
  const header = (name: string) => headers.get(name)?.trim() || undefined;
  const cf = header("cf-connecting-ip");
  const hops = header("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean) ?? [];
  const named = { cf, "xff-first": hops[0], "xff-last": hops.at(-1) };
  return [
    `real=${kind(header("x-real-ip"), named)}`,
    `cf=${kind(cf, {})}`,
    `xff=[${hops.map((hop) => kind(hop, { cf })).join(",")}]`,
    `edge=${header("x-railway-edge") ? "yes" : "no"}`,
    `ray=${header("cf-ray") ? "yes" : "no"}`,
  ].join(" ");
}

/**
 * Logs each distinct header shape once, for the first `limit` shapes after
 * boot. A handful of lines per deployment, and never an address.
 */
export function logProxyHeaderShapes(limit = 24, log: (line: string) => void = console.info): MiddlewareHandler {
  const seen = new Set<string>();
  return async (c, next) => {
    if (seen.size < limit) {
      const shape = `${new URL(c.req.url).pathname.startsWith("/health") ? "health" : "page"} ${proxyHeaderShape(c.req.raw.headers)}`;
      if (!seen.has(shape)) {
        seen.add(shape);
        log(`[proxy-headers] ${shape}`);
      }
    }
    await next();
  };
}
