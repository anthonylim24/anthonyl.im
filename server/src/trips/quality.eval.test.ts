import { expect, test } from "bun:test"
import { Hono } from "hono"
import { enhanceTrip, generateItinerary, type LlmCall } from "./ai"
import { streamTripChat } from "./chat"
import { createDaySuggester, DAY_ITEM_LIMIT } from "./suggestDays"
import type { ItineraryItem, Trip } from "./types"

const dates = ["2030-05-10", "2030-05-11", "2030-05-12"]
const fixed: ItineraryItem = {
  id: "flight", kind: "reservation", title: "Flight home", time: "18:30", status: "booked", createdBy: "user",
  reservation: { type: "flight", status: "confirmed" },
}
const museum: ItineraryItem = {
  id: "museum", kind: "place", title: "Tile Museum", time: "10:00", status: "none", createdBy: "user",
  location: { name: "Tile Museum", source: "user", lat: 38.725, lng: -9.114 },
}
const trip: Trip = {
  id: "eval", ownerId: "traveller", name: "Lisbon weekend", destinations: ["Lisbon"],
  startDate: dates[0]!, endDate: dates[2]!, timezone: "Europe/Lisbon", status: "draft", tags: [],
  collaborators: [], createdAt: "2030-01-01", updatedAt: "2030-01-01",
  days: dates.map((date, i) => ({ id: `d-${i + 1}`, date, city: "Lisbon", items: i === 1 ? [museum] : i === 2 ? [fixed] : [] })),
}
const stop = (title: string) => ({ kind: "place", title, location: { name: title, lat: 38.718, lng: -9.14 } })
const draftDay = (date: string, ...titles: string[]) => ({ date, items: titles.map(stop) })
const fixtureModel = (...replies: string[]) => {
  const prompts: string[] = []
  const llm: LlmCall = async ({ user }) => {
    const reply = replies[prompts.length]
    prompts.push(user)
    if (reply == null) throw new Error("Unexpected fixture model call")
    return reply
  }
  return { llm, prompts }
}

const draftCases = [
  {
    id: "bounded draft preserves booking",
    replies: [JSON.stringify({ days: [
      draftDay("2031-11-01", "Belém Tower", "Jerónimos Monastery"),
      draftDay(dates[1]!, "Tile Museum", "Graça Viewpoint"),
      draftDay(dates[2]!, "Estrela Basilica"),
      draftDay("2031-11-04", "Outside the trip"),
    ] })],
    stops: [["Belém Tower", "Jerónimos Monastery"], ["Tile Museum", "Graça Viewpoint"], ["Estrela Basilica", "Flight home"]],
    incomplete: [], calls: 1,
  },
  {
    id: "truncation repaired without inventing a day",
    replies: [
      `{"days":[${JSON.stringify(draftDay(dates[0]!, "Belém Tower", "Jerónimos Monastery"))},{"items":[{"title":"Cut off`,
      // The retry asks for only the two thin days.
      JSON.stringify({ days: [draftDay(dates[1]!, "Tile Museum", "Graça Viewpoint"), draftDay(dates[2]!)] }),
    ],
    stops: [["Belém Tower", "Jerónimos Monastery"], ["Tile Museum", "Graça Viewpoint"], ["Flight home"]],
    incomplete: [3], calls: 2,
  },
  {
    id: "deduplication does not disguise a thin draft",
    replies: [JSON.stringify({ days: [
      draftDay(dates[0]!, "Belém Tower", "Jerónimos Monastery"),
      draftDay(dates[1]!, "Belém Tower", "Graça Viewpoint"),
      draftDay(dates[2]!, "Estrela Basilica"),
    ] })],
    stops: [["Belém Tower", "Jerónimos Monastery"], ["Graça Viewpoint"], ["Estrela Basilica", "Flight home"]],
    incomplete: [2], calls: 1,
  },
]

const suggestion = (kind: string, title: string, extra: object) => ({ kind, title, detail: "", ...extra })
const add = (dayId: string, title: string) => suggestion("add", title, { dayId, proposedItem: stop(title) })
const reviewCases = [
  {
    id: "rejects nonexistent days and fixed booking changes",
    scope: "trip" as const,
    offered: [
      add("d-1", "Belém Tower"), add("ghost", "Missing day"),
      suggestion("edit", "Retime flight", { dayId: "d-3", itemId: fixed.id, proposedChanges: { time: "12:00" } }),
      suggestion("remove", "Remove flight", { dayId: "d-3", itemId: fixed.id }),
      suggestion("move", "Move flight", { dayId: "d-3", itemId: fixed.id, toDayId: "d-1" }),
      suggestion("swap_days", "Swap flight day", { dayId: "d-1", toDayId: "d-3" }),
    ],
    shown: ["Belém Tower"], outcome: "added_places",
  },
  {
    id: "does not silently redirect a valid out-of-scope day",
    scope: "day" as const, dayId: "d-1",
    offered: [add("d-2", "Wrong day"), add("d-1", "Belém Tower")],
    shown: ["Belém Tower"], outcome: "added_places",
  },
  {
    id: "does not claim a rejected addition succeeded",
    scope: "trip" as const,
    offered: [add("ghost", "Wrong day")], shown: [], outcome: "no_adds_possible",
  },
]

const idea = { title: "Azulejo workshop", location: { name: "Workshop", lat: 38.726, lng: -9.114 } }
const suggestTrip = {
  ...trip,
  days: [trip.days[0]!, trip.days[1]!, {
    ...trip.days[2]!, items: Array.from({ length: DAY_ITEM_LIMIT }, (_, i) => ({ ...museum, id: `full-${i}` })),
  }],
}
const dayCases = [
  { id: "keeps only eligible, unique picks", keys: ["d1", "d3", "ghost", "d2", "d2"], source: "ai" },
  { id: "labels distance fallback honestly", keys: ["d1", "d3", "ghost"], source: "nearby" },
]

async function conciergeReplay() {
  const changes = [
    { op: "set_time", itemId: museum.id, dayId: "d-2", time: "11:30" },
    { op: "set_time", itemId: museum.id, dayId: "d-1", time: "09:00" },
    { op: "move", itemId: museum.id, toDayId: "ghost" },
    { op: "add", dayId: "ghost", name: "Made-up venue" },
    { op: "remove", itemId: "ghost" },
  ]
  let calls = 0
  let answer: { shown: number; rejected: string[]; note: string } | undefined
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls++
    if (url.includes(":generateContent")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: '["What is near the museum?"]' }] } }] })
    }
    if (calls === 2) {
      const request = JSON.parse(String(init?.body))
      answer = request.contents.at(-1).parts[0].functionResponse.response
    }
    const parts = calls === 1
      ? [{ functionCall: { id: "fixture-call", name: "propose_changes", args: { summary: "Move the museum later", changes } } }]
      : [{ text: "The card moves the museum to 11:30 if you apply it." }]
    return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts } }] })}\n\n`,
      { headers: { "Content-Type": "text/event-stream" } })
  }) as typeof fetch
  const modelKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = "fixture-not-a-real-key"
  try {
    const app = new Hono()
    const before = structuredClone(trip)
    app.post("/", (c) => streamTripChat(c, {
      trip, dayId: "d-2", prompt: "Move the museum later", messages: [], fetchImpl,
      searchPlaces: null, routes: null, fetchWeather: null, now: new Date("2030-05-11T12:00:00Z"),
    }))
    const response = await app.request("/", { method: "POST" })
    const body = await response.text()
    const line = body.split("\n").find((s) => s.startsWith('data: {"proposal"'))
    return { proposal: line ? JSON.parse(line.slice(6)).proposal : null, answer, calls, before, body }
  } finally {
    if (modelKey == null) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = modelKey
  }
}

test("Trips AI offline scorecard: draft, review, day ranking, and concierge", async () => {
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
  for (const fixture of draftCases) {
    const { llm, prompts } = fixtureModel(...fixture.replies)
    const result = await generateItinerary({ trip, llm })
    grade(fixture.id, "dates", result.days.map(({ date }) => date), dates)
    grade(fixture.id, "fixed bookings", result.days.flatMap(({ date, items }) => items.filter((i) => i.id === fixed.id).map((item) => ({ date, item }))), [{ date: dates[2], item: fixed }])
    grade(fixture.id, "draft content", result.days.map(({ items }) => items.map(({ title }) => title)), fixture.stops)
    grade(fixture.id, "draft honesty", result.incompleteDays, fixture.incomplete)
    grade(fixture.id, "model calls", prompts.length, fixture.calls)
    grade(fixture.id, "booking context", prompts.every((p) => p.includes('Day 3: 18:30 "Flight home" [booking]')), true)
  }
  for (const { id, scope, dayId, offered, shown, outcome } of reviewCases) {
    const { llm, prompts } = fixtureModel(JSON.stringify({ outcome: "added_places", suggestions: offered }))
    const result = await enhanceTrip({ trip, scope, dayId, llm })
    grade(id, "review scope and booking protection", result.suggestions.map(({ title }) => title), shown)
    grade(id, "review honesty", result.status === "complete" ? result.outcome : result.status, outcome)
    grade(id, "model calls", prompts.length, 1)
  }
  for (const { id, keys, source } of dayCases) {
    const offered: string[][] = []
    const suggest = createDaySuggester({
      now: () => new Date("2030-05-11T12:00:00Z"), nonce: () => "fixture",
      model: async ({ dayIds }) => {
        offered.push(dayIds)
        return JSON.stringify({ picks: keys.map((dayId) => ({ dayId, reason: "Near the museum" })) })
      },
    })
    const result = await suggest({ trip: suggestTrip, idea })
    grade(id, "eligible day IDs", { offered, picked: result.picks.map(({ dayId }) => dayId) }, { offered: [["d2"]], picked: ["d-2"] })
    grade(id, "fallback source", result.source, source)
  }
  const replay = await conciergeReplay()
  grade("concierge", "proposal scope", replay.proposal?.changes, [
    { id: "c1", op: "set_time", dayId: "d-2", itemId: museum.id, title: museum.title, from: "10:00", time: "11:30" },
  ])
  grade("concierge", "proposal honesty",
    { shown: replay.answer?.shown, rejected: replay.answer?.rejected.length, unchanged: JSON.stringify(trip) === JSON.stringify(replay.before), explained: replay.body.includes("if you apply it") },
    { shown: 1, rejected: 4, unchanged: true, explained: true })
  grade("concierge", "model calls", replay.calls, 3)
  console.log("[trips-ai-eval]", JSON.stringify(scores))
  expect(failures).toEqual([])
})
