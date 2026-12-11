import { describe, expect, test } from "bun:test";
import { clientAddress, isCloudflareAddress } from "./clientAddress";

const SECRET = "origin-secret";
const railway = { RAILWAY_ENVIRONMENT_NAME: "production", CLOUDFLARE_ORIGIN_SECRET: SECRET };
const from = (headers: Record<string, string>, env: Record<string, string> = railway) => clientAddress(new Headers(headers), env);
/** What the anthonyl.im zone's Transform Rule adds. */
const zone = { "x-origin-auth": SECRET };

describe("isCloudflareAddress", () => {
  test("knows Cloudflare's ranges, IPv4 and IPv6, at their edges", () => {
    for (const ip of ["173.245.48.0", "173.245.63.255", "104.16.0.1", "104.27.255.255", "172.71.1.1", "162.159.255.255", "::ffff:104.16.0.1",
      "2606:4700::1", "2606:4700:ffff:ffff::1", "2a06:98c0::1", "2a06:98c7:ffff::1", "2400:CB00::1"]) {
      expect([ip, isCloudflareAddress(ip)]).toEqual([ip, true]);
    }
  });

  test("refuses neighbours and anything unreadable", () => {
    for (const ip of ["173.245.64.0", "104.28.0.0", "172.72.0.0", "162.160.0.0", "203.0.113.7", "2606:4701::1", "2a06:98c8::1",
      "2001:db8::1", "", "unknown", "104.16.0", "104.16.0.256", "1:2:3", "::1"]) {
      expect([ip, isCloudflareAddress(ip)]).toEqual([ip, false]);
    }
  });
});

// Header shapes as recorded on Railway, production and a preview, December 2026.
describe("clientAddress on Railway", () => {
  test("through Cloudflare, the visitor is the one Cloudflare names", () => {
    expect(from({ ...zone, "x-real-ip": "198.51.100.7", "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "172.71.1.1, 100.64.0.2" })).toBe("198.51.100.7");
    expect(from({ ...zone, "x-real-ip": "2001:db8::7", "cf-connecting-ip": "2001:db8::7", "x-forwarded-for": "172.71.1.1, 100.64.0.2" })).toBe("2001:db8::7");
  });

  // Another customer's zone connects from the same ranges and its Worker picks the header.
  test("through someone else's Cloudflare zone, CF-Connecting-IP is ignored", () => {
    const viaOtherZone = { "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "172.71.1.1, 100.64.0.2" };
    expect(from(viaOtherZone)).toBe("172.71.1.1");
    expect(from({ ...viaOtherZone, "x-origin-auth": "guess" })).toBe("172.71.1.1");
    expect(from({ ...viaOtherZone, "x-origin-auth": "" })).toBe("172.71.1.1");
  });

  test("without CLOUDFLARE_ORIGIN_SECRET, no request names its own visitor", () => {
    const headers = { ...zone, "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "172.71.1.1, 100.64.0.2" };
    expect(from(headers, { RAILWAY_ENVIRONMENT_NAME: "production" })).toBe("172.71.1.1");
    expect(from({ ...headers, "x-origin-auth": "" }, { RAILWAY_ENVIRONMENT_NAME: "production", CLOUDFLARE_ORIGIN_SECRET: "" })).toBe("172.71.1.1");
  });

  test("on a direct request, a typed CF-Connecting-IP is ignored", () => {
    expect(from({ "x-real-ip": "203.0.113.50", "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.50, 100.64.0.2" })).toBe("203.0.113.50");
    expect(from({ ...zone, "x-real-ip": "203.0.113.50", "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.50, 100.64.0.2" })).toBe("203.0.113.50");
  });

  test("Cloudflare without its header is Cloudflare's address", () => {
    expect(from({ "x-real-ip": "172.71.1.1", "x-forwarded-for": "172.71.1.1, 100.64.0.2" })).toBe("172.71.1.1");
  });

  test("without X-Forwarded-For, X-Real-IP is the peer, and a bare CF-Connecting-IP names no one", () => {
    expect(from({ "x-real-ip": "203.0.113.50", "cf-connecting-ip": "198.51.100.7" })).toBe("203.0.113.50");
    expect(from({ "cf-connecting-ip": "198.51.100.7" })).toBeUndefined();
    expect(from({})).toBeUndefined();
  });
});

// Off Railway, behind a proxy that appends to X-Forwarded-For (nginx's
// default): the header ends with, and X-Real-IP is, the peer that proxy saw.
describe("clientAddress behind our own proxy", () => {
  const none = {};
  const secret = { CLOUDFLARE_ORIGIN_SECRET: SECRET };
  test("through Cloudflare, the visitor is the one Cloudflare names", () => {
    expect(from({ ...zone, "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7, 172.71.1.1", "x-real-ip": "172.71.1.1" }, secret)).toBe("198.51.100.7");
  });

  test("through someone else's Cloudflare zone, CF-Connecting-IP is ignored", () => {
    const viaOtherZone = { "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7, 172.71.1.1", "x-real-ip": "172.71.1.1" };
    expect(from(viaOtherZone, secret)).toBe("172.71.1.1");
    expect(from({ ...viaOtherZone, "x-origin-auth": "guess" }, secret)).toBe("172.71.1.1");
    expect(from({ ...viaOtherZone, ...zone }, none)).toBe("172.71.1.1");
  });

  test("on a request straight to the origin, a typed CF-Connecting-IP is ignored", () => {
    expect(from({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.50", "x-real-ip": "203.0.113.50" }, none)).toBe("203.0.113.50");
    expect(from({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7, 203.0.113.50" }, none)).toBe("203.0.113.50");
    expect(from({ "cf-connecting-ip": "198.51.100.7" }, none)).toBeUndefined();
  });

  test("keeps the order that chain produced", () => {
    expect(from({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }, none)).toBe("203.0.113.9");
    expect(from({ "x-real-ip": "203.0.113.9" }, none)).toBe("203.0.113.9");
    expect(from({}, none)).toBeUndefined();
  });
});
