// Draft latency scorecard: `generateItinerary` against a model whose answer
// time grows with the days it is asked for, and a slow geocoder. Grades what
// a retry asks for, how parts overlap, and how much geocoding is left once
// the last part lands, alongside the quality the faster path must keep.
import { expect, test } from "bun:test"
import { generateItinerary, type LlmCall } from "./ai"
import { OUTLINE_SYSTEM } from "./prompts"
import type { Trip } from "./types"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const tripOf = (days: number): Trip => {
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2030, 4, 10 + i)).toISOString().slice(0, 10))
  return {
    id: "eval", ownerId: "traveller", name: "Lisbon", destinations: ["Lisbon"], startDate: dates[0]!, endDate: dates.at(-1)!,
    timezone: "Europe/Lisbon", status: "draft", tags: [], collaborators: [], createdAt: "2030-01-01", updatedAt: "2030-01-01",
    days: dates.map((date, i) => ({ id: `d-${i + 1}`, date, items: [] })),
  }
}
/** The 0-based days a prompt asks for: "day 2", "days 1 to 3", "days 2 and 4". */
function askedFor(prompt: string, total: number): number[] {
  const m = prompt.match(/draft only (days? [\d ,]+(?:(?:to|and) \d+)?)/)
  if (!m) return Array.from({ length: total }, (_, i) => i)
  const nums = [...m[1]!.matchAll(/\d+/g)].map((n) => Number(n[0]))
  if (m[1]!.includes(" to ")) return Array.from({ length: nums[1]! - nums[0]! + 1 }, (_, k) => nums[0]! - 1 + k)
  return nums.map((n) => n - 1)
}
const AREAS = ["Alfama", "Belém", "Chiado", "Graça", "Baixa", "Estrela", "Lapa", "Mouraria", "Campo de Ourique"]
const KINDS = ["Tile Workshop", "Bakery", "Viewpoint"]
/** A distinct, plausible venue for each day and slot. */
const venue = (day: number, slot: number) => `${AREAS[day % AREAS.length]} ${KINDS[slot]}`
const stop = (title: string) => ({ kind: "place", title, location: { name: title } })

/** Answers in `perDayMs` per day asked for; `thin` days come back with one stop the first time. */
function timedModel(trip: Trip, opts: { perDayMs: number; outlineMs?: number; thin?: number[]; partMs?: (days: number[]) => number; answerAll?: boolean }) {
  const asked: number[][] = []
  const prompts: string[] = []
  const answered = new Set<number>()
  const total = trip.days.length
  const llm: LlmCall = async ({ system, user }) => {
    if (system === OUTLINE_SYSTEM) {
      await sleep(opts.outlineMs ?? 0)
      return JSON.stringify({ summary: "Lisbon", days: Array.from({ length: total }, (_, i) => ({ title: `Day ${i + 1}`, city: "Lisbon" })) })
    }
    const days = askedFor(user, total)
    asked.push(days.map((d) => d + 1))
    prompts.push(user)
    await sleep(opts.partMs?.(days) ?? opts.perDayMs * days.length)
    // `answerAll`: a model that ignores the request and answers the whole trip.
    const answered_ = opts.answerAll ? Array.from({ length: total }, (_, i) => i) : days
    return JSON.stringify({
      days: answered_.map((d) => {
        const first = !answered.has(d)
        answered.add(d)
        const thin = first && opts.thin?.includes(d + 1)
        return { date: trip.days[d]!.date, items: (thin ? [0] : [0, 1, 2]).map((slot) => stop(venue(d, slot))) }
      }),
    })
  }
  return { llm, asked, prompts }
}

test("Draft latency scorecard: thin-day retries, part overlap and geocoding off the critical path", async () => {
  const scores: Record<string, { passed: number; total: number }> = {}
  const failures: string[] = []
  const ms: Record<string, number> = {}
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

  {
    // Short trip, two thin days: the retry asks for those two, knowing what day 1 holds.
    const trip = tripOf(4)
    const model = timedModel(trip, { perDayMs: 60, thin: [2, 4] })
    const result = await generateItinerary({ trip, llm: model.llm })
    grade("short trip", "retry asks only thin days", model.asked, [[1, 2, 3, 4], [2, 4]])
    grade("short trip", "retry knows the other days", model.prompts[1]?.includes(`Day 1: ${venue(0, 0)}, ${venue(0, 1)}, ${venue(0, 2)}`) ?? false, true)
    grade("short trip", "draft honesty", { incomplete: result.incompleteDays, stops: result.days.map((d) => d.items.length) }, { incomplete: [], stops: [3, 3, 3, 3] })
    const retry = result.timing.calls[1]?.ms ?? Infinity
    ms.shortRetry = retry
    ms.shortFirst = result.timing.calls[0]?.ms ?? 0
    grade("short trip", "retry shorter than a full redraft", retry < (result.timing.calls[0]?.ms ?? 0) * 0.75, true)
  }

  {
    // Nine days in three parts that finish 100 / 200 / 300 ms after the
    // outline, and a geocoder that takes 150 ms a lookup: every stop needs one.
    const trip = tripOf(9)
    const model = timedModel(trip, { perDayMs: 0, outlineMs: 30, partMs: (days) => 100 * (Math.floor(days[0]! / 3) + 1) })
    let lookups = 0
    let active = 0
    let peak = 0
    const geocode = async () => {
      lookups++
      peak = Math.max(peak, ++active)
      await sleep(150)
      active--
      return { lat: 38.72, lng: -9.14, address: "Lisbon", placeId: `g-${lookups}` }
    }
    const result = await generateItinerary({ trip, llm: model.llm, geocode })
    const located = result.days.flatMap((d) => d.items).every((i) => i.location?.lat != null)
    ms.longTotal = result.timing.totalMs
    ms.longGeocodeTail = result.timing.geocodeMs
    grade("long trip", "parts run together", { parts: model.asked.length, overlap: result.timing.totalMs - result.timing.geocodeMs < 30 + 600 }, { parts: 3, overlap: true })
    grade("long trip", "every stop located", { located, lookups }, { located: true, lookups: 27 })
    // Parts share the six lookup slots a single pass had.
    grade("long trip", "geocoding within limits", peak <= 6, true)
    // Before, all 27 lookups (5 rounds of 6) waited for the last part: 750 ms.
    grade("long trip", "geocoding overlaps drafting", result.timing.geocodeMs < 600, true)
    grade("long trip", "draft honesty", result.incompleteDays, [])
  }

  {
    // A thin day inside a part: only that day is asked again, inside its part's areas.
    const trip = tripOf(6)
    const model = timedModel(trip, { perDayMs: 20, thin: [5] })
    const result = await generateItinerary({ trip, llm: model.llm })
    grade("thin day in a part", "retry asks only thin days", model.asked.sort((a, b) => a[0]! - b[0]! || b.length - a.length), [[1, 2, 3], [4, 5, 6], [5]])
    grade("thin day in a part", "retry knows the other days", model.prompts.find((p) => /draft only day 5:/.test(p))?.includes(`Day 4: ${venue(3, 0)}, ${venue(3, 1)}, ${venue(3, 2)}`) ?? false, true)
    grade("thin day in a part", "draft honesty", result.incompleteDays, [])
  }

  {
    // Fifteen days of three unpinned stops: the draft's 40-lookup budget holds across parts.
    const trip = tripOf(15)
    const model = timedModel(trip, { perDayMs: 0 })
    let lookups = 0
    const geocode = async () => ({ lat: 38.72, lng: -9.14, address: "Lisbon", placeId: `g-${++lookups}` })
    await generateItinerary({ trip, llm: model.llm, geocode })
    grade("fifteen days", "geocoding within limits", lookups, 40)
  }

  {
    // A retry answered with the whole trip still puts each day on its own date.
    const trip = tripOf(3)
    const model = timedModel(trip, { perDayMs: 5, thin: [3], answerAll: true })
    const result = await generateItinerary({ trip, llm: model.llm })
    grade("whole-trip retry", "draft honesty", result.days.map((d) => d.items.map((i) => i.title)), [0, 1, 2].map((d) => [0, 1, 2].map((s) => venue(d, s))))
  }

  console.log("[trips-draft-latency]", JSON.stringify({ scores, ms }))
  expect(failures).toEqual([])
})
