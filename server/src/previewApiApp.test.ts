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

test("an unhandled error in the preview API is a JSON 500 that hides the cause", async () => {
  const app = createPreviewApiApp()
  app.get("/api/boom", () => {
    throw new Error("supabase key sk_live_123 rejected")
  })
  const res = await app.request("/api/boom")
  expect(res.status).toBe(500)
  expect(res.headers.get("content-type")).toContain("application/json")
  const body = (await res.json()) as { error: string }
  expect(body.error).toBe("Internal server error")
  expect(JSON.stringify(body)).not.toContain("sk_live_123")
})
