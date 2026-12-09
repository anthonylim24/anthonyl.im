import { expect, test } from "bun:test"
import { existsSync } from "fs"
import { resolve } from "path"

// The real `server/app.ts` graph: headers, retired routes, the metrics gate.

async function loadApp() {
  process.env.IG_WORKER_ENABLED ||= "false"
  return (await import("../app")).default
}

// The shell tests need a built frontend: skipped when dist is absent, except
// where REQUIRE_FRONTEND_DIST is set (CI's build job, right after the build).
const built = existsSync(resolve(import.meta.dir, "../../frontend/dist/index.html"))
if (!built && process.env.REQUIRE_FRONTEND_DIST) throw new Error("frontend/dist/index.html is missing: run `bun run build` in frontend/ first")

/** A stand-in for the Bun server `Bun.serve` passes as the env. */
const peer = (address: string) => ({ requestIP: () => ({ address, family: "IPv4", port: 50000 }) })

test("every response carries the security headers", async () => {
  const app = await loadApp()
  const res = await app.request("/health")
  expect(res.status).toBe(200)
  expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000")
  expect(res.headers.get("x-content-type-options")).toBe("nosniff")
  expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin")
  expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'self'")
  // Hono defaults that would break Clerk's popup or cross-origin images stay off.
  expect(res.headers.get("cross-origin-opener-policy")).toBeNull()
  expect(res.headers.get("cross-origin-resource-policy")).toBeNull()
})

test("off Railway nothing is a preview: no noindex header, no preview fields", async () => {
  const app = await loadApp()
  const res = await app.request("/health")
  expect(res.headers.get("x-robots-tag")).toBeNull()
  const body = (await res.json()) as Record<string, unknown>
  expect(body.preview).toBeUndefined()
  expect(body.clerk).toBeUndefined()
})

test("the retired Korea and entity endpoints are JSON 404s, not the SPA shell", async () => {
  const app = await loadApp()
  for (const [method, path] of [
    ["GET", "/api/korea"],
    ["GET", "/api/korea/reservations"],
    ["GET", "/api/korea/days"],
    ["GET", "/api/korea/day/1"],
    ["GET", "/api/korea/day/1/places"],
    ["GET", "/api/korea/dongs"],
    ["GET", "/api/korea/entities"],
    ["POST", "/api/korea/chat"],
    ["POST", "/api/entity/about"],
    ["GET", "/api/entity/about/_stats"],
    ["POST", "/api/korea/places/from-instagram"],
    ["GET", "/api/korea/places/from-instagram/jobs"],
  ] as const) {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: method === "POST" ? "{}" : undefined })
    expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 404`)
    expect(res.headers.get("content-type")).toContain("application/json")
  }
})

test("a public file that is not there is a 404, built or not", async () => {
  const app = await loadApp()
  const res = await app.request("/og-nope.jpg")
  expect(res.status).toBe(404)
})

test("/health stays public; /health/metrics needs a local shell or the token", async () => {
  const app = await loadApp()
  expect((await app.request("/health")).status).toBe(200)

  // Through Cloudflare (or no socket at all): refused.
  expect((await app.request("/health/metrics")).status).toBe(403)
  expect(
    (await app.request("/health/metrics", { headers: { "cf-connecting-ip": "203.0.113.1" } }, peer("127.0.0.1"))).status,
  ).toBe(403)
  // A local proxy connects from loopback too, but carries forwarding headers.
  expect(
    (await app.request("/health/metrics", { headers: { "x-forwarded-for": "203.0.113.1" } }, peer("127.0.0.1"))).status,
  ).toBe(403)
  expect((await app.request("/health/metrics", {}, peer("203.0.113.9"))).status).toBe(403)

  // curl inside the container.
  const local = await app.request("/health/metrics", {}, peer("127.0.0.1"))
  expect(local.status).toBe(200)
  expect(local.headers.get("cache-control")).toBe("no-store")
  expect(await local.json()).toHaveProperty("requests")
})

test.skipIf(!built)("$-patterns in the path are not expanded into the shell", async () => {
  const app = await loadApp()
  const res = await app.request("/trips/$&$'x")
  const html = await res.text()
  expect(res.status).toBe(200)
  expect(html.match(/<\/head>/g)?.length).toBe(1)
  expect(html).toContain("/trips/$&amp;$&#39;x")
})

// Deploys poll /health; a version that waits on Supabase, Clerk or any other
// service takes the site down with that service. Dependencies belong in
// /health/ready.
test("/health answers from memory: no outbound request, even while every fetch hangs", async () => {
  const app = await loadApp()
  const realFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (() => {
    calls++
    return new Promise<Response>(() => {})
  }) as unknown as typeof fetch
  try {
    for (let i = 0; i < 5; i++) {
      const res = await Promise.race([
        app.request("/health"),
        new Promise<null>((done) => setTimeout(() => done(null), 1000)),
      ])
      expect(res?.status).toBe(200)
    }
    expect(calls).toBe(0)
  } finally {
    globalThis.fetch = realFetch
  }
})

// Hono 5 rewrote wildcard matching (`*` at the end of a segment). The chat
// page posts to the bare `/api/invoke`, which only `/api/invoke/*` covers:
// it must still get the SSE headers and its own 20-a-minute bucket.
test("the bare /api/invoke the chat page posts to gets the stream headers and its rate limit", async () => {
  const app = await loadApp()
  const post = () =>
    app.request("/api/invoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
  const first = await post()
  expect(first.status).toBe(400)
  expect(first.headers.get("cache-control")).toBe("no-cache")
  expect(first.headers.get("x-accel-buffering")).toBe("no")
  for (let i = 1; i < 20; i++) expect((await post()).status).toBe(400)
  const limited = await post()
  expect(limited.status).toBe(429)
  expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
})

test("the wildcard routes match what they did on Hono 4", async () => {
  const app = await loadApp()
  // The JSON 404 (`/api/*`) covers the bare prefix and any depth, never the SPA shell.
  for (const path of ["/api", "/api/", "/api/nope", "/api/a/b/c"]) {
    const res = await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    expect(`${path} ${res.status} ${res.headers.get("content-type")}`).toBe(`${path} 404 application/json`)
  }
  // The trips router's own `*` middleware answers its bare path (auth first).
  expect((await app.request("/api/trips")).status).toBe(401)
  expect((await app.request("/api/trips/abc")).status).toBe(401)
  // A missing hashed asset under `/assets/*` is a plain 404, not the SPA shell.
  const asset = await app.request("/assets/nope-123.js")
  expect(asset.status).toBe(404)
  expect(asset.headers.get("content-type")).not.toContain("text/html")
})

test.skipIf(!built)("the catch-all GET answers the root and any depth with the shell", async () => {
  const app = await loadApp()
  for (const path of ["/", "/trips", "/trips/abc/day/2", "/breathwork"]) {
    const res = await app.request(path)
    expect(`${path} ${res.status}`).toBe(`${path} 200`)
    expect(res.headers.get("content-type")).toContain("text/html")
  }
})
