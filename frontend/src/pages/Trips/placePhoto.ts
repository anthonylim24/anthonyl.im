// Real-photo lookup using MediaWiki's pageimages + generator=search endpoint.
//
// The old approach hit `/api/rest_v1/page/summary/{title}` directly. That
// endpoint 404s when no exact page title matches — fine semantically, but it
// spammed the Network panel and missed every Korean POI that doesn't have a
// dedicated Wikipedia page. The Action API search variant below:
//
//   - never 404s (search returns an empty `pages` object on no match)
//   - finds the best fuzzy match across titles (covers redirects + lemma
//     drift, e.g. "Gyeongbokgung Palace" vs "Gyeongbokgung")
//   - returns the page's thumbnail in the same request via pageimages
//   - works from the browser (origin=*) without an API key
//
// We try en.wikipedia first, then ko.wikipedia (much better coverage of
// Korean neighborhoods, palaces and restaurants).
//
// Reference: https://www.mediawiki.org/wiki/API:Pageimages

import { Effect } from "effect"
import { sameVenue } from "../../../../server/src/trips/sameVenue"
import { fetchExternal } from "../../effect/http"
import { runPromise } from "../../effect/runtime"

// Image budget: every photo lookup returns a SIZE-CAPPED thumbnail URL,
// never the original full-resolution image. The Wikipedia REST/Action API
// `pithumbsize` parameter caps width server-side, so the bytes we
// download scale with the requested size — typical results:
//
//   - size 320 → 20-60 KB JPEG (orb billboards rendering at ~100 px)
//   - size 800 → 80-300 KB JPEG (bottom-sheet hero image at ~600 px)
//
// Previously this module asked for `original|thumbnail` and preferred
// `original.source`, which is uncapped — a single Gyeongbokgung photo
// could come down as 12 MB. Asking only for `thumbnail` removes that
// foot-gun entirely.

// Only a definite answer is cached: a photo, or a search that found none. A
// lookup that could not ask (offline, a timeout, a 5xx, a 429) rejects and
// is tried again next time, rather than leaving the place photo-less all session.

/** A lookup that got no answer, as opposed to one that found no photo. */
class PhotoLookupFailed extends Error {
  constructor(message = "The photo lookup got no answer.") {
    super(message)
    this.name = "PhotoLookupFailed"
  }
}

/** A refusal that asking again won't change (a bad request, a refused key). */
const definiteRefusal = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429

const cache = new Map<string, string | null>()
const inflight = new Map<string, Promise<string | null>>()

const ENDPOINTS = [
  "https://en.wikipedia.org/w/api.php",
  "https://ko.wikipedia.org/w/api.php",
]

const DEFAULT_PHOTO_SIZE = 480

interface PageImagesResponse {
  query?: {
    pages?: Record<
      string,
      {
        index?: number
        title?: string
        coordinates?: { lat: number; lon: number }[]
        thumbnail?: { source?: string }
      }
    >
  }
}

type Point = { lat: number; lng: number }

// Full-text rank alone can turn "Time Out Market" into the London magazine.
// Use the same venue matcher as itinerary deduplication, with the article’s
// own geotag when present. The traveller’s coordinates stay off Wikipedia.
function matchesPlace(query: string, title: string, point?: Point, geo?: { lat: number; lon: number }): boolean {
  if (/\((?:magazine|newspaper|film|album|song|novel|disambiguation)\)$/i.test(title)) return false
  return sameVenue(
    { location: { name: query, ...point } },
    { location: { name: title, lat: geo?.lat, lng: geo?.lon } },
  )
}

async function searchOne(endpoint: string, query: string, size: number, point?: Point): Promise<string | null> {
  const url =
    endpoint +
    "?" +
    new URLSearchParams({
      action: "query",
      format: "json",
      prop: point ? "pageimages|coordinates" : "pageimages",
      generator: "search",
      gsrsearch: query,
      gsrlimit: "3",
      // `thumbnail` only — never `original`. The API caps the thumbnail
      // at `pithumbsize` pixels wide, so transfer size is predictable.
      piprop: "thumbnail",
      pithumbsize: String(size),
      origin: "*",
    }).toString()

  const r = await runPromise(
    fetchExternal(url).pipe(Effect.catch(() => Effect.succeed<Response | null>(null))),
  )
  if (!r) throw new PhotoLookupFailed()
  if (!r.ok) {
    if (definiteRefusal(r.status)) return null
    throw new PhotoLookupFailed()
  }
  const j = (await r.json().catch(() => {
    throw new PhotoLookupFailed()
  })) as PageImagesResponse
  const pages = j.query?.pages
  if (!pages) return null
  for (const p of Object.values(pages).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
    if (!p.title || !matchesPlace(query, p.title, point, p.coordinates?.[0])) continue
    const src = p.thumbnail?.source
    if (src) return src
  }
  return null
}

async function fetchOne(query: string, size: number, point?: Point): Promise<string | null> {
  // Cache key includes size — a 320 px request and an 800 px request for
  // the same place produce different URLs and we want to keep both.
  const cacheKey = JSON.stringify([query, size, point?.lat.toFixed(4), point?.lng.toFixed(4)])
  const cached = cache.get(cacheKey)
  if (cached !== undefined) return cached
  const existing = inflight.get(cacheKey)
  if (existing) return existing

  const promise = (async () => {
    let failed = false
    for (const endpoint of ENDPOINTS) {
      try {
        const url = await searchOne(endpoint, query, size, point)
        if (url) {
          cache.set(cacheKey, url)
          return url
        }
      } catch {
        failed = true // try the next endpoint
      }
    }
    // A wiki that couldn't be asked might have had one.
    if (failed) throw new PhotoLookupFailed()
    cache.set(cacheKey, null)
    return null
  })().finally(() => {
    inflight.delete(cacheKey)
  })

  inflight.set(cacheKey, promise)
  return promise
}

export interface PhotoLookupOptions {
  /**
   * Max width in pixels of the returned thumbnail. The Wikipedia API
   * caps the served image at this width, so transfer size scales
   * accordingly. Defaults to 480.
   */
  size?: number
  /** Compare with page coordinates locally. */
  point?: Point
}

// Try a series of search terms; return the first photo URL we find. Rejects
// with `PhotoLookupFailed` when none was found and a search got no answer.
export async function lookupPhoto(
  candidates: string[],
  options?: PhotoLookupOptions,
): Promise<string | null> {
  const size = options?.size ?? DEFAULT_PHOTO_SIZE
  let failed = false
  for (const c of candidates) {
    if (!c) continue
    try {
      const url = await fetchOne(c, size, options?.point)
      if (url) return url
    } catch {
      failed = true
    }
  }
  if (failed) throw new PhotoLookupFailed()
  return null
}

// ── Google Places primary photo lookup ─────────────────────────────────
//
// Wikipedia is great for landmarks but thin on restaurants/cafés — the bulk
// of most trips. The Google Places API (New) has user-submitted photos
// for almost every business and supports CORS for browser-side requests,
// which makes it a perfect primary source for the bottom-sheet image.
//
// The key is exposed in client JS, so apply an HTTP referrer restriction
// in the Google Cloud console (Maps Platform → API key restrictions) to
// prevent third-party reuse. Personal-trip-app risk profile is acceptable.
//
// Reference: https://developers.google.com/maps/documentation/places/web-service/text-search

const googleCache = new Map<string, string | null>()
const googleInflight = new Map<string, Promise<string | null>>()

interface GooglePlacesSearchResponse {
  places?: Array<{
    photos?: Array<{ name: string }>
  }>
}

export interface GooglePlaceLookupArgs {
  name: string
  city: string
  lat: number
  lng: number
  /**
   * Max width in pixels of the served photo. Google's photo media
   * endpoint caps the response at this width, so transfer size scales
   * predictably. Defaults to 800 — sufficient for the bottom-sheet
   * hero image without dragging multi-MB files over the wire.
   */
  maxWidth?: number
}

const DEFAULT_GOOGLE_MAX_WIDTH = 800

/** The place's first Google photo, or null when it has none. Rejects with `PhotoLookupFailed` when Google gave no answer. */
export async function lookupGooglePlacePhoto(args: GooglePlaceLookupArgs): Promise<string | null> {
  const key = import.meta.env.VITE_GOOGLE_PLACES_API_KEY as string | undefined
  if (!key) return null

  const maxWidth = args.maxWidth ?? DEFAULT_GOOGLE_MAX_WIDTH
  const cacheKey = `${args.name}|${args.city}|${args.lat.toFixed(4)},${args.lng.toFixed(4)}@${maxWidth}`
  const cached = googleCache.get(cacheKey)
  if (cached !== undefined) return cached
  const existing = googleInflight.get(cacheKey)
  if (existing) return existing

  const promise = (async () => {
    try {
      const body = {
        textQuery: `${args.name}, ${args.city}`,
        // locationBias narrows the search to the user's neighborhood so a
        // common name like "Anthracite Coffee" finds the local Seoul one
        // instead of an unrelated US business.
        locationBias: {
          circle: {
            center: { latitude: args.lat, longitude: args.lng },
            radius: 50_000,
          },
        },
        maxResultCount: 1,
      }
      const r = await runPromise(
        fetchExternal("https://places.googleapis.com/v1/places:searchText", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": key,
            // Field mask keeps the response small + cheap. We only need the
            // first photo's resource name.
            "X-Goog-FieldMask": "places.photos",
          },
          body: JSON.stringify(body),
        }).pipe(Effect.catch(() => Effect.succeed<Response | null>(null))),
      )
      if (!r) throw new PhotoLookupFailed()
      if (!r.ok) {
        if (definiteRefusal(r.status)) return null
        throw new PhotoLookupFailed()
      }
      const j = (await r.json().catch(() => {
        throw new PhotoLookupFailed()
      })) as GooglePlacesSearchResponse
      const photoName = j.places?.[0]?.photos?.[0]?.name
      if (!photoName) return null
      // Photo media endpoint redirects to the actual image URL. The
      // browser follows the redirect transparently when this URL is set
      // as <img src=...>, so we can hand the string straight to the UI.
      return `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${maxWidth}&key=${encodeURIComponent(key)}`
    } catch (error) {
      if (error instanceof PhotoLookupFailed) throw error
      return null
    }
  })()
    .then((url) => {
      googleCache.set(cacheKey, url)
      return url
    })
    .finally(() => {
      googleInflight.delete(cacheKey)
    })

  googleInflight.set(cacheKey, promise)
  return promise
}
