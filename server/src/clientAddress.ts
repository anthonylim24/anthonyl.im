// Who sent a request, as the proxies in front of this process saw it.
//
// On Railway the chain is Cloudflare → Railway's edge → Bun for anthonyl.im,
// and Railway's edge → Bun for the service's own `*.up.railway.app` address,
// which anyone can reach without Cloudflare. Railway's edge writes
// `X-Forwarded-For` itself and puts the peer that connected to it first
// (measured on production and on a preview with typed headers, December
// 2026: a typed `X-Forwarded-For` and `X-Real-IP` never arrive, a typed
// `CF-Connecting-IP` does). So `CF-Connecting-IP` is believed only when that
// peer is Cloudflare; on a direct request it is whatever the caller typed,
// and believing it gave every request its own rate-limit bucket.
//
// Anywhere else (a local run, `docker run`, a proxy of our own in front) the
// peer is the last X-Forwarded-For hop, the one the nearest proxy appended,
// and `CF-Connecting-IP` is likewise believed only from a Cloudflare peer.
//
// A Cloudflare peer alone proves nothing: every Cloudflare customer's zone
// connects from those ranges, and a Worker in one picks the
// `CF-Connecting-IP` it sends. So the header is believed only when the
// request also carries `X-Origin-Auth` equal to `CLOUDFLARE_ORIGIN_SECRET`,
// which a request header Transform Rule on the anthonyl.im zone sets
// (docs/railway.md). Without that variable no request names its own visitor.

import { secretsEqual } from "./agentTasks";

type Env = Record<string, string | undefined>;

/** Set by the anthonyl.im zone's Transform Rule; never forwarded upstream. */
export const ORIGIN_AUTH_HEADER = "x-origin-auth";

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

/** The caller's address, or undefined when no proxy named one. */
export function clientAddress(headers: Headers, env: Env = process.env): string | undefined {
  const header = (name: string) => headers.get(name)?.trim() || undefined;
  const cf = header("cf-connecting-ip");
  const hops = header("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean) ?? [];
  // Off Railway never the first X-Forwarded-For value: that hop is whatever the caller sent.
  const peer = env.RAILWAY_ENVIRONMENT_NAME ? (hops[0] ?? header("x-real-ip")) : (hops.at(-1) ?? header("x-real-ip"));
  return cf && peer && isCloudflareAddress(peer) && fromOwnZone(headers, env) ? cf : peer;
}

/** True when the request passed through the anthonyl.im zone's Transform Rule. */
function fromOwnZone(headers: Headers, env: Env): boolean {
  const provided = headers.get(ORIGIN_AUTH_HEADER)?.trim();
  return !!provided && secretsEqual(env.CLOUDFLARE_ORIGIN_SECRET?.trim() || undefined, provided);
}
