import type { Trip } from "../types"

// The destination's currency and ISO-4217 code check. Kept apart from budget.ts
// so callers that only need `defaultCurrency` (such as DayPanel) do not pull
// the full budget math into their static chunk graph.

const CODE = /^[A-Z]{3}$/

export const isCurrencyCode = (code: string): boolean => CODE.test(code)

// ── The destination's currency ───────────────────────────────────────────

const ZONE_CURRENCY: Record<string, string> = {
  "Asia/Seoul": "KRW",
  "Asia/Tokyo": "JPY",
  "Asia/Shanghai": "CNY",
  "Asia/Chongqing": "CNY",
  "Asia/Urumqi": "CNY",
  "Asia/Hong_Kong": "HKD",
  "Asia/Taipei": "TWD",
  "Asia/Singapore": "SGD",
  "Asia/Bangkok": "THB",
  "Asia/Ho_Chi_Minh": "VND",
  "Asia/Saigon": "VND",
  "Asia/Jakarta": "IDR",
  "Asia/Makassar": "IDR",
  "Asia/Jayapura": "IDR",
  "Asia/Kuala_Lumpur": "MYR",
  "Asia/Kuching": "MYR",
  "Asia/Manila": "PHP",
  "Asia/Kolkata": "INR",
  "Asia/Calcutta": "INR",
  "Asia/Dubai": "AED",
  "Asia/Jerusalem": "ILS",
  "Asia/Tel_Aviv": "ILS",
  "Asia/Nicosia": "EUR",
  "Europe/London": "GBP",
  "Europe/Belfast": "GBP",
  "Europe/Zurich": "CHF",
  "Europe/Stockholm": "SEK",
  "Europe/Oslo": "NOK",
  "Europe/Copenhagen": "DKK",
  "Europe/Warsaw": "PLN",
  "Europe/Prague": "CZK",
  "Europe/Budapest": "HUF",
  "Europe/Istanbul": "TRY",
  "Atlantic/Reykjavik": "ISK",
  "Atlantic/Madeira": "EUR",
  "Atlantic/Azores": "EUR",
  "Atlantic/Canary": "EUR",
  "Africa/Johannesburg": "ZAR",
  "Africa/Cairo": "EGP",
  "Africa/Casablanca": "MAD",
  "Pacific/Auckland": "NZD",
  "Pacific/Honolulu": "USD",
  "America/New_York": "USD",
  "America/Chicago": "USD",
  "America/Denver": "USD",
  "America/Phoenix": "USD",
  "America/Los_Angeles": "USD",
  "America/Anchorage": "USD",
  "America/Detroit": "USD",
  "America/Puerto_Rico": "USD",
  "America/Toronto": "CAD",
  "America/Montreal": "CAD",
  "America/Vancouver": "CAD",
  "America/Edmonton": "CAD",
  "America/Winnipeg": "CAD",
  "America/Halifax": "CAD",
  "America/St_Johns": "CAD",
  "America/Mexico_City": "MXN",
  "America/Cancun": "MXN",
  "America/Tijuana": "MXN",
  "America/Monterrey": "MXN",
  "America/Sao_Paulo": "BRL",
}

const EURO_CITIES = new Set([
  "Amsterdam", "Andorra", "Athens", "Berlin", "Bratislava", "Brussels", "Busingen", "Dublin", "Helsinki", "Lisbon",
  "Ljubljana", "Luxembourg", "Madrid", "Malta", "Monaco", "Nicosia", "Paris", "Podgorica", "Riga", "Rome",
  "San_Marino", "Tallinn", "Vatican", "Vienna", "Vilnius", "Zagreb",
])

// Destinations are free text ("Tokyo", "Lisbon, Portugal"). First match wins,
// so the United States comes before Mexico ("New Mexico").
const PLACE_CURRENCY: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(united states|usa|new york|nyc|new mexico|los angeles|san francisco|chicago|las vegas|miami|boston|seattle|hawaii)\b/i, "USD"],
  [/\b(japan|tokyo|kyoto|osaka|nara|hiroshima|fukuoka|sapporo|hokkaido|okinawa)\b/i, "JPY"],
  [/\b(korea|seoul|busan|jeju|gyeongju)\b/i, "KRW"],
  [/\b(hong kong)\b/i, "HKD"],
  [/\b(taiwan|taipei)\b/i, "TWD"],
  [/\b(china|beijing|shanghai|chengdu|xi'?an)\b/i, "CNY"],
  [/\b(thailand|bangkok|phuket|chiang mai)\b/i, "THB"],
  [/\b(vietnam|viet nam|hanoi|ho chi minh|saigon|da nang|hoi an)\b/i, "VND"],
  [/\b(indonesia|bali|jakarta|ubud)\b/i, "IDR"],
  [/\b(singapore)\b/i, "SGD"],
  [/\b(malaysia|kuala lumpur|penang)\b/i, "MYR"],
  [/\b(philippines|manila|cebu)\b/i, "PHP"],
  [/\b(india|delhi|mumbai|goa|jaipur)\b/i, "INR"],
  [/\b(united kingdom|uk|england|scotland|wales|london|edinburgh)\b/i, "GBP"],
  [/\b(switzerland|zurich|zürich|geneva|lucerne|zermatt)\b/i, "CHF"],
  [/\b(iceland|reykjavik)\b/i, "ISK"],
  [
    /\b(france|paris|nice|spain|madrid|barcelona|seville|italy|rome|florence|venice|milan|naples|portugal|lisbon|porto|germany|berlin|munich|netherlands|amsterdam|greece|athens|santorini|ireland|dublin|austria|vienna|belgium|brussels|finland|helsinki|croatia|dubrovnik)\b/i,
    "EUR",
  ],
  [/\b(mexico|cancun|cancún|tulum|oaxaca)\b/i, "MXN"],
  [/\b(canada|toronto|vancouver|montreal|banff)\b/i, "CAD"],
  [/\b(australia|sydney|melbourne)\b/i, "AUD"],
  [/\b(new zealand|auckland|queenstown)\b/i, "NZD"],
  [/\b(dubai|abu dhabi|emirates)\b/i, "AED"],
  [/\b(turkey|türkiye|istanbul)\b/i, "TRY"],
  [/\b(morocco|marrakech|marrakesh|fes)\b/i, "MAD"],
  [/\b(south africa|cape town)\b/i, "ZAR"],
  [/\b(brazil|rio de janeiro|são paulo|sao paulo)\b/i, "BRL"],
]

/** The currency spent on the ground there, from the time zone, then the destinations; null when unsure. */
export function localCurrency(trip: Pick<Trip, "timezone" | "destinations">): string | null {
  const zone = trip.timezone ?? ""
  const exact = ZONE_CURRENCY[zone]
  if (exact) return exact
  if (zone.startsWith("Europe/") && EURO_CITIES.has(zone.slice("Europe/".length))) return "EUR"
  if (zone.startsWith("Australia/")) return "AUD"
  for (const destination of trip.destinations ?? []) {
    const hit = PLACE_CURRENCY.find(([pattern]) => pattern.test(destination))
    if (hit) return hit[1]
  }
  return null
}

/** The currency every total is shown in: the budget's when set, else the destination's, else USD. */
export function defaultCurrency(trip: Pick<Trip, "budget" | "timezone" | "destinations">): string {
  const set = trip.budget?.currency
  if (set && isCurrencyCode(set)) return set
  return localCurrency(trip) ?? "USD"
}
