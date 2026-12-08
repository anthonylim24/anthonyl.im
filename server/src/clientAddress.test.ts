import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { isCloudflareAddress, logProxyHeaderShapes, proxyHeaderShape } from "./clientAddress";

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

describe("proxyHeaderShape", () => {
  const shape = (headers: Record<string, string>) => proxyHeaderShape(new Headers(headers));

  test("names kinds, never addresses", () => {
    const line = shape({ "x-real-ip": "172.71.1.1", "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7, 172.71.1.1", "cf-ray": "a-SJC" });
    expect(line).toBe("real=cloudflare-v4 cf=other-v4 xff=[same-as-cf-v4,cloudflare-v4] edge=no ray=yes");
    expect(line).not.toContain("198.51");
  });

  test("tells a header-derived X-Real-IP from a connection's", () => {
    expect(shape({ "x-real-ip": "198.51.100.7", "cf-connecting-ip": "198.51.100.7" })).toStartWith("real=same-as-cf-v4");
    expect(shape({ "x-real-ip": "0.0.0.0", "cf-connecting-ip": "2001:db8::1" })).toStartWith("real=other-v4-zero cf=other-v6");
    expect(shape({})).toBe("real=missing cf=missing xff=[] edge=no ray=no");
  });
});

test("logProxyHeaderShapes logs each shape once", async () => {
  const lines: string[] = [];
  const app = new Hono().use("*", logProxyHeaderShapes(2, (line) => lines.push(line))).get("*", (c) => c.text("ok"));
  for (const headers of [{}, {}, { "x-real-ip": "203.0.113.5" }, { "cf-connecting-ip": "203.0.113.5" }]) await app.request("/", { headers });
  expect(lines).toEqual(["[proxy-headers] page real=missing cf=missing xff=[] edge=no ray=no", "[proxy-headers] page real=other-v4 cf=missing xff=[] edge=no ray=no"]);
});
