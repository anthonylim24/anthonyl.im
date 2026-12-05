import { expect, test } from "bun:test"
import { createPreviewApiApp } from "./previewApiApp"

test("preview API app exposes health and does not serve SPA HTML", async () => {
  const app = createPreviewApiApp()
  const health = await app.request("/health")
  expect(health.status).toBe(200)
  const body = (await health.json()) as { status: string; previewApi: boolean }
  expect(body.status).toBe("ok")
  expect(body.previewApi).toBe(true)

  const missing = await app.request("/trips")
  expect(missing.status).toBe(404)
})

test("the preview mounts every API route production does, but the agent session", async () => {
  process.env.IG_WORKER_ENABLED ||= "false"
  process.env.TRIPS_REVIEW_WORKER ||= "false"
  const production = (await import("../app")).default
  const api = (app: { routes: Array<{ method: string; path: string }> }) =>
    [...new Set(app.routes.filter((r) => r.path.startsWith("/api") && !r.path.startsWith("/api/agent")).map((r) => `${r.method} ${r.path}`))].sort()
  expect(api(createPreviewApiApp())).toEqual(api(production))
})

test("an API path the preview does not serve is a JSON 404", async () => {
  const res = await createPreviewApiApp().request("/api/nope")
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: "not_found" })
})

test("the preview takes browser error reports", async () => {
  const res = await createPreviewApiApp().request("/api/telemetry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "not json",
  })
  expect(res.status).toBe(400)
})

test("an unhandled error in the preview API is a JSON 500 that hides the cause", async () => {
  const app = createPreviewApiApp()
  app.get("/boom", () => {
    throw new Error("supabase key sk_live_123 rejected")
  })
  const res = await app.request("/boom")
  expect(res.status).toBe(500)
  expect(res.headers.get("content-type")).toContain("application/json")
  const body = (await res.json()) as { error: string }
  expect(body.error).toBe("Internal server error")
  expect(JSON.stringify(body)).not.toContain("sk_live_123")
})
