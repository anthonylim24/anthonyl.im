// Concierge scorecard: replays whole answers through `streamTripChat` with a
// scripted model and fake Places, Routes and weather, then grades what the
// traveller would get (dates, bookings, hours, sources, routes, proposals,
// fallbacks) and where the time went. Deterministic, so it gates CI: it
// checks orchestration, not live model accuracy.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { Hono } from "hono"
import { streamTripChat, resetForecastCache, type ConciergeTiming, type StreamTripChatArgs } from "./chat"
import { createGooglePlacesSearch, createGoogleRoutes, resetConciergeLookupCache, type RawPlace, type RouteSummary } from "./conciergeTools"
import type { ItineraryItem, Trip } from "./types"

const dates = ["2030-05-10", "2030-05-11", "2030-05-12"]
const flight: ItineraryItem = {
  id: "flight", kind: "reservation", title: "Flight home", time: "18:30", status: "booked", createdBy: "user",
  reservation: { type: "flight", status: "confirmed", confirmation: "TP1234" },
}
const museum: ItineraryItem = {
  id: "museum", kind: "place", title: "Tile Museum", time: "10:00", status: "none", createdBy: "user",
  location: { name: "Tile Museum", source: "user", lat: 38.725, lng: -9.114 },
}
const castle: ItineraryItem = {
  id: "castle", kind: "place", title: "São Jorge Castle", time: "15:00", status: "none", createdBy: "user",
  location: { name: "São Jorge Castle", source: "user", lat: 38.7139, lng: -9.1335 },
}
const trip: Trip = {
  id: "eval", ownerId: "traveller", name: "Lisbon weekend", destinations: ["Lisbon"],
  startDate: dates[0]!, endDate: dates[2]!, timezone: "Europe/Lisbon", status: "draft", tags: [],
  collaborators: [], createdAt: "2030-01-01", updatedAt: "2030-01-01",
  days: dates.map((date, i) => ({ id: `d-${i + 1}`, date, city: "Lisbon", items: i === 1 ? [museum, castle] : i === 2 ? [flight] : [] })),
}
// Saturday 2030-05-11, 12:00 in Lisbon (UTC+1).
const SATURDAY_NOON = new Date("2030-05-11T11:00:00Z")

const everyDay = (open: number, close: number) =>
  Array.from({ length: 7 }, (_, day) => ({ open: { day, hour: open, minute: 0 }, close: { day, hour: close, minute: 0 } }))
const place = (id: string, name: string, lat: number, lng: number, open: number, close: number): RawPlace => ({
  id, displayName: { text: name }, formattedAddress: `${name}, Lisbon`, location: { latitude: lat, longitude: lng },
  rating: 4.6, userRatingCount: 900, primaryType: "restaurant", businessStatus: "OPERATIONAL",
  regularOpeningHours: { periods: everyDay(open, close) },
})
const ramiro = place("p-ramiro", "Cervejaria Ramiro", 38.7206, -9.1356, 12, 23)
const pasteis = place("p-pasteis", "Pastelaria Aloma", 38.7243, -9.1172, 8, 20)

type Round = { parts?: object[]; grounding?: object; usage?: object; finishReason?: string; status?: number; delayMs?: number }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A model that answers each streamed round from the script, and the
 *  follow-up chips call after `followupsMs`. */
function scriptedModel(rounds: Round[], followupsMs = 0) {
  const requests: Array<Record<string, any>> = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.includes(":generateContent")) {
      await sleep(followupsMs)
      return Response.json({ candidates: [{ content: { parts: [{ text: '["Is it open late?"]' }] } }] })
    }
    requests.push(JSON.parse(String(init?.body)))
    // A failing last round keeps failing, so transient retries see it again.
    const round = rounds.length > 1 || !rounds[0]?.status ? rounds.shift() : rounds[0]
    if (!round) throw new Error("Unexpected model round")
    if (round.delayMs) await sleep(round.delayMs)
    if (round.status && round.status !== 200) return new Response("fixture error", { status: round.status })
    const chunk = {
      modelVersion: "fixture-model",
      candidates: [{ content: { parts: round.parts ?? [] }, ...(round.finishReason ? { finishReason: round.finishReason } : {}), ...(round.grounding ? { groundingMetadata: round.grounding } : {}) }],
      ...(round.usage ? { usageMetadata: round.usage } : {}),
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { "Content-Type": "text/event-stream" } })
  }) as typeof fetch
  return { fetchImpl, requests }
}
const call = (name: string, args: object, id = `${name}-1`) => ({ functionCall: { id, name, args } })
const say = (text: string) => ({ text })

/** One answer, end to end: the SSE payloads, the timing, and what the model was sent. */
async function ask(rounds: Round[], args: Partial<StreamTripChatArgs> & { followupsMs?: number } = {}) {
  const { fetchImpl, requests } = scriptedModel(rounds, args.followupsMs)
  let timing: ConciergeTiming | undefined
  const before = JSON.stringify(trip)
  const app = new Hono()
  app.post("/", (c) =>
    streamTripChat(c, {
      trip, prompt: "Where should we eat?", messages: [], fetchImpl, searchPlaces: null, routes: null, fetchWeather: null,
      now: SATURDAY_NOON, onTiming: (t) => (timing = t), ...args,
    }),
  )
  const body = await (await app.request("/", { method: "POST" })).text()
  const events = body
    .split("\n")
    .filter((line) => line.startsWith("data: ") && line !== "data: " && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(6)) as unknown)
  const text = events.filter((e): e is string => typeof e === "string").join("")
  const find = <K extends string>(key: K) => events.find((e): e is Record<K, any> => typeof e === "object" && e !== null && key in e)?.[key]
  // What each function call got back, in the order the model sent them.
  const toolAnswers = requests.flatMap((r) =>
    (r.contents.at(-1)?.parts ?? []).flatMap((p: any) => (p.functionResponse ? [p.functionResponse] : [])),
  )
  return { events, text, find, timing: timing!, requests, toolAnswers, system: String(requests[0]?.systemInstruction?.parts?.[0]?.text ?? ""), unchanged: JSON.stringify(trip) === before }
}

const fakePlaces = (results: RawPlace[], delayMs = 0) => {
  const queries: string[] = []
  return {
    queries,
    search: async ({ query }: { query: string }) => {
      queries.push(query)
      await sleep(delayMs)
      return results
    },
  }
}
const fakeRoutes = (delayMs = 0) => {
  const asked: Array<{ mode: string; departAt?: Date | null; timeZone?: string }> = []
  return {
    asked,
    routes: async (a: { mode: "walk" | "transit" | "drive"; departAt?: Date | null; timeZone?: string }): Promise<RouteSummary> => {
      asked.push(a)
      await sleep(delayMs)
      return a.mode === "transit"
        ? { mode: "transit", minutes: 18, km: 3.1, steps: ["Metro Green line → Baixa-Chiado (3 stops, 7 min)"], departs: "19:04", arrives: "19:22" }
        : { mode: a.mode, minutes: a.mode === "walk" ? 34 : 9, km: 2.6 }
    },
  }
}

const savedKey = process.env.GEMINI_API_KEY
beforeEach(() => {
  process.env.GEMINI_API_KEY = "fixture-not-a-real-key"
  resetForecastCache()
  resetConciergeLookupCache()
})
afterEach(() => {
  if (savedKey == null) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = savedKey
})

function scorecard() {
  const scores: Record<string, { passed: number; total: number }> = {}
  const failures: string[] = []
  const grade = (fixture: string, metric: string, actual: unknown, expected: unknown) => {
    const score = (scores[metric] ??= { passed: 0, total: 0 })
    score.total++
    try {
      expect(actual).toEqual(expected)
      score.passed++
    } catch (err) {
      failures.push(`${fixture} / ${metric}: ${String(err)}`)
    }
  }
  return { scores, failures, grade }
}

test("Concierge offline scorecard: dates, bookings, hours, sources, routes, proposals and fallbacks", async () => {
  const { scores, failures, grade } = scorecard()

  {
    // 23:30 UTC on Saturday is already Sunday 00:30 in Lisbon.
    const r = await ask([{ parts: [say("Your flight home is at 18:30 today.")] }], { now: new Date("2030-05-11T23:30:00Z"), prompt: "When is my flight?" })
    grade("after midnight", "dates", r.system.includes("Sunday 2030-05-12, 00:30"), true)
    grade("after midnight", "fixed bookings", ["Flight home", "18:30", "TP1234"].every((s) => r.system.includes(s)), true)
  }

  {
    const places = fakePlaces([pasteis, ramiro])
    const r = await ask(
      [
        { parts: [call("find_places", { query: "dinner", nearItemId: castle.id, dayId: "d-2", time: "21:00" })] },
        { parts: [say("**Cervejaria Ramiro** is open until 23:00 and a short ride from the castle.")] },
      ],
      { searchPlaces: places.search },
    )
    const found = r.toolAnswers[0]?.response as { places: Array<{ name: string; hours?: string; openAt?: string }>; day?: string }
    grade("dinner at 21:00", "hours", found.places.map(({ name, hours, openAt }) => ({ name, hours, openAt })), [
      { name: "Pastelaria Aloma", hours: "Saturday: 08:00–20:00", openAt: "21:00: CLOSED" },
      { name: "Cervejaria Ramiro", hours: "Saturday: 12:00–23:00", openAt: "21:00: open" },
    ])
    grade("dinner at 21:00", "dates", found.day, "Saturday 2030-05-11")
    // A card for the venue the reply names, not the one it passed over.
    grade("dinner at 21:00", "cards match the reply", (r.find("places") ?? []).map((p: { name: string }) => p.name), ["Cervejaria Ramiro"])
  }

  {
    const r = await ask(
      [
        {
          parts: [say("The castle is open until 21:00 in May, per the official site.")],
          grounding: { groundingChunks: [{ web: { uri: "https://castelodesaojorge.pt/en/hours", title: "Castelo de São Jorge: hours" } }, { web: { uri: "javascript:alert(1)", title: "bad" } }] },
        },
      ],
      { prompt: "Until when is the castle open?" },
    )
    grade("hours from search", "citations", r.find("sources"), [{ kind: "web", title: "Castelo de São Jorge: hours", uri: "https://castelodesaojorge.pt/en/hours" }])
  }

  {
    const routes = fakeRoutes()
    const r = await ask(
      [
        { parts: [call("get_directions", { from: museum.id, to: castle.id, dayId: "d-2", departTime: "19:00" })] },
        { parts: [say("Take the Green line: leave at 19:04, there by 19:22.")] },
      ],
      { routes: routes.routes, prompt: "How do we get from the museum to the castle at 7pm?" },
    )
    const route = r.toolAnswers[0]?.response as Record<string, any>
    grade("museum to castle at 19:00", "route and time", {
      departing: route.departing, firstDeparture: route.publicTransport?.firstDeparture,
      // 19:00 in Lisbon in May is 18:00 UTC, asked in the trip's zone.
      departAt: routes.asked.find((a) => a.mode === "transit")?.departAt?.toISOString(), zone: routes.asked[0]?.timeZone,
    }, { departing: "Saturday 19:00", firstDeparture: "19:04", departAt: "2030-05-11T18:00:00.000Z", zone: "Europe/Lisbon" })
    grade("museum to castle at 19:00", "citations", (r.find("sources") ?? []).map((s: { kind: string; uri: string; title: string }) => `${s.kind}: ${s.title} ${new URL(s.uri).searchParams.get("travelmode")}`), ["maps: Tile Museum to São Jorge Castle transit"])
    // The model knows the link is shown, so it never claims there is none.
    grade("museum to castle at 19:00", "citations", /shown under your reply/.test(String(route.link)), true)
  }

  {
    // Asked to walk, with a tram on offer: the link opens the walk.
    const routes = fakeRoutes()
    const r = await ask(
      [
        { parts: [call("get_directions", { from: museum.id, to: castle.id, dayId: "d-2", departTime: "19:00", mode: "walk" })] },
        { parts: [say("It is a 34-minute walk, mostly uphill.")] },
      ],
      { routes: routes.routes, prompt: "Can we walk from the museum to the castle at 7pm?" },
    )
    grade("walk asked", "route and time", (r.find("sources") ?? []).map((s: { uri: string }) => new URL(s.uri).searchParams.get("travelmode")), ["walking"])
  }

  {
    // The tool does the clock arithmetic against the planned start, so a
    // 15:04 arrival is never called a fit for a 15:00 stop.
    const r = await ask(
      [
        { parts: [call("get_directions", { from: museum.id, to: castle.id, dayId: "d-2", departTime: "14:30" })] },
        { parts: [say("Walking gets you there at 15:04, four minutes late: leave by 14:26 or take a taxi.")] },
      ],
      { routes: fakeRoutes().routes, prompt: "Do we make the castle on time if we walk at 14:30?" },
    )
    const vs = (r.toolAnswers[0]?.response as Record<string, any>).arrivalVsPlan
    grade("arrival against the plan", "route and time", { walk: vs?.walk, taxi: vs?.taxiOrRideHail }, {
      walk: "15:04, 4 min after the 15:00 start: late",
      taxi: "14:39 if the car is there at 14:30: on time only if pickup takes 21 min or less",
    })
  }

  {
    // Three legs in one round: only the links that are shown are announced.
    const routes = fakeRoutes()
    const legs = [[museum.id, castle.id], [castle.id, museum.id], [museum.id, castle.id]]
    const r = await ask(
      [{ parts: legs.map(([from, to]) => call("get_directions", { from, to, dayId: "d-2", departTime: "19:00" })) }, { parts: [say("Three short hops.")] }],
      { routes: routes.routes, prompt: "How do we get around on Saturday?" },
    )
    const announced = r.toolAnswers.filter((a: any) => /shown under your reply/.test(String(a.response?.link))).length
    grade("three legs", "citations", { announced, shown: (r.find("sources") ?? []).length }, { announced: 2, shown: 2 })
  }

  {
    const r = await ask(
      [
        { parts: [call("propose_changes", { summary: "Later flight", changes: [{ op: "set_time", itemId: flight.id, dayId: "d-3", time: "21:00" }] })] },
        { parts: [say("The card moves the flight to 21:00 in your plan. Change the booking with the airline too.")] },
      ],
      { prompt: "Our flight moved to 9pm, update it" },
    )
    const answer = r.toolAnswers[0]?.response as { shown: number; bookings?: string }
    grade("retimed flight", "fixed bookings", { shown: answer.shown, warned: /booking/.test(answer.bookings ?? "") && /provider/.test(answer.bookings ?? "") }, { shown: 1, warned: true })
    grade("retimed flight", "proposal honesty", { unchanged: r.unchanged, card: r.find("proposal")?.changes?.[0]?.op }, { unchanged: true, card: "set_time" })
  }

  {
    const r = await ask([
      { parts: [call("propose_changes", { summary: "Reshuffle", changes: [{ op: "move", itemId: museum.id, toDayId: "d-9" }, { op: "remove", itemId: "ghost" }, { op: "set_time", itemId: castle.id, time: "16:00" }] })] },
      { parts: [say("The card moves the castle to 16:00 if you apply it.")] },
    ], { prompt: "Shuffle Saturday" })
    const answer = r.toolAnswers[0]?.response as { shown: number; rejected?: string[]; bookings?: string }
    grade("reshuffle", "proposal scope", { shown: answer.shown, rejected: answer.rejected?.length, bookings: answer.bookings }, { shown: 1, rejected: 2, bookings: undefined })
    grade("reshuffle", "proposal honesty", r.unchanged, true)
  }

  {
    // No Places key on the server: the model is told, and the meta says so.
    const r = await ask([{ parts: [say("Cervejaria Ramiro is a classic; I could not check its hours on Maps.")] }])
    grade("no places key", "fallback honesty", { told: r.system.includes("hours were not checked on Maps"), tools: r.find("meta")?.tools }, { told: true, tools: ["search", "changes"] })
  }

  {
    const places = { search: async () => { throw new Error("places 503") } }
    const r = await ask(
      [{ parts: [call("find_places", { query: "dinner", nearItemId: castle.id })] }, { parts: [say("I could not check Maps live just now.")] }],
      { searchPlaces: places.search },
    )
    grade("places down", "fallback honesty", (r.toolAnswers[0]?.response as { error?: string }).error, "Google Maps did not answer. Say you could not check live.")
  }

  {
    const r = await ask([{ status: 500 }])
    grade("model down", "fallback honesty", { error: typeof r.find("error") === "string", text: r.text }, { error: true, text: "" })
  }

  {
    // A key that cannot mix Search with functions steps down, and says what it kept.
    const r = await ask([{ status: 400 }, { parts: [say("Try Cervejaria Ramiro.")] }])
    grade("search refused", "fallback honesty", { tools: r.find("meta")?.tools, rung: r.timing.toolset, searchSent: JSON.stringify(r.requests[1]?.tools ?? []).includes("googleSearch") }, { tools: ["changes"], rung: 1, searchSent: false })
  }

  {
    const r = await ask([{ parts: [say("Start with the castle, then dinner at")], finishReason: "MAX_TOKENS" }])
    grade("cut off", "fallback honesty", r.text.endsWith("Ask me to continue.*"), true)
  }

  console.log("[trips-concierge-eval]", JSON.stringify(scores))
  expect(failures).toEqual([])
})

test("Concierge latency scorecard: first answer, tool rounds, chips, lookups and prompt caching", async () => {
  const { scores, failures, grade } = scorecard()
  const ms: Record<string, number | null> = {}

  {
    // A cold, slow forecast never holds the first answer for long.
    const slowWeather = async () => {
      await sleep(3_000)
      return []
    }
    const r = await ask([{ parts: [say("Cervejaria Ramiro.")] }], { fetchWeather: slowWeather })
    ms.coldForecastFirstToken = r.timing.firstTokenMs
    grade("slow forecast", "first answer not held by weather", (r.timing.firstTokenMs ?? Infinity) < 1_000, true)
  }

  {
    // Three lookups in one round run together: the round costs the slowest, not the sum.
    const places = fakePlaces([ramiro, pasteis], 200)
    const r = await ask(
      [
        { parts: [
          call("find_places", { query: "dinner", nearItemId: castle.id }, "a"),
          call("find_places", { query: "coffee", nearItemId: museum.id }, "b"),
          call("find_places", { query: "pharmacy", nearItemId: museum.id }, "c"),
        ] },
        { parts: [say("**Cervejaria Ramiro** for dinner.")] },
      ],
      { searchPlaces: places.search },
    )
    ms.threeLookupsTools = r.timing.rounds[0]?.toolsMs ?? null
    grade("three lookups", "lookups run together", { calls: places.queries.length, parallel: (r.timing.rounds[0]?.toolsMs ?? Infinity) < 500 }, { calls: 3, parallel: true })
    // The traveller sees a status line before the lookups finish.
    grade("three lookups", "status before tools", (r.timing.firstEventMs ?? Infinity) < (r.timing.firstTokenMs ?? 0), true)
  }

  {
    // The answer is complete before the follow-up chips are generated.
    const r = await ask([{ parts: [say("**Cervejaria Ramiro** for seafood tonight, ten minutes by taxi from the castle.")] }], { followupsMs: 400 })
    const order = r.events.map((e) => (typeof e === "object" && e && "followups" in e ? "chips" : typeof e === "object" && e && "status" in e && (e as any).status.kind === "done" ? "done" : null)).filter(Boolean)
    ms.answerBeforeChips = r.timing.answerMs
    grade("slow chips", "answer before chips", { order, early: (r.timing.answerMs ?? Infinity) + 300 < r.timing.totalMs }, { order: ["done", "chips"], early: true })
  }

  {
    // Proposing alone needs no second round to acknowledge the card.
    const r = await ask([{ parts: [say("The card moves the castle to 16:00."), call("propose_changes", { summary: "Later castle", changes: [{ op: "set_time", itemId: castle.id, time: "16:00" }] })] }])
    grade("proposal only", "model rounds", r.requests.length, 1)
  }

  {
    // A card that retimes a booking always gets the round that warns about it,
    // even when the reply was already streaming.
    const r = await ask([
      { parts: [say("The card moves the flight to 21:00."), call("propose_changes", { summary: "Later flight", changes: [{ op: "set_time", itemId: flight.id, dayId: "d-3", time: "21:00" }] })] },
      { parts: [say(" Change the booking with the airline too.")] },
    ], { prompt: "Our flight moved to 9pm" })
    grade("booked proposal with text", "model rounds", { rounds: r.requests.length, warned: /provider/.test(String((r.toolAnswers[0]?.response as any)?.bookings)) }, { rounds: 2, warned: true })
  }

  {
    // Usage is recorded per round, so production logs show what the prompt cache saved.
    const r = await ask([{ parts: [say("Cervejaria Ramiro.")], usage: { promptTokenCount: 9000, cachedContentTokenCount: 6000 } }])
    grade("usage", "token accounting", { in: r.timing.rounds[0]?.promptTokens, cached: r.timing.rounds[0]?.cachedTokens }, { in: 9000, cached: 6000 })
  }

  {
    // Two turns a few minutes apart send the same instruction up to NOW,
    // which comes last, so the provider can reuse the cached prefix.
    const first = await ask([{ parts: [say("A.")] }], { now: SATURDAY_NOON })
    const later = await ask([{ parts: [say("B.")] }], { now: new Date(SATURDAY_NOON.getTime() + 7 * 60_000) })
    const prefix = (s: string) => s.slice(0, s.lastIndexOf("\nNOW\n"))
    const shared = prefix(first.system)
    ms.stablePrefixShare = Math.round((shared.length / first.system.length) * 100)
    grade("two turns", "stable prompt prefix", { same: shared === prefix(later.system), differs: first.system !== later.system, share: shared.length / first.system.length > 0.85 }, { same: true, differs: true, share: true })
  }

  {
    // Places and routes answers are reused within their window: a repeat costs no request.
    let placesCalls = 0
    let routesCalls = 0
    const fetchImpl = (async (url: string) => {
      if (url.includes("places.googleapis.com")) {
        placesCalls++
        return Response.json({ places: [ramiro] })
      }
      routesCalls++
      return Response.json({ routes: [{ duration: "600s", distanceMeters: 800 }] })
    }) as typeof fetch
    const search = createGooglePlacesSearch("fixture", fetchImpl)
    const routes = createGoogleRoutes("fixture", fetchImpl)
    const center = { lat: 38.7139, lng: -9.1335 }
    await search({ query: "Dinner", center })
    await search({ query: "dinner ", center })
    await search({ query: "dinner", center: { lat: 38.75, lng: -9.1 } })
    const leg = { from: center, to: { lat: 38.725, lng: -9.114 }, mode: "walk" as const }
    await routes(leg)
    await routes(leg)
    // Timetables are reused only for the exact departure, and never for "now".
    const later = new Date(Date.now() + 86_400_000)
    await routes({ ...leg, mode: "transit", departAt: later })
    await routes({ ...leg, mode: "transit", departAt: later })
    await routes({ ...leg, mode: "transit", departAt: new Date(later.getTime() + 120_000) })
    await routes({ ...leg, mode: "transit" })
    await routes({ ...leg, mode: "transit" })
    // Door to door: the walk after the last ride counts toward the arrival.
    resetConciergeLookupCache()
    const ride = (async () =>
      Response.json({
        routes: [{
          duration: "1500s", distanceMeters: 3000,
          legs: [{ steps: [
            { travelMode: "WALK", staticDuration: "180s" },
            { travelMode: "TRANSIT", staticDuration: "600s", transitDetails: { stopDetails: { departureTime: "2030-05-11T13:40:00Z", arrivalTime: "2030-05-11T13:55:00Z" }, transitLine: { nameShort: "28E", vehicle: { type: "TRAM" } } } },
            { travelMode: "WALK", staticDuration: "720s" },
          ] }],
        }],
      })) as unknown as typeof fetch
    const train = await createGoogleRoutes("fixture", ride)({ ...leg, mode: "transit", departAt: later, timeZone: "Europe/Lisbon" })
    grade("last walk counted", "route and time", { arrives: train?.arrives, reaches: train?.reaches }, { arrives: "14:55", reaches: "15:07" })
    grade("repeat lookups", "lookup cache", { placesCalls, routesCalls }, { placesCalls: 2, routesCalls: 5 })
  }

  console.log("[trips-concierge-latency]", JSON.stringify({ scores, ms }))
  expect(failures).toEqual([])
})

test("the concierge resolves duplicate searches once and replies to both tool ids", async () => {
  const places = fakePlaces([ramiro])
  const args = { query: "dinner", nearItemId: castle.id }
  const r = await ask([
    { parts: [call("find_places", args, "a"), call("find_places", args, "b")] },
    { parts: [say("Cervejaria Ramiro.")] },
  ], { searchPlaces: places.search })
  expect(places.queries).toHaveLength(1)
  expect(r.toolAnswers.map(answer => answer.id)).toEqual(["a", "b"])
  expect(r.toolAnswers[0]?.response).toEqual(r.toolAnswers[1]?.response)
})

test("shared Maps results are still checked at each requested time", async () => {
  const places = fakePlaces([pasteis])
  const args = { query: "pastry", nearItemId: castle.id, dayId: "d-2" }
  const r = await ask([
    { parts: [call("find_places", { ...args, time: "18:00" }, "a"), call("find_places", { ...args, time: "21:00" }, "b")] },
    { parts: [say("Try the earlier time.")] },
  ], { searchPlaces: places.search })
  expect(places.queries).toHaveLength(1)
  expect(r.toolAnswers.map(answer => answer.response.places[0].openAt)).toEqual(["18:00: open", "21:00: CLOSED"])
})
