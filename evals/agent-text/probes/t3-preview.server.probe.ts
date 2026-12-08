// Hidden probe for task T3 (deployment info), the preview half. Copied to
// server/src/ at grading time as __probe_preview.test.ts. Its own process.
import { expect, test } from "bun:test"

process.env.RAILWAY_ENVIRONMENT_NAME = "anthonyl.im-pr-7"
process.env.CLERK_SECRET_KEY = "sk_test_probe"
process.env.IG_WORKER_ENABLED = "false"
process.env.TRIPS_REVIEW_WORKER = "false"
process.env.IG_DEV_BEARER = "probe-bearer"
for (const name of ["SUPABASE_URL", "VITE_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[name]
globalThis.fetch = (() => Promise.reject(new Error("probe: no network"))) as unknown as typeof fetch

const loadApp = async () => (await import("../app")).default

test("V1 with no Supabase configured, /health says so", async () => {
  const app = await loadApp()
  const body = (await (await app.request("/health")).json()) as Record<string, unknown>
  expect(body.database).toBe("unconfigured")
  expect(body.preview).toBe(true)
})

test("V2 /api/whoami reports a preview on the development Clerk instance", async () => {
  const app = await loadApp()
  const res = await app.request("/api/whoami", { headers: { Authorization: "Bearer probe-bearer" } })
  expect(res.status).toBe(200)
  const body = (await res.json()) as Record<string, unknown>
  expect(body.clerk).toBe("development")
  expect(body.preview).toBe(true)
})
