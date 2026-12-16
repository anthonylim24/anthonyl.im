// server/src/igPlaces/geocode.ts
import type { EnrichedPlace, LocationTag, VotedPlace, IgConfidenceBand } from './types';
import { canonicalize, levenshteinDistance, fuzzyEq } from './textMatch';
import { haversineMeters } from '../trips/geo';
import { requestDeadline } from './requestDeadline';

export interface GoogleResult {
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  types: string[];
  rating: number | null;
  userRatingCount: number;
  phone: string | null;
}

export interface KakaoResult {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  url: string;
}

/** Query context passed to a geocoding adapter. Adapters use whichever
 *  fields make sense — the Korean name typically wins on Kakao, the English
 *  on Google. Adapters can also use category as a hint (e.g., to disambiguate
 *  a restaurant from a tourist attraction with the same name). */
export interface LookupQuery {
  /** Primary (English) name as extracted by the LLM. */
  name: string;
  /** Local-script name (Korean Hangul, etc.) when the source was non-English. */
  nameRomanized?: string | null;
  city: string | null;
  /** LLM-extracted address if present — used as a fuzzy hint for the search. */
  address?: string | null;
  /** Place category — helps disambiguate. */
  category?: string;
}

/** Resolves a Google-vs-Kakao dispute via Gemini + Maps grounding.
 *  When undefined or null is returned, the geocoder falls back to the
 *  legacy behavior (use Google, flag the row). Errors thrown here are
 *  caught and treated as "could not resolve". */
export type DisputeResolver = (input: {
  name: string;
  nameRomanized?: string | null;
  city?: string | null;
  addressHint?: string | null;
  category?: string | null;
  google?: { source: 'google'; name: string; address: string; lat: number; lng: number };
  kakao?:  { source: 'kakao';  name: string; address: string; lat: number; lng: number };
}, signal?: AbortSignal) => Promise<{
  name: string;
  address: string;
  lat: number;
  lng: number;
  confidence: number;
  chose: 'google' | 'kakao' | 'gemini-new';
} | null>;

export interface GeocoderDeps {
  googleLookup: (q: LookupQuery, signal?: AbortSignal) => Promise<GoogleResult | null>;
  kakaoLookup:  (q: LookupQuery, signal?: AbortSignal) => Promise<KakaoResult | null>;
  /** Optional. When set + Google + Kakao disagree, fire this to ask
   *  Gemini (with Maps grounding) which one is right. */
  resolveDispute?: DisputeResolver;
}

export type GeocodeLog = (level: 'info'|'warn'|'error', message: string) => Promise<void> | void;

export interface GeocodeOpts {
  log?: GeocodeLog;
  signal?: AbortSignal;
}

/** A geocoded place before busyness is looked up (process.ts adds it). */
export type GeocodedPlace = Omit<EnrichedPlace, 'busyness' | 'busyness_source' | 'busyness_confidence'>;

export type Geocoder = (place: VotedPlace, tag: LocationTag | undefined, opts?: GeocodeOpts) => Promise<GeocodedPlace>;

export function withinKoreaBbox(lat: number, lng: number): boolean {
  return lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;
}

function bumpBand(b: IgConfidenceBand): IgConfidenceBand {
  return b === 'low' ? 'medium' : b === 'medium' ? 'high' : 'high';
}

const KOREA_HINT = /[\u3131-\u318E\uAC00-\uD7A3]|\b(korea|seoul|busan|jeju|incheon|daegu|daejeon|gwangju|suwon|gyeongju|gangnam|hongdae|seongsu|itaewon|myeongdong)\b/i;

/** The post itself says Korea: Hangul anywhere, or a Korean city or district. */
export function expectsKorea(p: { name: string; name_romanized?: string | null; nameRomanized?: string | null; city?: string | null; address?: string | null }): boolean {
  return [p.name, p.name_romanized, p.nameRomanized, p.city, p.address].some((text) => typeof text === 'string' && KOREA_HINT.test(text));
}

function googlePassesQualityBar(p: VotedPlace, g: GoogleResult): boolean {
  // A Korean post that resolves outside Korea is a same-name venue
  // elsewhere. Posts from anywhere else are not held to that box.
  if (expectsKorea(p) && !withinKoreaBbox(g.lat, g.lng)) return false;
  const foodOrDrink = p.category === 'restaurant' || p.category === 'cafe' || p.category === 'bar';
  if (foodOrDrink && g.userRatingCount < 10) {
    // Google can return the local-script name we queried instead of the translation.
    const googleName = canonicalize(g.name);
    if (googleName && p.name_romanized && canonicalize(p.name_romanized) === googleName) return true;
    return levenshteinDistance(canonicalize(p.name), googleName) <= 1;
  }
  return true;
}

export function createGeocoder(deps: GeocoderDeps): Geocoder {
  return async function geocode(place, tag, opts = {}) {
    const { signal } = opts;
    signal?.throwIfAborted();
    const log = opts.log ?? (async () => {});
    // IG location-tag short-circuit: if the post's embedded location tag
    // (surfaced by the metadata scraper — Bright Data or yt-dlp) has
    // coordinates and the place name fuzzy-matches, trust it without
    // a downstream Google/Kakao lookup.
    if (tag && tag.lat != null && tag.lng != null && fuzzyEq(place.name, tag.name)) {
      return {
        ...place,
        address: tag.name, lat: tag.lat, lng: tag.lng,
        google_place_id: null, phone: null, rating: null, business_types: [],
        geocode_source: 'ig-tag', geocode_kakao_id: null, geocode_disagree: false,
        confidence_band: bumpBand(place.confidence_band),
      };
    }

    const query: LookupQuery = {
      name: place.name,
      nameRomanized: place.name_romanized,
      city: place.city,
      address: place.address,
      category: place.category,
    };
    // Kakao only knows Korea: for a place anywhere else its best hit is a
    // same-name venue in Seoul, which would dispute a correct Google answer.
    const [googleRaw, kakao] = await Promise.all([
      deps.googleLookup(query, signal).catch(async (err) => {
        signal?.throwIfAborted();
        const msg = err?.message ?? String(err);
        console.warn('[ig:geocode] google failed:', msg);
        await log('warn', `Google Places lookup failed for "${place.name}": ${msg}`);
        return null;
      }),
      expectsKorea(place)
        ? deps.kakaoLookup(query, signal).catch(async (err) => {
            signal?.throwIfAborted();
            const msg = err?.message ?? String(err);
            console.warn('[ig:geocode] kakao failed:', msg);
            await log('warn', `Kakao Local lookup failed for "${place.name}": ${msg}`);
            return null;
          })
        : null,
    ]);
    signal?.throwIfAborted();
    const google = googleRaw && googlePassesQualityBar(place, googleRaw) ? googleRaw : null;

    if (google && kakao) {
      const sameName = fuzzyEq(google.name, kakao.name);
      const close = haversineMeters(google, kakao) <= 200;
      const agree = sameName && close;
      if (agree) {
        return {
          ...place,
          address: google.address, lat: google.lat, lng: google.lng,
          google_place_id: google.place_id, phone: google.phone, rating: google.rating,
          business_types: google.types,
          geocode_source: 'google+kakao',
          geocode_kakao_id: kakao.id,
          geocode_disagree: false,
          confidence_band: bumpBand(place.confidence_band),
        };
      }
      // Disagree → try the Gemini grounded resolver before falling back
      // to "trust Google, flag the row". The model gets both candidates
      // + the LLM-extracted hint and answers via Maps grounding.
      if (deps.resolveDispute) {
        try {
          const resolved = await deps.resolveDispute({
            name: place.name,
            nameRomanized: place.name_romanized,
            city: place.city,
            addressHint: place.address,
            category: place.category,
            google: { source: 'google', name: google.name, address: google.address, lat: google.lat, lng: google.lng },
            kakao:  { source: 'kakao',  name: kakao.name,  address: kakao.address,  lat: kakao.lat,  lng: kakao.lng },
          }, signal);
          signal?.throwIfAborted();
          if (resolved && resolved.confidence >= 0.5) {
            await log('info',
              `Gemini resolved geocode dispute for "${place.name}": chose=${resolved.chose} conf=${resolved.confidence}`);
            // When the model picks Google, keep Google's enrichment
            // (place_id, phone, rating, types) — they're real metadata
            // tied to a specific Maps entry. When it picks Kakao or a
            // brand-new location, those Google-only fields no longer
            // apply.
            const keepGoogleMeta = resolved.chose === 'google';
            return {
              ...place,
              address: resolved.address,
              lat: resolved.lat,
              lng: resolved.lng,
              google_place_id: keepGoogleMeta ? google.place_id : null,
              phone: keepGoogleMeta ? google.phone : null,
              rating: keepGoogleMeta ? google.rating : null,
              business_types: keepGoogleMeta ? google.types : [],
              geocode_source: 'gemini-grounded',
              geocode_kakao_id: resolved.chose === 'kakao' ? kakao.id : null,
              geocode_disagree: false,
            };
          }
          await log('warn',
            `Gemini resolver returned low-confidence (${resolved?.confidence ?? 'null'}) for "${place.name}"; falling back to Google + disagree flag`);
        } catch (err) {
          signal?.throwIfAborted();
          const msg = err instanceof Error ? err.message : String(err);
          await log('warn', `Gemini resolver failed for "${place.name}": ${msg.slice(0, 120)}`);
        }
      }
      // Resolver unavailable or low-confidence: legacy behavior — use
      // Google's coords and flag the row for manual review.
      return {
        ...place,
        address: google.address, lat: google.lat, lng: google.lng,
        google_place_id: google.place_id, phone: google.phone, rating: google.rating,
        business_types: google.types,
        geocode_source: 'google',
        geocode_kakao_id: kakao.id,
        geocode_disagree: true,
        confidence_band: 'low',
      };
    }
    if (google) {
      return {
        ...place,
        address: google.address, lat: google.lat, lng: google.lng,
        google_place_id: google.place_id, phone: google.phone, rating: google.rating,
        business_types: google.types,
        geocode_source: 'google', geocode_kakao_id: null, geocode_disagree: false,
      };
    }
    if (kakao) {
      return {
        ...place,
        address: kakao.address, lat: kakao.lat, lng: kakao.lng,
        google_place_id: null, phone: null, rating: null, business_types: [],
        geocode_source: 'kakao', geocode_kakao_id: kakao.id, geocode_disagree: false,
      };
    }
    // Both geocoders failed — but if the LLM extracted an explicit address from
    // the source text, surface it. Better than dropping the only useful field.
    return {
      ...place,
      address: place.address ?? null,
      lat: null, lng: null,
      google_place_id: null, phone: null, rating: null, business_types: [],
      geocode_source: null, geocode_kakao_id: null, geocode_disagree: false,
    };
  };
}

// Real adapters — used in production. Tests inject mocks.

/** Build the ordered list of query strings to try against Google Places. */
function googleQueries(q: LookupQuery): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => {
    const v = s.trim();
    if (v && !seen.has(v)) {
      out.push(v);
      seen.add(v);
    }
  };
  // 1. English name + city — most precise for travelers
  if (q.city) push(`${q.name}, ${q.city}`);
  // 2. English name + LLM-supplied address (great hint when present)
  if (q.address) push(`${q.name}, ${q.address}`);
  // 3. Local-script name (Korean Hangul) + city — sometimes Google indexes
  //    a venue under its Korean name first
  if (q.nameRomanized) {
    push(q.city ? `${q.nameRomanized}, ${q.city}` : q.nameRomanized);
  }
  // 4. Bare English name — last resort
  push(q.name);
  return out;
}

/** Build the ordered list of query strings to try against Kakao Local. */
function kakaoQueries(q: LookupQuery): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => {
    const v = s.trim();
    if (v && !seen.has(v)) {
      out.push(v);
      seen.add(v);
    }
  };
  // Kakao is a KR-native API — Korean name wins here.
  if (q.nameRomanized) {
    push(q.city ? `${q.nameRomanized} ${q.city}` : q.nameRomanized);
  }
  if (q.city) push(`${q.name} ${q.city}`);
  if (q.address) push(q.address);
  push(q.name);
  return out;
}

export function realGoogleLookup(apiKey: string, f = fetch) {
  return async (q: LookupQuery, signal?: AbortSignal): Promise<GoogleResult | null> => {
    if (!apiKey) {
      throw new Error('GOOGLE_MAPS_API_KEY not configured');
    }
    const searchUrl = 'https://places.googleapis.com/v1/places:searchText';
    const headers = {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'places.id,places.displayName,places.formattedAddress,places.location,places.types,' +
        'places.rating,places.userRatingCount,places.internationalPhoneNumber',
    };
    // Capture the FIRST persistent API error (e.g. 403 referrer-blocked) so
    // we can re-throw it if no query variant succeeds. "Place not found" (200
    // with empty places[]) is treated as a soft miss — keep trying variants.
    let persistentError: { status: number; reason?: string; message: string } | null = null;
    for (const textQuery of googleQueries(q)) {
      const r = await f(searchUrl, {
        method: 'POST',
        headers,
        // Bias toward Korea only when the post points there; otherwise let
        // the query (name + city) find the venue wherever it is.
        body: JSON.stringify({ textQuery, ...(expectsKorea(q) ? { regionCode: 'KR' } : {}), languageCode: 'en' }),
        signal: requestDeadline(15_000, signal),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        // Parse the Google error envelope to expose a clean message
        let reason: string | undefined;
        try {
          const parsed = JSON.parse(body) as { error?: { details?: Array<{ reason?: string }>; message?: string } };
          reason = parsed.error?.details?.[0]?.reason;
        } catch { /* not JSON */ }
        const msg = `${r.status} ${reason ?? 'http error'}`;
        console.warn(`[ig:geocode:google] ${msg} for query="${textQuery}"`);
        if (!persistentError) persistentError = { status: r.status, reason, message: msg };
        // 403 (auth / referrer / billing) won't be fixed by another query — bail fast
        if (r.status === 403 || r.status === 401) break;
        continue;
      }
      const data = (await r.json()) as { places?: any[] };
      const top = data.places?.[0];
      if (!top) continue;
      return {
        place_id: String(top.id),
        name: top.displayName?.text ?? '',
        address: top.formattedAddress ?? '',
        lat: top.location?.latitude ?? 0,
        lng: top.location?.longitude ?? 0,
        types: top.types ?? [],
        rating: top.rating ?? null,
        userRatingCount: top.userRatingCount ?? 0,
        phone: top.internationalPhoneNumber ?? null,
      };
    }
    if (persistentError) {
      // Re-throw so the per-job logger can surface it. Returning null here
      // would hide config issues (referrer-blocked key, no billing, etc.).
      const e = new Error(`Google Places ${persistentError.message}` +
        (persistentError.reason === 'API_KEY_HTTP_REFERRER_BLOCKED'
          ? ' — your GOOGLE_MAPS_API_KEY is restricted to HTTP referrers. ' +
            'Server-side calls need an IP-restricted or unrestricted key. ' +
            'Fix in Google Cloud Console → Credentials.'
          : ''));
      throw e;
    }
    return null;
  };
}

export function realKakaoLookup(apiKey: string, f = fetch) {
  return async (q: LookupQuery, signal?: AbortSignal): Promise<KakaoResult | null> => {
    if (!apiKey) return null;
    for (const query of kakaoQueries(q)) {
      const url = new URL('https://dapi.kakao.com/v2/local/search/keyword.json');
      url.searchParams.set('query', query);
      const r = await f(url.toString(), {
        headers: { Authorization: `KakaoAK ${apiKey}` },
        signal: requestDeadline(15_000, signal),
      });
      if (!r.ok) {
        console.warn(`[ig:geocode:kakao] ${r.status} for query="${query}"`);
        continue;
      }
      const data = (await r.json()) as { documents?: Array<{
        id: string; place_name: string; road_address_name?: string; address_name: string;
        x: string; y: string; place_url: string;
      }>; };
      const d = data.documents?.[0];
      if (!d) continue;
      return {
        id: d.id,
        name: d.place_name,
        address: d.road_address_name || d.address_name,
        lat: Number(d.y),
        lng: Number(d.x),
        url: d.place_url,
      };
    }
    return null;
  };
}
