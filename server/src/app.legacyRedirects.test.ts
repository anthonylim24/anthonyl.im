import { expect, test } from "bun:test"

// A bookmark to an old address is a full page load, so the server answers it
// before the app's own redirects (AppRoutes.tsx) ever run.
async function loadApp() {
  process.env.IG_WORKER_ENABLED ||= "false"
  process.env.TRIPS_REVIEW_WORKER ||= "false"
  return (await import("../app")).default
}

// The Korea dossier and its seeded trip are gone; an installed copy of the
// old Korea app still starts at /trips/korea-2026.
test.each([
  "/korea",
  "/korea/",
  "/korea/places",
  "/korea/ingest",
  "/korea/day/day-2",
  "/korea/day/a%0d%0aSet-Cookie:x=1",
  "/korea/day/%E0%A4%A",
  "/korea/anything-else",
  "/trips/korea-2026",
  "/trips/korea-2026/",
  "/trips/korea-2026/day/day-3",
  "/trips/korea-2026/day/a%0d%0aSet-Cookie:x=1",
  "/trips/korea-2026?ingest=1",
])("%s redirects to /trips", async (from) => {
  const app = await loadApp()
  const res = await app.request(from)
  expect(res.status).toBe(301)
  expect(res.headers.get("location")).toBe("/trips")
  expect(res.headers.get("set-cookie")).toBeNull()
})

test.each(["/trips/korea-2026-2", "/trips/korea-2027", "/koreatown"])("%s is not a legacy address", async (path) => {
  const app = await loadApp()
  const res = await app.request(path)
  expect(res.status).not.toBe(301)
  expect(res.headers.get("location")).toBeNull()
})

test("/chatbot redirects to /", async () => {
  const app = await loadApp()
  const res = await app.request("/chatbot")
  expect(res.status).toBe(301)
  expect(res.headers.get("location")).toBe("/")
})
