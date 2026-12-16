/**
 * Opt-in live benchmark. Run with GEMINI_API_KEY and
 * bun scripts/eval-trip-decisions.ts. The synthetic examples have labels
 * fixed before the call. No trip store, scraping or geocoding required.
 */
import { createDaySuggester, createDecisionDayModel, type SuggestIdea } from "../server/src/trips/suggestDays"
import { createCategoryRefiner } from "../server/src/igPlaces/categories"
import type { IgPlaceCategory, VotedPlace } from "../server/src/igPlaces/types"
import type { Trip, TripDay } from "../server/src/trips/types"

const apiKey = process.env.GEMINI_API_KEY
if (!apiKey) throw new Error("Set GEMINI_API_KEY to run the live benchmark")

function day(city: string, area: string, lat: number, lng: number, times: string[]) {
  return {
    city, neighborhoods: [area],
    items: times.map((time, i) => ({
      id: area + i, title: area + " stop " + (i + 1), time,
      kind: "place" as const, status: "none" as const, createdBy: "user" as const,
      location: { name: area, lat, lng, source: "user" as const },
    })),
  }
}

const packed = ["09:00", "12:30", "15:30", "18:00", "20:00"]
const days: TripDay[] = [
  day("Seoul", "Jongno", 37.574, 126.98, packed),
  day("Seoul", "Hongdae", 37.557, 126.924, ["11:00"]),
  day("Busan", "Haeundae", 35.159, 129.16, ["09:00", "12:00"]),
  day("Busan", "Nampo", 35.1, 129.03, ["16:00", "19:00"]),
  day("Tokyo", "Shibuya", 35.659, 139.7, ["14:00", "19:00"]),
  day("Tokyo", "Asakusa", 35.714, 139.797, ["09:00"]),
].map((facts, i) => ({ ...facts, id: "day-" + (i + 1), date: "2026-12-0" + (i + 1) }))
const trip: Trip = {
  id: "sample", ownerId: "traveler", status: "active", tags: [], collaborators: [],
  startDate: days[0]!.date, endDate: days.at(-1)!.date, createdAt: "2026-11-01", updatedAt: "2026-11-01",
  name: "Korea and Japan", destinations: ["Seoul", "Busan", "Tokyo"],
  timezone: "Asia/Seoul", days,
}

// First choice should match the pin, named district, or explicit scheduling constraint.
const cases: [SuggestIdea, number][] = [
  ...days.map((d, i): [SuggestIdea, number] => {
    const { lat, lng } = d.items[0]!.location!
    return [{ title: "Coffee break", location: { name: "Coffee", lat: lat! + 0.001, lng } }, i + 1]
  }),
  [{ title: "Hongdae street performances" }, 2],
  [{ title: "Sushi in Asakusa" }, 6],
  [{ title: "Jongno snack stand" }, 1],
  [{ title: "Nampo shopping" }, 4],
  [{ title: "해운대 해수욕장" }, 3],
  [{ title: "渋谷スクランブル交差点" }, 5],
  [{ title: "Seoul cooking workshop", notes: "Needs five free hours during the day." }, 2],
  [{ title: "Busan sunrise walk", notes: "Only runs on Friday." }, 4],
  [{ title: "Late dinner in Tokyo", notes: "Only on Saturdays." }, 5],
  [{ title: "Tea ceremony in Tokyo", notes: "Only runs on Sundays." }, 6],
  [{ title: "Busan night cruise", notes: "Must have the whole evening after 5pm free." }, 3],
  [{ title: "Concert in Seoul", notes: "Tickets for Tuesday only." }, 1],
]

function report(label: string, hits: number, total: number, times: number[]) {
  times.sort((a, b) => a - b)
  const percentile = (p: number) => Math.round(times[Math.ceil(p * times.length) - 1]!)
  console.log(`${label}: ${hits}/${total}, ${times.length} requests, p50 ${percentile(0.5)}ms, p95 ${percentile(0.95)}ms`)
}

const suggest = createDaySuggester({
  model: createDecisionDayModel(apiKey),
  now: () => new Date("2026-11-21T12:00:00Z"),
})
let hits = 0
const times: number[] = []
for (const [idea, expected] of cases) {
  const start = performance.now()
  const { picks, source } = await suggest({ trip, idea })
  times.push(performance.now() - start)
  const best = picks[0]?.dayId
  console.log(idea.title, expected, source, best, Math.round(times.at(-1)!))
  if (source === "ai" && best === "day-" + expected) hits++
}
report("Days", hits, cases.length, times)

// Simulate extraction falling back to "other". Each post includes one
// genuinely ambiguous or out-of-taxonomy venue to catch overclassification.
const posts: [string, string, IgPlaceCategory][][] = [
  [
    ["Harbor Pearl", "Lunch at Harbor Pearl, the braised fish is wonderful", "restaurant"],
    ["Mint Ladder", "Mint Ladder makes my favorite espresso", "cafe"],
    ["Blue Arch Gallery", "Contemporary sculpture exhibition", "landmark"],
    ["East Terminal", "Catch the airport bus here", "other"],
  ],
  [
    ["솔빛 다방", "솔빛 다방에서 커피와 디저트", "cafe"],
    ["별빛", "도자기 만들기 체험 수업 예약", "activity"],
    ["은하", "은하에서 삼겹살과 김치찌개로 저녁", "restaurant"],
    ["하늘", "다음에 또 올게요", "other"],
  ],
  [
    ["Cloud 7", "Try their signature cocktails at happy hour", "bar"],
    ["Hill House", "The room came with breakfast and late checkout", "hotel"],
    ["Field Notes", "Pick up handmade notebooks and stationery", "shopping"],
    ["Main Street Post Office", "We shipped our luggage home", "other"],
  ],
  [
    ["Riverside", "Kayak rental and sunset paddling tour", "activity"],
    ["Maple Gardens", "Public park with walking trails", "landmark"],
    ["Northgate", "Vintage clothing and designer handbags for sale", "shopping"],
    ["Arc", "We stopped here", "other"],
  ],
  [
    ["月の宿", "温泉旅館に一泊しました", "hotel"],
    ["青空", "クラフトビールの飲み比べができる居酒屋", "bar"],
    ["Le Matin", "Croissants tout juste sortis du four", "cafe"],
    ["South Pier", "Ferry departure gate", "other"],
  ],
  [
    ["Tide", "Late night ramen at the counter", "restaurant"],
    ["Vista", "Double rooms with ocean views, book two nights", "hotel"],
    ["Juniper", "A basement speakeasy with a gin tasting menu", "bar"],
    ["Central Bank", "Currency exchange desk", "other"],
  ],
]
const refine = createCategoryRefiner(apiKey)
const batchTimes: number[] = []
let previous = 0
let correct = 0
for (const post of posts) {
  const places = post.map(([name, supporting_quote]): VotedPlace => ({
    name, supporting_quote, category: "other", city: null, address: null, name_romanized: null,
    is_subject: true, signal_source: "caption", vote_count: 1, confidence: 0.9, confidence_band: "high",
  }))
  const start = performance.now()
  const result = await refine(places)
  batchTimes.push(performance.now() - start)
  post.forEach(([name, , label], i) => {
    if (places[i]!.category === label) previous++
    if (result[i]!.category === label) correct++
    else console.log(name, label, result[i]!.category)
  })
}
const count = posts.flat().length
console.log(`Original categories: ${previous}/${count}`)
report("Refined categories", correct, count, batchTimes)
