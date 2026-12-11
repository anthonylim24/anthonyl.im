import { afterAll, beforeAll, test, expect, describe } from "bun:test";
import { Hono } from "hono";
import {
  MAX_BUCKETS,
  addressBucket,
  consumeRateLimit,
  createRateLimit,
  rateLimitStore,
  rateLimitsOff,
  trustedProxyClientAddress,
  userOrClientKey,
} from "./rateLimit";

const ORIGIN_SECRET = "origin-secret";
const savedOriginSecret = process.env.CLOUDFLARE_ORIGIN_SECRET;
beforeAll(() => {
  process.env.CLOUDFLARE_ORIGIN_SECRET = ORIGIN_SECRET;
});
afterAll(() => {
  if (savedOriginSecret === undefined) delete process.env.CLOUDFLARE_ORIGIN_SECRET;
  else process.env.CLOUDFLARE_ORIGIN_SECRET = savedOriginSecret;
});

/** A visitor's request as it arrives through the anthonyl.im zone, whose edge is the peer. */
const viaCloudflare = (ip: string) => ({ "cf-connecting-ip": ip, "x-forwarded-for": "172.71.1.1", "x-origin-auth": ORIGIN_SECRET });

function makeApp(max: number, windowMs = 60_000) {
  const app = new Hono();
  app.use("/*", createRateLimit({ windowMs, max, keyPrefix: "test" }));
  app.get("/", (c) => c.json({ ok: true }));
  return app;
}

describe("createRateLimit", () => {
  test("requests under the limit return 200", async () => {
    const app = makeApp(3);
    for (let i = 0; i < 3; i++) {
      const res = await app.request("/", {
        headers: { "x-forwarded-for": `10.0.0.1` },
      });
      expect(res.status).toBe(200);
    }
  });

  test("request N+1 within window returns 429 with Retry-After", async () => {
    const app = makeApp(2);
    for (let i = 0; i < 2; i++) {
      await app.request("/", { headers: { "x-forwarded-for": "10.0.0.2" } });
    }
    const res = await app.request("/", {
      headers: { "x-forwarded-for": "10.0.0.2" },
    });
    expect(res.status).toBe(429);
    const body = await res.json() as { error: string };
    expect(body.error).toBe("rate_limited");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  test("different x-forwarded-for values get independent buckets", async () => {
    const app = makeApp(1);
    await app.request("/", { headers: { "x-forwarded-for": "10.1.1.1" } });
    const blocked = await app.request("/", {
      headers: { "x-forwarded-for": "10.1.1.1" },
    });
    expect(blocked.status).toBe(429);

    const allowed = await app.request("/", {
      headers: { "x-forwarded-for": "10.1.1.2" },
    });
    expect(allowed.status).toBe(200);
  });

  test("trustedProxyClientAddress uses the last X-Forwarded-For hop", async () => {
    const app = new Hono();
    app.use(
      "/*",
      createRateLimit({
        windowMs: 60_000,
        max: 1,
        keyPrefix: "trusted-xff",
        key: trustedProxyClientAddress,
      }),
    );
    app.get("/", (c) => c.json({ ok: true }));

    const first = await app.request("/", {
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.10" },
    });
    expect(first.status).toBe(200);

    const rotatedClient = await app.request("/", {
      headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.10" },
    });
    expect(rotatedClient.status).toBe(429);

    const otherPeer = await app.request("/", {
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.11" },
    });
    expect(otherPeer.status).toBe(200);
  });

  test("the default key ignores a spoofed first X-Forwarded-For hop", async () => {
    const app = makeApp(1);
    await app.request("/", { headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.50" } });
    const spoofed = await app.request("/", { headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.50" } });
    expect(spoofed.status).toBe(429);
  });

  test("CF-Connecting-IP wins over X-Forwarded-For", async () => {
    const app = makeApp(1);
    await app.request("/", { headers: viaCloudflare("198.51.100.7") });
    const sameClient = await app.request("/", {
      headers: { ...viaCloudflare("198.51.100.7"), "x-forwarded-for": "172.71.1.2" },
    });
    expect(sameClient.status).toBe(429);
  });

  test("a fresh CF-Connecting-IP per request from another Cloudflare zone gets no fresh bucket", async () => {
    const app = makeApp(1);
    const otherZone = (ip: string) => ({ "cf-connecting-ip": ip, "x-forwarded-for": "172.71.1.3" });
    expect((await app.request("/", { headers: otherZone("198.51.100.20") })).status).toBe(200);
    expect((await app.request("/", { headers: otherZone("198.51.100.21") })).status).toBe(429);
    expect((await app.request("/", { headers: { ...otherZone("198.51.100.22"), "x-origin-auth": "guess" } })).status).toBe(429);
  });

  test("userOrClientKey buckets signed-in users separately behind one address", async () => {
    const app = new Hono();
    app.use("/*", async (c, next) => {
      const user = c.req.header("x-test-user");
      if (user) c.set("userId" as never, user as never);
      await next();
    });
    app.use("/*", createRateLimit({ windowMs: 60_000, max: 1, keyPrefix: "per-user", key: userOrClientKey }));
    app.get("/", (c) => c.json({ ok: true }));
    const ip = viaCloudflare("203.0.113.99");
    expect((await app.request("/", { headers: { ...ip, "x-test-user": "u1" } })).status).toBe(200);
    expect((await app.request("/", { headers: { ...ip, "x-test-user": "u1" } })).status).toBe(429);
    expect((await app.request("/", { headers: { ...ip, "x-test-user": "u2" } })).status).toBe(200);
    expect((await app.request("/", { headers: ip })).status).toBe(200);
    expect((await app.request("/", { headers: ip })).status).toBe(429);
  });
});

describe("IPv6 callers", () => {
  test("one /64 is one bucket, however many addresses it rotates through", async () => {
    rateLimitStore.clear();
    const app = makeApp(20);
    let allowed = 0;
    for (let i = 0; i < 200; i++) {
      const res = await app.request("/", { headers: viaCloudflare(`2001:db8:abcd:12::${i.toString(16)}`) });
      if (res.status === 200) allowed++;
    }
    expect(allowed).toBe(20);
    expect(rateLimitStore.size()).toBe(1);
    const neighbour = await app.request("/", { headers: viaCloudflare("2001:db8:abcd:13::1") });
    expect(neighbour.status).toBe(200);
  });

  test("a signed-out caller is keyed by its /64 too", async () => {
    const app = new Hono();
    app.use("/*", createRateLimit({ windowMs: 60_000, max: 1, keyPrefix: "per-user-v6", key: userOrClientKey }));
    app.get("/", (c) => c.json({ ok: true }));
    expect((await app.request("/", { headers: viaCloudflare("2001:db8:1:2::a") })).status).toBe(200);
    expect((await app.request("/", { headers: viaCloudflare("2001:db8:1:2:ffff::b") })).status).toBe(429);
  });

  test("addressBucket reads every way of writing one address", () => {
    const bucket = "2001:db8:abcd:12::/64";
    expect(addressBucket("2001:db8:abcd:12::1")).toBe(bucket);
    expect(addressBucket("2001:0DB8:ABCD:0012:0000:0000:0000:00ff")).toBe(bucket);
    expect(addressBucket("[2001:db8:abcd:12:1:2:3:4]")).toBe(bucket);
    expect(addressBucket("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(addressBucket("::1")).toBe("0:0:0:0::/64");
    expect(addressBucket("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(addressBucket("192.0.2.1")).toBe("192.0.2.1");
    for (const odd of ["unknown", "2001:db8::1::2", "2001:db8:zz::1", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7:8::9"]) expect(addressBucket(odd)).toBe(odd);
  });
});

describe("RATE_LIMITS=off", () => {
  test("is honoured only outside production", () => {
    expect(rateLimitsOff({ RATE_LIMITS: "off", NODE_ENV: "development" })).toBe(true);
    expect(rateLimitsOff({ RATE_LIMITS: "off" })).toBe(true);
    expect(rateLimitsOff({ RATE_LIMITS: "off", NODE_ENV: "production" })).toBe(false);
    expect(rateLimitsOff({ NODE_ENV: "development" })).toBe(false);
  });

  test("lets every request through a limiter made while it is set", async () => {
    const before = process.env.RATE_LIMITS;
    process.env.RATE_LIMITS = "off";
    try {
      const app = makeApp(1);
      for (let i = 0; i < 3; i++) {
        const res = await app.request("/", { headers: { "x-forwarded-for": "10.0.0.9" } });
        expect(res.status).toBe(200);
      }
    } finally {
      if (before === undefined) delete process.env.RATE_LIMITS;
      else process.env.RATE_LIMITS = before;
    }
  });
});

describe("consumeRateLimit store", () => {
  test("never grows past MAX_BUCKETS", () => {
    rateLimitStore.clear();
    for (let i = 0; i < MAX_BUCKETS + 500; i++) {
      consumeRateLimit(`flood:${i}`, { windowMs: 60_000, max: 5 });
    }
    expect(rateLimitStore.size()).toBeLessThanOrEqual(MAX_BUCKETS);
    // The newest caller is still counted.
    expect(consumeRateLimit(`flood:${MAX_BUCKETS + 499}`, { windowMs: 60_000, max: 1 }).ok).toBe(false);
    rateLimitStore.clear();
  });
});
