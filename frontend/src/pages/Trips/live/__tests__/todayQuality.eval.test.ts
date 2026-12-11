import { expect, test } from "vitest"
import { liveState } from "../liveTrip"
import { nextLegOptions, stopsAhead } from "../onTheGo"
import { stayFor } from "../stays"
import type { Trip } from "../../types"
import { bukchon, flight, hotel, palace, place, seoulTrip } from "./liveFixtures"

type Fixture = {
  id: string
  at?: string
  setup?: (trip: Trip) => void
  online?: boolean
  next: string
  minutes: number | null
  leave: string | null
  options: string[]
}

const walk = "walk:straight-line:walking"
const transit = "transit:straight-line:transit"
const transitAlternate = "transit:unverified:transit"
const driveAlternate = "drive:unverified:driving"
const unverified = "map:unverified:search"
const fixtures: Fixture[] = [
  { id: "short leg ranks walking; transit is not verified", next: "palace", minutes: 18, leave: "13:46", options: [walk, transitAlternate] },
  { id: "city leg ranks transit; driving has no ETA", at: "2026-05-28T09:50:00Z", next: "market", minutes: 10, leave: "18:42", options: [transit, driveAlternate] },
  { id: "offline retains the estimate and removes both handoffs", online: false, next: "palace", minutes: 18, leave: "13:46",
    options: ["walk:straight-line:none", "transit:unverified:none"] },
  { id: "a per-day zone wins over trip and device zones", at: "2026-05-28T20:42:00Z",
    setup: (trip) => { trip.days[2]!.timezone = "America/Los_Angeles" },
    next: "palace", minutes: 18, leave: "13:46", options: [walk, transitAlternate] },
  { id: "after midnight still uses the night's plan", at: "2026-05-28T15:30:00Z",
    setup: (trip) => {
      trip.days[2]!.items = [{ ...bukchon, time: "23:00", endTime: undefined }, { ...palace, time: "01:00" }]
    },
    next: "palace", minutes: 30, leave: "00:46", options: [walk, transitAlternate] },
  { id: "an untimed day never fabricates a travel time",
    setup: (trip) => { trip.days[2]!.items = [{ ...palace, time: undefined }] },
    next: "palace", minutes: null, leave: null, options: [unverified] },
  { id: "a future day's first booking is not a leg from today's stop", at: "2026-05-28T12:00:00Z",
    next: "ktx", minutes: null, leave: null, options: [unverified] },
  { id: "no city travel recommendation after a flight",
    setup: (trip) => { trip.days[2]!.items = [bukchon, { ...flight, time: "13:00" }, palace] },
    next: "palace", minutes: 18, leave: null, options: [unverified] },
  { id: "cross-city leg does not get an invented ETA",
    setup: (trip) => { trip.days[2]!.items = [bukchon, place("port", "Busan", 35.11, { time: "14:00" })] },
    next: "port", minutes: 18, leave: null, options: [unverified] },
  { id: "a booking without a destination keeps its time but has no map link",
    setup: (trip) => { trip.days[2]!.items = [bukchon, { ...flight, time: "14:00" }] },
    next: "flight", minutes: 18, leave: null, options: [] },
  { id: "same venue does not produce a walk or a leave time",
    setup: (trip) => { trip.days[2]!.items = [bukchon, { ...palace, location: bukchon.location }] },
    next: "palace", minutes: 18, leave: null, options: [unverified] },
]

test("Trips Today deterministic quality scorecard", () => {
  const scores: Record<string, { passed: number; total: number }> = {}
  const failures: string[] = []
  const grade = (fixture: string, metric: string, actual: unknown, expected: unknown) => {
    const score = scores[metric] ??= { passed: 0, total: 0 }
    score.total++
    try {
      expect(actual).toEqual(expected)
      score.passed++
    } catch (err) {
      failures.push(`${fixture} / ${metric}: ${String(err)}`)
    }
  }
  for (const fixture of fixtures) {
    const trip = seoulTrip()
    fixture.setup?.(trip)
    const state = liveState(trip, new Date(fixture.at ?? "2026-05-28T04:42:00Z"))
    expect(state.phase, fixture.id).toBe("during")
    if (state.phase !== "during") continue
    const options = nextLegOptions(state, fixture.online ?? true, "Android")
    grade(fixture.id, "next stop", state.next?.item.id, fixture.next)
    grade(fixture.id, "local clock and leave time", [state.minutesToNext, state.leaveBy], [fixture.minutes, fixture.leave])
    grade(fixture.id, "ranked modes and confidence", options.map(({ mode, confidence, link }) => {
      const url = link ? new URL(link.href) : undefined
      const action = url?.searchParams.get("travelmode") ?? (url?.pathname === "/maps/search/" ? "search" : url ? "unknown" : "none")
      return [mode ?? "map", confidence, action].join(":")
    }), fixture.options)
  }

  const trip = seoulTrip()
  const addressOnly = { ...hotel, location: { name: "Hotel check-in", address: "21 Anguk-ro", source: "user" as const } }
  trip.days[1]!.items = [addressOnly]
  grade("address-only previous-day booking", "local hotel details", stayFor(trip, 2, "tonight"), { day: trip.days[1], item: addressOnly })
  trip.days[1]!.items = [{ ...addressOnly, status: "skipped" }]
  grade("skipped lodging does not mask an earlier stay", "local hotel details", stayFor(trip, 2, "tonight"), { day: trip.days[0], item: hotel })
  trip.days[2]!.items = [bukchon, { ...flight, time: "13:00" }, palace]
  grade("unpinned journey separates cities", "day route boundaries", stopsAhead(trip.days[2]!, 9 * 60).map((item) => item.id), ["bukchon"])

  console.log("[trips-today-eval]", JSON.stringify(scores))
  expect(failures).toEqual([])
})
