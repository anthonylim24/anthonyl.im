import type { Trip } from "../types"

// Which country a place or a time zone is in, by ISO 3166-1 alpha-2: each
// country's name, the other names travellers type, its zones, and the cities
// and regions people plan trips to. Codes only, no travel facts: the facts
// (`countries.ts`) load with the Essentials and Checklist panels, while the
// workspace's holiday line needs just the code. Pure: data in, data out.
//
// `prep/__tests__/countries.test.ts` checks every name, city and zone here
// against `Intl` and against the facts table.

export interface CountryName {
  name: string
  /** The zone used when nothing more specific is known (usually the capital's). */
  zone: string
  /** Spans several UTC offsets, so the clock names the city it shows. */
  multiZone?: boolean
  /** Other names travellers type, besides `name`. */
  aliases?: readonly string[]
}

export const COUNTRY_NAMES = {
  // ── East Asia ─────────────────────────────────────────────────────────
  JP: { name: "Japan", zone: "Asia/Tokyo", aliases: ["日本"] },
  KR: { name: "South Korea", zone: "Asia/Seoul", aliases: ["korea", "republic of korea", "대한민국", "한국"] },
  CN: { name: "China", zone: "Asia/Shanghai", aliases: ["mainland china", "prc", "中国"] },
  HK: { name: "Hong Kong", zone: "Asia/Hong_Kong", aliases: ["香港"] },
  TW: { name: "Taiwan", zone: "Asia/Taipei", aliases: ["台灣", "台湾"] },

  // ── Southeast and South Asia ──────────────────────────────────────────
  TH: { name: "Thailand", zone: "Asia/Bangkok" },
  VN: { name: "Vietnam", zone: "Asia/Ho_Chi_Minh", aliases: ["viet nam"] },
  SG: { name: "Singapore", zone: "Asia/Singapore" },
  MY: { name: "Malaysia", zone: "Asia/Kuala_Lumpur" },
  ID: { name: "Indonesia", zone: "Asia/Jakarta", multiZone: true },
  PH: { name: "Philippines", zone: "Asia/Manila", aliases: ["the philippines"] },
  IN: { name: "India", zone: "Asia/Kolkata" },
  LK: { name: "Sri Lanka", zone: "Asia/Colombo" },
  NP: { name: "Nepal", zone: "Asia/Kathmandu" },
  KH: { name: "Cambodia", zone: "Asia/Phnom_Penh" },
  MV: { name: "Maldives", zone: "Indian/Maldives", aliases: ["the maldives"] },

  // ── Middle East ───────────────────────────────────────────────────────
  AE: { name: "United Arab Emirates", zone: "Asia/Dubai", aliases: ["uae", "emirates"] },
  QA: { name: "Qatar", zone: "Asia/Qatar" },
  IL: { name: "Israel", zone: "Asia/Jerusalem" },
  JO: { name: "Jordan", zone: "Asia/Amman" },
  TR: { name: "Türkiye", zone: "Europe/Istanbul", aliases: ["turkey", "turkiye"] },

  // ── Europe ────────────────────────────────────────────────────────────
  GB: { name: "United Kingdom", zone: "Europe/London", aliases: ["uk", "great britain", "britain", "england", "scotland", "wales", "northern ireland"] },
  IE: { name: "Ireland", zone: "Europe/Dublin", aliases: ["republic of ireland"] },
  FR: { name: "France", zone: "Europe/Paris" },
  DE: { name: "Germany", zone: "Europe/Berlin", aliases: ["deutschland"] },
  IT: { name: "Italy", zone: "Europe/Rome", aliases: ["italia"] },
  ES: { name: "Spain", zone: "Europe/Madrid", multiZone: true, aliases: ["españa", "espana"] },
  PT: { name: "Portugal", zone: "Europe/Lisbon", multiZone: true },
  NL: { name: "Netherlands", zone: "Europe/Amsterdam", aliases: ["the netherlands", "holland"] },
  BE: { name: "Belgium", zone: "Europe/Brussels" },
  LU: { name: "Luxembourg", zone: "Europe/Luxembourg" },
  CH: { name: "Switzerland", zone: "Europe/Zurich" },
  AT: { name: "Austria", zone: "Europe/Vienna" },
  CZ: { name: "Czechia", zone: "Europe/Prague", aliases: ["czech republic"] },
  HU: { name: "Hungary", zone: "Europe/Budapest" },
  PL: { name: "Poland", zone: "Europe/Warsaw" },
  GR: { name: "Greece", zone: "Europe/Athens" },
  HR: { name: "Croatia", zone: "Europe/Zagreb" },
  SI: { name: "Slovenia", zone: "Europe/Ljubljana" },
  DK: { name: "Denmark", zone: "Europe/Copenhagen" },
  SE: { name: "Sweden", zone: "Europe/Stockholm" },
  NO: { name: "Norway", zone: "Europe/Oslo" },
  FI: { name: "Finland", zone: "Europe/Helsinki" },
  IS: { name: "Iceland", zone: "Atlantic/Reykjavik" },
  MT: { name: "Malta", zone: "Europe/Malta" },
  EE: { name: "Estonia", zone: "Europe/Tallinn" },
  LV: { name: "Latvia", zone: "Europe/Riga" },
  LT: { name: "Lithuania", zone: "Europe/Vilnius" },
  CY: { name: "Cyprus", zone: "Asia/Nicosia" },
  RO: { name: "Romania", zone: "Europe/Bucharest" },

  // ── The Americas ──────────────────────────────────────────────────────
  US: { name: "United States", zone: "America/New_York", multiZone: true, aliases: ["usa", "us", "united states of america"] },
  CA: { name: "Canada", zone: "America/Toronto", multiZone: true },
  MX: { name: "Mexico", zone: "America/Mexico_City", multiZone: true, aliases: ["méxico"] },
  CR: { name: "Costa Rica", zone: "America/Costa_Rica" },
  PE: { name: "Peru", zone: "America/Lima", aliases: ["perú"] },
  BR: { name: "Brazil", zone: "America/Sao_Paulo", multiZone: true, aliases: ["brasil"] },
  AR: { name: "Argentina", zone: "America/Argentina/Buenos_Aires" },
  CL: { name: "Chile", zone: "America/Santiago", multiZone: true },
  CO: { name: "Colombia", zone: "America/Bogota" },
  DO: { name: "Dominican Republic", zone: "America/Santo_Domingo" },
  JM: { name: "Jamaica", zone: "America/Jamaica" },

  // ── Oceania ───────────────────────────────────────────────────────────
  AU: { name: "Australia", zone: "Australia/Sydney", multiZone: true },
  NZ: { name: "New Zealand", zone: "Pacific/Auckland", aliases: ["aotearoa"] },
  FJ: { name: "Fiji", zone: "Pacific/Fiji" },

  // ── Africa ────────────────────────────────────────────────────────────
  MA: { name: "Morocco", zone: "Africa/Casablanca", aliases: ["maroc"] },
  EG: { name: "Egypt", zone: "Africa/Cairo" },
  ZA: { name: "South Africa", zone: "Africa/Johannesburg" },
  KE: { name: "Kenya", zone: "Africa/Nairobi" },
  TZ: { name: "Tanzania", zone: "Africa/Dar_es_Salaam" },
} satisfies Record<string, CountryName>

export type CountryCode = keyof typeof COUNTRY_NAMES

export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COUNTRY_NAMES, value)
}

/**
 * Cities and regions travellers name as destinations. A tuple carries the
 * place's own zone in a country that spans several (`multiZone`). Names that
 * belong to several countries (Georgia, Córdoba, San José, Kingston, Lagos)
 * are left out on purpose, and the longer names that contain a country's
 * name ("New Mexico", "New South Wales") are listed so they win.
 */
export const PLACES: Readonly<Record<string, CountryCode | readonly [CountryCode, string]>> = {
  // Japan
  tokyo: "JP", kyoto: "JP", osaka: "JP", nara: "JP", hiroshima: "JP", sapporo: "JP", hokkaido: "JP",
  okinawa: "JP", naha: "JP", fukuoka: "JP", nagoya: "JP", yokohama: "JP", kanazawa: "JP", hakone: "JP",
  nikko: "JP", kobe: "JP", takayama: "JP", miyajima: "JP", kamakura: "JP", niseko: "JP",
  東京: "JP", 京都: "JP", 大阪: "JP",
  // South Korea
  seoul: "KR", busan: "KR", jeju: "KR", "jeju island": "KR", jejudo: "KR", incheon: "KR", gyeongju: "KR",
  daegu: "KR", gangneung: "KR", jeonju: "KR", sokcho: "KR", 서울: "KR", 부산: "KR", 제주: "KR", 제주도: "KR",
  // China, Hong Kong, Taiwan
  beijing: "CN", shanghai: "CN", xian: "CN", chengdu: "CN", guilin: "CN", hangzhou: "CN", shenzhen: "CN",
  guangzhou: "CN", suzhou: "CN", zhangjiajie: "CN", 北京: "CN", 上海: "CN",
  "hong kong": "HK", kowloon: "HK",
  taipei: "TW", kaohsiung: "TW", tainan: "TW", taichung: "TW", hualien: "TW", 台北: "TW",
  // Southeast and South Asia
  bangkok: "TH", "chiang mai": "TH", "chiang rai": "TH", phuket: "TH", krabi: "TH", "koh samui": "TH",
  "koh phangan": "TH", "koh tao": "TH", pattaya: "TH", ayutthaya: "TH",
  hanoi: "VN", "ho chi minh city": "VN", saigon: "VN", "da nang": "VN", "hoi an": "VN", "ha long bay": "VN",
  "halong bay": "VN", hue: "VN", "nha trang": "VN", sapa: "VN", "phu quoc": "VN",
  "kuala lumpur": "MY", penang: "MY", langkawi: "MY", malacca: "MY", melaka: "MY", "kota kinabalu": "MY",
  bali: ["ID", "Asia/Makassar"], ubud: ["ID", "Asia/Makassar"], seminyak: ["ID", "Asia/Makassar"],
  canggu: ["ID", "Asia/Makassar"], lombok: ["ID", "Asia/Makassar"], komodo: ["ID", "Asia/Makassar"],
  jakarta: ["ID", "Asia/Jakarta"], yogyakarta: ["ID", "Asia/Jakarta"],
  manila: "PH", cebu: "PH", boracay: "PH", palawan: "PH", "el nido": "PH", siargao: "PH",
  delhi: "IN", "new delhi": "IN", mumbai: "IN", jaipur: "IN", agra: "IN", goa: "IN", kerala: "IN",
  varanasi: "IN", udaipur: "IN", bangalore: "IN", bengaluru: "IN", kolkata: "IN", chennai: "IN", rishikesh: "IN",
  colombo: "LK", kandy: "LK", galle: "LK", ella: "LK", sigiriya: "LK",
  kathmandu: "NP", pokhara: "NP",
  "siem reap": "KH", "phnom penh": "KH", angkor: "KH", "angkor wat": "KH",
  male: "MV",
  // Middle East
  dubai: "AE", "abu dhabi": "AE", doha: "QA", jerusalem: "IL", "tel aviv": "IL",
  amman: "JO", petra: "JO", "wadi rum": "JO", aqaba: "JO",
  istanbul: "TR", cappadocia: "TR", antalya: "TR", izmir: "TR", bodrum: "TR", ankara: "TR", ephesus: "TR",
  // Europe
  london: "GB", edinburgh: "GB", glasgow: "GB", manchester: "GB", liverpool: "GB", oxford: "GB",
  cambridge: "GB", bath: "GB", york: "GB", cotswolds: "GB", "the cotswolds": "GB", "scottish highlands": "GB",
  "isle of skye": "GB", cornwall: "GB", brighton: "GB", belfast: "GB", cardiff: "GB", "lake district": "GB",
  inverness: "GB",
  dublin: "IE", galway: "IE", cork: "IE", killarney: "IE", dingle: "IE",
  paris: "FR", nice: "FR", lyon: "FR", marseille: "FR", bordeaux: "FR", provence: "FR", "cote d'azur": "FR",
  "french riviera": "FR", strasbourg: "FR", chamonix: "FR", normandy: "FR", "loire valley": "FR",
  "mont saint michel": "FR", avignon: "FR", cannes: "FR", toulouse: "FR", annecy: "FR", corsica: "FR",
  berlin: "DE", munich: "DE", hamburg: "DE", frankfurt: "DE", cologne: "DE", heidelberg: "DE",
  bavaria: "DE", dresden: "DE", "black forest": "DE",
  rome: "IT", florence: "IT", venice: "IT", milan: "IT", naples: "IT", "amalfi coast": "IT", amalfi: "IT",
  positano: "IT", "cinque terre": "IT", tuscany: "IT", sicily: "IT", sardinia: "IT", "lake como": "IT",
  bologna: "IT", dolomites: "IT", "the dolomites": "IT", capri: "IT", sorrento: "IT", verona: "IT",
  pisa: "IT", siena: "IT", puglia: "IT", turin: "IT", palermo: "IT", roma: "IT", firenze: "IT", venezia: "IT",
  barcelona: "ES", madrid: "ES", seville: "ES", sevilla: "ES", granada: "ES", valencia: "ES", malaga: "ES",
  ibiza: "ES", mallorca: "ES", majorca: "ES", "san sebastian": "ES", bilbao: "ES", andalusia: "ES",
  "santiago de compostela": "ES",
  tenerife: ["ES", "Atlantic/Canary"], "gran canaria": ["ES", "Atlantic/Canary"],
  "canary islands": ["ES", "Atlantic/Canary"], lanzarote: ["ES", "Atlantic/Canary"],
  lisbon: "PT", lisboa: "PT", porto: "PT", algarve: "PT", sintra: "PT", madeira: "PT", funchal: "PT",
  azores: ["PT", "Atlantic/Azores"], "ponta delgada": ["PT", "Atlantic/Azores"],
  amsterdam: "NL", rotterdam: "NL", "the hague": "NL", utrecht: "NL",
  brussels: "BE", bruges: "BE", ghent: "BE", antwerp: "BE",
  zurich: "CH", geneva: "CH", lucerne: "CH", interlaken: "CH", zermatt: "CH", bern: "CH", basel: "CH",
  grindelwald: "CH", lausanne: "CH", "swiss alps": "CH",
  vienna: "AT", salzburg: "AT", innsbruck: "AT", hallstatt: "AT",
  prague: "CZ", "cesky krumlov": "CZ", budapest: "HU", krakow: "PL", warsaw: "PL", gdansk: "PL",
  athens: "GR", santorini: "GR", mykonos: "GR", crete: "GR", rhodes: "GR", corfu: "GR", thessaloniki: "GR",
  naxos: "GR", paros: "GR", milos: "GR",
  dubrovnik: "HR", split: "HR", zagreb: "HR", hvar: "HR", plitvice: "HR",
  ljubljana: "SI", bled: "SI", "lake bled": "SI",
  copenhagen: "DK", stockholm: "SE", gothenburg: "SE", oslo: "NO", bergen: "NO", tromso: "NO", lofoten: "NO",
  helsinki: "FI", rovaniemi: "FI", lapland: "FI", reykjavik: "IS",
  valletta: "MT", gozo: "MT", tallinn: "EE", riga: "LV", vilnius: "LT",
  paphos: "CY", larnaca: "CY", "ayia napa": "CY",
  bucharest: "RO", transylvania: "RO", brasov: "RO",
  // United States
  "new york": ["US", "America/New_York"], "new york city": ["US", "America/New_York"],
  nyc: ["US", "America/New_York"], manhattan: ["US", "America/New_York"], brooklyn: ["US", "America/New_York"],
  boston: ["US", "America/New_York"], "washington dc": ["US", "America/New_York"], dc: ["US", "America/New_York"],
  philadelphia: ["US", "America/New_York"], miami: ["US", "America/New_York"], orlando: ["US", "America/New_York"],
  "key west": ["US", "America/New_York"], florida: ["US", "America/New_York"], atlanta: ["US", "America/New_York"],
  savannah: ["US", "America/New_York"], "new england": ["US", "America/New_York"],
  chicago: ["US", "America/Chicago"], "new orleans": ["US", "America/Chicago"], nashville: ["US", "America/Chicago"],
  austin: ["US", "America/Chicago"], dallas: ["US", "America/Chicago"], houston: ["US", "America/Chicago"],
  texas: ["US", "America/Chicago"],
  denver: ["US", "America/Denver"], "salt lake city": ["US", "America/Denver"], yellowstone: ["US", "America/Denver"],
  "new mexico": ["US", "America/Denver"], "santa fe": ["US", "America/Denver"],
  phoenix: ["US", "America/Phoenix"], scottsdale: ["US", "America/Phoenix"], sedona: ["US", "America/Phoenix"],
  "grand canyon": ["US", "America/Phoenix"],
  "los angeles": ["US", "America/Los_Angeles"], "san francisco": ["US", "America/Los_Angeles"],
  "las vegas": ["US", "America/Los_Angeles"], seattle: ["US", "America/Los_Angeles"],
  "san diego": ["US", "America/Los_Angeles"], yosemite: ["US", "America/Los_Angeles"],
  california: ["US", "America/Los_Angeles"], napa: ["US", "America/Los_Angeles"],
  "napa valley": ["US", "America/Los_Angeles"], "palm springs": ["US", "America/Los_Angeles"],
  alaska: ["US", "America/Anchorage"], anchorage: ["US", "America/Anchorage"],
  hawaii: ["US", "Pacific/Honolulu"], honolulu: ["US", "Pacific/Honolulu"], maui: ["US", "Pacific/Honolulu"],
  oahu: ["US", "Pacific/Honolulu"], kauai: ["US", "Pacific/Honolulu"],
  // Canada
  toronto: ["CA", "America/Toronto"], ottawa: ["CA", "America/Toronto"], montreal: ["CA", "America/Toronto"],
  "quebec city": ["CA", "America/Toronto"], "niagara falls": ["CA", "America/Toronto"],
  vancouver: ["CA", "America/Vancouver"], whistler: ["CA", "America/Vancouver"],
  banff: ["CA", "America/Edmonton"], calgary: ["CA", "America/Edmonton"], jasper: ["CA", "America/Edmonton"],
  // Mexico
  "mexico city": ["MX", "America/Mexico_City"], cdmx: ["MX", "America/Mexico_City"],
  oaxaca: ["MX", "America/Mexico_City"], guadalajara: ["MX", "America/Mexico_City"],
  "puerto vallarta": ["MX", "America/Mexico_City"], "san miguel de allende": ["MX", "America/Mexico_City"],
  cancun: ["MX", "America/Cancun"], tulum: ["MX", "America/Cancun"], "playa del carmen": ["MX", "America/Cancun"],
  merida: ["MX", "America/Merida"], "cabo san lucas": ["MX", "America/Mazatlan"], "los cabos": ["MX", "America/Mazatlan"],
  // Central and South America, Caribbean
  "la fortuna": "CR", monteverde: "CR", tamarindo: "CR", "manuel antonio": "CR",
  lima: "PE", cusco: "PE", cuzco: "PE", "machu picchu": "PE", "sacred valley": "PE", arequipa: "PE",
  "rio de janeiro": ["BR", "America/Sao_Paulo"], "sao paulo": ["BR", "America/Sao_Paulo"],
  florianopolis: ["BR", "America/Sao_Paulo"], "foz do iguacu": ["BR", "America/Sao_Paulo"],
  salvador: ["BR", "America/Bahia"], manaus: ["BR", "America/Manaus"],
  "buenos aires": "AR", mendoza: "AR", bariloche: "AR", ushuaia: "AR", "el calafate": "AR",
  santiago: ["CL", "America/Santiago"], valparaiso: ["CL", "America/Santiago"],
  "san pedro de atacama": ["CL", "America/Santiago"], atacama: ["CL", "America/Santiago"],
  "torres del paine": ["CL", "America/Punta_Arenas"], "easter island": ["CL", "Pacific/Easter"],
  bogota: "CO", medellin: "CO", cartagena: "CO", cali: "CO",
  "punta cana": "DO", "santo domingo": "DO",
  "montego bay": "JM", negril: "JM", "ocho rios": "JM",
  // Oceania
  sydney: ["AU", "Australia/Sydney"], "byron bay": ["AU", "Australia/Sydney"],
  "new south wales": ["AU", "Australia/Sydney"],
  melbourne: ["AU", "Australia/Melbourne"],
  brisbane: ["AU", "Australia/Brisbane"], cairns: ["AU", "Australia/Brisbane"], "gold coast": ["AU", "Australia/Brisbane"],
  "great barrier reef": ["AU", "Australia/Brisbane"], queensland: ["AU", "Australia/Brisbane"],
  perth: ["AU", "Australia/Perth"], adelaide: ["AU", "Australia/Adelaide"],
  darwin: ["AU", "Australia/Darwin"], uluru: ["AU", "Australia/Darwin"],
  hobart: ["AU", "Australia/Hobart"], tasmania: ["AU", "Australia/Hobart"],
  auckland: "NZ", queenstown: "NZ", wellington: "NZ", christchurch: "NZ", rotorua: "NZ", "milford sound": "NZ",
  nadi: "FJ", suva: "FJ",
  // Africa
  marrakech: "MA", marrakesh: "MA", fes: "MA", fez: "MA", casablanca: "MA", chefchaouen: "MA",
  essaouira: "MA", tangier: "MA", rabat: "MA",
  cairo: "EG", luxor: "EG", giza: "EG", aswan: "EG", hurghada: "EG", "sharm el sheikh": "EG", alexandria: "EG",
  "cape town": "ZA", johannesburg: "ZA", durban: "ZA", kruger: "ZA", stellenbosch: "ZA",
  nairobi: "KE", mombasa: "KE", "masai mara": "KE", "maasai mara": "KE", diani: "KE",
  zanzibar: "TZ", "stone town": "TZ", arusha: "TZ", serengeti: "TZ", kilimanjaro: "TZ", "dar es salaam": "TZ",
}

/**
 * IANA zones beyond each country's own `zone` and the zones in `PLACES`:
 * the other zones of countries that span several, and the legacy names
 * some browsers still report (`Asia/Calcutta`, `Asia/Saigon`).
 */
export const EXTRA_ZONES: Readonly<Record<string, CountryCode>> = {
  "Asia/Calcutta": "IN",
  "Asia/Saigon": "VN",
  "Asia/Katmandu": "NP",
  "Asia/Tel_Aviv": "IL",
  "Asia/Istanbul": "TR",
  "Asia/Urumqi": "CN",
  "Asia/Pontianak": "ID",
  "Asia/Jayapura": "ID",
  "Asia/Famagusta": "CY",
  "Europe/Belfast": "GB",
  "Africa/Ceuta": "ES",
  "Atlantic/Madeira": "PT",
  "America/Detroit": "US",
  "America/Boise": "US",
  "America/Indiana/Indianapolis": "US",
  "America/Kentucky/Louisville": "US",
  "US/Eastern": "US",
  "US/Central": "US",
  "US/Mountain": "US",
  "US/Pacific": "US",
  "US/Alaska": "US",
  "US/Hawaii": "US",
  "America/Halifax": "CA",
  "America/St_Johns": "CA",
  "America/Winnipeg": "CA",
  "America/Regina": "CA",
  "America/Montreal": "CA",
  "America/Tijuana": "MX",
  "America/Monterrey": "MX",
  "America/Chihuahua": "MX",
  "America/Hermosillo": "MX",
  "America/Bahia_Banderas": "MX",
  "America/Fortaleza": "BR",
  "America/Recife": "BR",
  "America/Belem": "BR",
  "America/Noronha": "BR",
  "America/Cuiaba": "BR",
  "America/Buenos_Aires": "AR",
  "America/Argentina/Cordoba": "AR",
  "America/Argentina/Mendoza": "AR",
  "America/Argentina/Ushuaia": "AR",
  "Pacific/Chatham": "NZ",
}

/** Lower case, no accents or punctuation: "Côte d’Azur" → "cote dazur", "Đà Nẵng" → "da nang". */
export function normalizePlace(text: string): string {
  return text
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .replace(/ł/g, "l")
    .replace(/ı/g, "i")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC")
    .replace(/['’.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

interface PlaceHit {
  code: CountryCode
  /** The place's own zone, when its country spans several. */
  zone?: string
}

const NAMED: ReadonlyArray<readonly [CountryCode, CountryName]> = Object.entries(COUNTRY_NAMES) as Array<[CountryCode, CountryName]>

const NAMES = new Map<string, PlaceHit>()
for (const [code, country] of NAMED) {
  for (const name of [country.name, ...(country.aliases ?? [])]) NAMES.set(normalizePlace(name), { code })
}
for (const [name, value] of Object.entries(PLACES)) {
  const key = normalizePlace(name)
  if (!NAMES.has(key)) NAMES.set(key, typeof value === "string" ? { code: value } : { code: value[0], zone: value[1] })
}

// Names searched for inside a longer phrase ("Southern Italy", "Tokyo Japan"),
// longest first so "New Mexico" is found before "Mexico". Short names are left
// to exact matches: "Nice", "Bath" and "Male" are also ordinary words.
const SEARCHABLE = [...NAMES.entries()]
  .filter(([name, hit]) => name.length >= (isCountryName(name, hit.code) ? 4 : 5))
  .sort((x, y) => y[0].length - x[0].length)

function isCountryName(name: string, code: CountryCode): boolean {
  const country: CountryName = COUNTRY_NAMES[code]
  return [country.name, ...(country.aliases ?? [])].some((n) => normalizePlace(n) === name)
}

const ZONES = new Map<string, CountryCode>()
for (const [code, country] of NAMED) ZONES.set(country.zone, code)
for (const value of Object.values(PLACES)) if (typeof value !== "string") ZONES.set(value[1], value[0])
for (const [zone, code] of Object.entries(EXTRA_ZONES)) ZONES.set(zone, code)

/** The country an IANA zone belongs to, when it is one we know. */
export function countryCodeForZone(zone: string | undefined): CountryCode | undefined {
  return zone ? ZONES.get(zone) : undefined
}

// "South Korea — Seoul + Busan", "Paris, Lyon", "Rome / Florence & Venice",
// "Seoul to Busan". A hyphen only splits with spaces round it, so
// "Saint-Tropez" and "Kinkaku-ji" stay whole.
const SEPARATORS = /[,;+&/|·•→()[\]\n]|\s[-–—]\s|[–—]|->|\s(?:and|to|via|then)\s/i

function placesIn(text: string): PlaceHit[] {
  const whole = NAMES.get(normalizePlace(text))
  if (whole) return [whole]
  const hits: PlaceHit[] = []
  for (const part of text.split(SEPARATORS)) {
    const token = normalizePlace(part)
    if (!token) continue
    const exact = NAMES.get(token)
    if (exact) {
      hits.push(exact)
      continue
    }
    hits.push(...namesWithin(token))
  }
  return hits
}

/** Known names inside a longer phrase, each span claimed by the longest name that fits it. */
function namesWithin(token: string): PlaceHit[] {
  let rest = ` ${token} `
  const found: Array<{ at: number; hit: PlaceHit }> = []
  for (const [name, hit] of SEARCHABLE) {
    const at = rest.indexOf(` ${name} `)
    if (at < 0) continue
    found.push({ at, hit })
    rest = rest.slice(0, at) + " ".repeat(name.length + 1) + rest.slice(at + name.length + 1)
  }
  return found.sort((x, y) => x.at - y.at).map((f) => f.hit)
}

export type TripPlaces = Pick<Trip, "destinations" | "timezone"> & { days?: ReadonlyArray<{ city?: string }> }

function tripHits(trip: TripPlaces): PlaceHit[] {
  const texts = [...trip.destinations, ...(trip.days ?? []).map((day) => day.city ?? "")]
  return texts.flatMap((text) => (text.trim() ? placesIn(text) : []))
}

/**
 * The countries a trip goes to, in the order its destinations (then its
 * days' cities) name them. Falls back to the trip's time zone; `[]` when
 * nothing is recognised.
 */
export function countryCodesFor(trip: TripPlaces): CountryCode[] {
  const codes = [...new Set(tripHits(trip).map((hit) => hit.code))]
  if (codes.length > 0) return codes
  const byZone = countryCodeForZone(trip.timezone)
  return byZone ? [byZone] : []
}

export type TripDays = Pick<Trip, "destinations" | "timezone"> & { days: ReadonlyArray<{ id: string; city?: string; timezone?: string }> }

/**
 * The country each day is spent in: the day's own zone, else its city, else
 * the day before's country. The first days start from the trip's own zone
 * when that is one of its countries, else from the first destination. A day
 * is left out only when the trip's countries are unknown.
 */
export function dayCountryCodes(trip: TripDays): Map<string, CountryCode> {
  const codes = countryCodesFor(trip)
  const out = new Map<string, CountryCode>()
  if (codes.length === 0) return out
  const home = countryCodeForZone(trip.timezone)
  let carry = codes.find((code) => code === home) ?? codes[0]!
  for (const day of trip.days) {
    const own = countryCodeForZone(day.timezone) ?? (day.city?.trim() ? placesIn(day.city)[0]?.code : undefined)
    if (own) carry = own
    out.set(day.id, carry)
  }
  return out
}

/** The zone of a city the trip names in a country, when that country spans several zones. */
export function namedZone(trip: TripPlaces, code: CountryCode): string | undefined {
  return tripHits(trip).find((hit) => hit.code === code && hit.zone)?.zone
}
