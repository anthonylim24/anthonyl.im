/**
 * Capture Trips screenshots (desktop + phone, light + dark) for PR
 * descriptions and design review.
 *
 * Requires the API on :3000 and Vite on :5173 with matching
 * IG_DEV_BEARER / VITE_DEV_BEARER. Usage:
 *   node scripts/capture-trips.mjs <out-dir> [tripSlug] [dayId]
 * `tripSlug` is a trip with a few pinned days. Without one, the script makes
 * a three-day Lisbon trip through the API, shoots that, and deletes it.
 */
import { chromium, devices } from "@playwright/test"
import { mkdir } from "node:fs/promises"
import path from "node:path"

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173"
const BEARER = process.env.VITE_DEV_BEARER ?? "codex-dev-bearer"
const OUT = process.argv[2] ?? "screenshots/trips"

async function api(method, url, body) {
  const res = await fetch(`${BASE}/api/trips${url}`, {
    method,
    headers: { authorization: `Bearer ${BEARER}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
  return res.json()
}

const place = (name, lat, lng, category) => ({ name, lat, lng, category, source: "user", confidence: "high" })
let n = 0
const stop = (title, time, endTime, location) => ({
  id: `fx-${++n}`,
  kind: "place",
  title,
  ...(time ? { time, endTime } : {}),
  status: "none",
  location,
  createdBy: "user",
})

const PLAN = [
  {
    title: "Alfama and the castle",
    items: [
      stop("Castelo de S. Jorge", "09:30", "11:00", place("Castelo de S. Jorge", 38.7139, -9.1335, "castle")),
      stop("Miradouro de Santa Luzia", "11:15", "11:45", place("Miradouro de Santa Luzia", 38.7118, -9.1302, "viewpoint")),
      stop("Lunch at Time Out Market", "13:00", "14:00", place("Time Out Market", 38.7069, -9.1459, "market")),
      stop("Pastéis de Belém", undefined, undefined, place("Pastéis de Belém", 38.6975, -9.2032, "bakery")),
    ],
  },
  {
    title: "Belém",
    items: [
      stop("Jerónimos Monastery", "10:00", "11:30", place("Jerónimos Monastery", 38.6979, -9.2068, "monastery")),
      stop("Belém Tower", "12:00", "12:45", place("Belém Tower", 38.6916, -9.216, "landmark")),
    ],
  },
  { title: "Sintra", items: [stop("Pena Palace", "10:00", "13:00", place("Pena Palace", 38.7876, -9.3906, "palace"))] },
]

/** A trip with a few pinned days, made for this run. */
async function fixtureTrip() {
  const start = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const end = new Date(Date.parse(start) + (PLAN.length - 1) * 86_400_000).toISOString().slice(0, 10)
  const { trip } = await api("POST", "", {
    name: "Lisbon in the spring",
    destinations: ["Lisbon"],
    startDate: start,
    endDate: end,
    timezone: "Europe/Lisbon",
    center: { lat: 38.7223, lng: -9.1393 },
  })
  const days = trip.days.map((day, i) => ({ ...day, city: "Lisbon", title: PLAN[i].title, items: PLAN[i].items }))
  await api("PATCH", `/${trip.id}`, { days })
  console.log("trip", trip.id)
  return { id: trip.id, day: trip.days[0].id }
}

const fixture = process.argv[3] ? null : await fixtureTrip()
const TRIP = process.argv[3] ?? fixture.id
const DAY = process.argv[4] ?? fixture?.day ?? "day-1"

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })

async function page(opts) {
  const context = await browser.newContext(opts)
  const p = await context.newPage()
  return p
}

async function settle(p, ms = 1500) {
  await p.waitForLoadState("networkidle").catch(() => {})
  // The map fades in once its first frame is drawn.
  await p
    .waitForFunction(() => {
      const canvas = document.querySelector(".maplibregl-canvas")
      return !canvas || getComputedStyle(canvas.closest("[role=region]").firstElementChild).opacity === "1"
    }, null, { timeout: 30_000 })
    .catch(() => {})
  await p.waitForTimeout(ms)
}

async function shot(p, name) {
  const file = path.join(OUT, `${name}.png`)
  await p.screenshot({ path: file })
  console.log("wrote", file)
}

async function run(label, opts) {
  const p = await page(opts)
  const phone = Boolean(opts.isMobile)

  await p.goto(`${BASE}/trips`)
  await settle(p, 6000)
  await shot(p, `${label}-index`)
  if (!phone) {
    await p.locator("#trips-list-title").scrollIntoViewIfNeeded()
    await p.mouse.wheel(0, 500)
    await p.waitForTimeout(900)
    await shot(p, `${label}-index-trips`)
  }

  await p.goto(`${BASE}/trips/new`)
  await settle(p, 1200)
  await p.getByRole("combobox").first().fill("Kyoto")
  await p.getByRole("option").first().waitFor({ timeout: 8000 }).catch(() => {})
  await p.keyboard.press("Enter")
  await settle(p, 4500)
  await shot(p, `${label}-create`)

  await p.goto(`${BASE}/trips/${TRIP}`)
  await settle(p, 4000)
  await shot(p, `${label}-overview`)

  // The overview's other tabs (each a lazy panel).
  for (const tab of ["budget", "checklist", "essentials"]) {
    await p.goto(`${BASE}/trips/${TRIP}?tab=${tab}`)
    await settle(p, 2500)
    await shot(p, `${label}-${tab}`)
  }

  await p.goto(`${BASE}/trips/${TRIP}/day/${DAY}`)
  await settle(p, 4000)
  await shot(p, `${label}-day`)

  const timeline = p.getByRole("radio", { name: "Timeline" })
  if (await timeline.count()) {
    await timeline.click()
    await p.waitForTimeout(700)
    await shot(p, `${label}-timeline`)
    await p.getByRole("radio", { name: "List" }).click()
    await p.waitForTimeout(400)
  }

  const marker = p.getByRole("button", { name: /^Show .* on the map$/ }).nth(1)
  if (await marker.count()) {
    await marker.click()
    await settle(p, 5000)
    await shot(p, `${label}-place`)
    if (phone) await p.getByRole("radio", { name: "Itinerary" }).click()
    else await p.getByRole("button", { name: "Close place" }).click()
  }

  if (!phone) {
    await p.getByRole("button", { name: /Ideas for this day|Plan this day with AI/ }).click()
    await p.waitForTimeout(600)
    await shot(p, `${label}-ai`)
    await p.keyboard.press("Escape")
    await p.getByRole("button", { name: "Share", exact: true }).click()
    await p.waitForTimeout(900)
    await shot(p, `${label}-share`)
    await p.keyboard.press("Escape")
    await p.locator('[id^="item-"] button[aria-expanded]').first().click()
    await p.waitForTimeout(500)
    await shot(p, `${label}-edit`)
  }
  await p.context().close()
}

const RUNS = {
  "desktop-light": { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "light" },
  "desktop-dark": { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "dark" },
  "phone-light": { ...devices["iPhone 14"], colorScheme: "light" },
  "phone-dark": { ...devices["iPhone 14"], colorScheme: "dark" },
}
// CAPTURE_ONLY=desktop-light,phone-light limits the set.
const only = process.env.CAPTURE_ONLY?.split(",")
try {
  for (const [label, opts] of Object.entries(RUNS)) {
    if (!only || only.includes(label)) await run(label, opts)
  }
} finally {
  await browser.close()
  if (fixture) await api("DELETE", `/${fixture.id}`)
}
