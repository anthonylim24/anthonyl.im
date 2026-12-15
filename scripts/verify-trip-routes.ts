// Opt-in smoke test. The router uses a disposable trip and real Routes API.
// Neither browser credentials nor a production database are involved.
import { createTripsRouter } from "../server/src/routes/trips"
import { createGoogleRoutes } from "../server/src/trips/conciergeTools"
import { MemoryTripStore } from "../server/src/trips/store"
import type { checkJourney } from "../server/src/trips/routeCheck"

const key = process.env.GOOGLE_MAPS_API_KEY
if (!process.argv.includes("--live") || !key) {
  console.error("Set GOOGLE_MAPS_API_KEY and pass --live to make two Google Routes requests.")
  process.exit(1)
}

const app = createTripsRouter({
  store: new MemoryTripStore(),
  verifyAuth: async token => token === "smoke" ? "smoke" : null,
  routes: createGoogleRoutes(key),
})
function post(path: string, body: object) {
  return app.request(path, {
    method: "POST", headers: { Authorization: "smoke", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

const date = new Date().toISOString().slice(0, 10)
const created = await post("/", {
  name: "New York walk", destinations: ["New York"], timezone: "America/New_York",
  startDate: date, endDate: date,
})
if (!created.ok) throw new Error("Could not create the local fixture")
const { trip } = await created.json() as { trip: { id: string; days: { id: string }[] } }

for (const mode of ["walk", "transit"] as const) {
  const response = await post("/" + trip.id + "/route-check", {
    dayId: trip.days[0]!.id, mode, from: { lat: 40.7527, lng: -73.9772 },
    to: { lat: 40.7359, lng: -73.9911 }, departAt: Date.now() + 600000,
  })
  const { route } = await response.json() as { route?: Awaited<ReturnType<typeof checkJourney>> }
  if (!response.ok || !route?.km || !route.minutes || (mode === "transit" && (!route.steps?.length || !route.reaches))) {
    console.error(mode, "did not return a usable route. HTTP", response.status)
    process.exitCode = 1
  } else {
    console.log(mode, response.status, route)
  }
}
