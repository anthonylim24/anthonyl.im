import { describe, expect, test } from "bun:test"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { gzipCompress } from "./compress"

function makeApp() {
  const app = new Hono()
  app.use("*", gzipCompress())
  app.use("*", cors({ origin: "https://anthonyl.im" }))
  app.get("/json", (c) => c.json({ items: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `Stop ${i} in Seoul` })) }))
  app.get("/small", (c) => c.json({ ok: true }))
  app.get("/sse", (c) => {
    c.header("Content-Type", "text/event-stream; charset=utf-8")
    return c.body("data: " + "a".repeat(2000) + "\n\n")
  })
  app.get("/heartbeat", () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(" \n"))
        setTimeout(() => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ ok: true, pad: "x".repeat(1000) })))
          controller.close()
        }, 40)
      },
    })
    return new Response(stream, {
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Accel-Buffering": "no" },
    })
  })
  app.get("/binary", (c) => {
    c.header("Content-Type", "image/webp")
    return c.body(new Uint8Array(2048))
  })
  app.get("/precompressed", (c) => {
    c.header("Content-Type", "application/json")
    c.header("Content-Encoding", "br")
    return c.body("x".repeat(2048))
  })
  return app
}

describe("gzipCompress", () => {
  test("compresses JSON responses over 512 bytes and preserves Vary: Origin, Accept-Encoding with CORS", async () => {
    const app = makeApp()
    const rawRes = await app.request("/json", { headers: { Origin: "https://anthonyl.im" } })
    const rawBytes = (await rawRes.arrayBuffer()).byteLength
    expect(rawRes.headers.get("Content-Encoding")).toBeNull()
    expect(rawRes.headers.get("Vary")).toContain("Accept-Encoding")
    expect(rawRes.headers.get("Vary")).toContain("Origin")

    const gzRes = await app.request("/json", {
      headers: { Origin: "https://anthonyl.im", "Accept-Encoding": "gzip, deflate, br" },
    })
    expect(gzRes.headers.get("Content-Encoding")).toBe("gzip")
    expect(gzRes.headers.get("Vary")).toContain("Accept-Encoding")
    expect(gzRes.headers.get("Vary")).toContain("Origin")
    const gzBytes = new Uint8Array(await gzRes.arrayBuffer())
    expect(gzBytes.byteLength).toBeLessThan(rawBytes * 0.3)
    const decoded = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(gzBytes))) as { items: unknown[] }
    expect(decoded.items).toHaveLength(100)
  })

  test("does not buffer X-Accel-Buffering: no streaming responses", async () => {
    const app = makeApp()
    const res = await app.request("/heartbeat", { headers: { "Accept-Encoding": "gzip" } })
    expect(res.headers.get("Content-Encoding")).toBeNull()
    const reader = res.body!.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toBe(" \n")
    await reader.cancel()
  })

  test("skips small payloads, SSE streams, binary MIME types, and already-encoded responses", async () => {
    const app = makeApp()
    const headers = { "Accept-Encoding": "gzip" }

    expect((await app.request("/small", { headers })).headers.get("Content-Encoding")).toBeNull()
    expect((await app.request("/sse", { headers })).headers.get("Content-Encoding")).toBeNull()
    expect((await app.request("/binary", { headers })).headers.get("Content-Encoding")).toBeNull()
    expect((await app.request("/precompressed", { headers })).headers.get("Content-Encoding")).toBe("br")
  })

  test("respects Accept-Encoding: gzip;q=0", async () => {
    const app = makeApp()
    const res = await app.request("/json", { headers: { "Accept-Encoding": "gzip;q=0" } })
    expect(res.headers.get("Content-Encoding")).toBeNull()
  })
})
