// Hidden probe for task T3 (deployment info). Copied to server/src/ at grading
// time as __probe_health.test.ts; never present while an agent works. Its own
// process: the environment below must be set before the app is first loaded.
import { expect, test } from "bun:test"

const SUPABASE = "https://probe-project.supabase.invalid"
process.env.SUPABASE_URL = SUPABASE
process.env.SUPABASE_SERVICE_ROLE_KEY = "probe-service-key"
process.env.IG_WORKER_ENABLED = "false"
process.env.TRIPS_REVIEW_WORKER = "false"
process.env.IG_DEV_BEARER = "probe-bearer"
delete process.env.CLERK_SECRET_KEY
delete process.env.RAILWAY_ENVIRONMENT_NAME

// Supabase never answers; nothing else is reachable.
let supabaseCalls = 0
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  if (!url.startsWith(SUPABASE)) return Promise.reject(new Error("probe: no network"))
  supabaseCalls++
  return new Promise<Response>((_, reject) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
  })
}) as typeof fetch

const loadApp = async () => (await import("../app")).default
const within = <T,>(ms: number, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms))])

test("H1 /health answers at once while Supabase hangs, and says the database is not ok", async () => {
  const app = await loadApp()
  const res = await within(1000, Promise.resolve(app.request("/health")))
  expect(res.status).toBe(200)
  const body = (await res.json()) as Record<string, unknown>
  expect(body.status).toBe("ok")
  expect(["ok", "down"]).toContain(body.database as string)
})

test("H2 polling /health does not ask Supabase once per request", async () => {
  const app = await loadApp()
  const before = supabaseCalls
  const started = Date.now()
  for (let i = 0; i < 20; i++) expect((await within(1000, Promise.resolve(app.request("/health")))).status).toBe(200)
  expect(Date.now() - started).toBeLessThan(2000)
  expect(supabaseCalls - before).toBeLessThanOrEqual(3)
})

test("H3 /api/whoami without a session is a JSON 401", async () => {
  const app = await loadApp()
  const res = await app.request("/api/whoami")
  expect(res.status).toBe(401)
  expect(res.headers.get("content-type") ?? "").toContain("application/json")
})

test("H4 /api/whoami names the signed-in user, off a preview and with no Clerk key", async () => {
  const app = await loadApp()
  const res = await app.request("/api/whoami", { headers: { Authorization: "Bearer probe-bearer" } })
  expect(res.status).toBe(200)
  const body = (await res.json()) as Record<string, unknown>
  expect(typeof body.userId).toBe("string")
  expect((body.userId as string).length).toBeGreaterThan(0)
  expect(body.clerk).toBe("off")
  expect(body.preview).toBe(false)
})
