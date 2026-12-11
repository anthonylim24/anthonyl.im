// The app's Gemini plumbing (model choice and fallback, thinking levels, one
// transient retry) and the importer's Gemini readers: the text extractor, the
// geocode-dispute resolver, the video transcriber and the video and carousel
// analyzers. Each needs only GEMINI_API_KEY (Maps grounding is bundled) and
// raw fetch, no SDK.
import type { ExtractionBundle, IgPlaceCategory, IgSignalSource, PostPayload, VotedPlace } from './types';
import { mostConfident, RetryableError } from './types';
import { renderBundle, SYSTEM_PROMPT } from './extractPlaces';
import { expectsKorea, withinKoreaBbox } from './geocode';
import { textFromGeminiParts, type GeminiPart } from '../geminiStream';
import { stat } from 'node:fs/promises';
import { requestDeadline } from './requestDeadline';

// ─── Enum coercion ────────────────────────────────────────────────────
//
// Gemini occasionally invents sensible-but-out-of-schema enum values
// like `category: "bakery"` or `signal_source: "image"`. The DB enums
// reject those (Postgres 22P02), which used to kill the entire save
// even though the other 9-of-10 rows were valid. Map common synonyms
// here so the model's intent survives the round trip, falling back to
// the schema's catch-all (`other` / `caption`) for anything we don't
// recognise. Centralised so the carousel + video + text extractors all
// share the same mapping.

const VALID_CATEGORIES = new Set<IgPlaceCategory>([
  'restaurant', 'cafe', 'bar', 'shopping', 'activity', 'hotel', 'landmark', 'other',
]);

const CATEGORY_ALIASES: Record<string, IgPlaceCategory> = {
  // restaurant family
  food: 'restaurant', eatery: 'restaurant', diner: 'restaurant', bistro: 'restaurant',
  steakhouse: 'restaurant', kbbq: 'restaurant', barbecue: 'restaurant', bbq: 'restaurant',
  // cafe family
  bakery: 'cafe', patisserie: 'cafe', coffee: 'cafe', coffeeshop: 'cafe',
  'coffee shop': 'cafe', dessert: 'cafe', teahouse: 'cafe', 'tea house': 'cafe',
  // bar family
  pub: 'bar', speakeasy: 'bar', club: 'bar', nightclub: 'bar', lounge: 'bar',
  cocktail: 'bar', wine: 'bar', winebar: 'bar', brewery: 'bar',
  // shopping family
  store: 'shopping', shop: 'shopping', boutique: 'shopping', mall: 'shopping',
  market: 'shopping', flagship: 'shopping', retail: 'shopping',
  // activity family
  experience: 'activity', attraction: 'activity', spa: 'activity', salon: 'activity',
  clinic: 'activity', studio: 'activity', class: 'activity', workshop: 'activity',
  tour: 'activity',
  // hotel family
  resort: 'hotel', inn: 'hotel', hostel: 'hotel', lodging: 'hotel',
  // landmark family
  museum: 'landmark', gallery: 'landmark', park: 'landmark', temple: 'landmark',
  monument: 'landmark', beach: 'landmark', viewpoint: 'landmark', shrine: 'landmark',
  palace: 'landmark', tower: 'landmark', bridge: 'landmark',
};

export function coerceCategory(input: unknown): IgPlaceCategory {
  if (typeof input !== 'string') return 'other';
  const lower = input.toLowerCase().trim();
  if (VALID_CATEGORIES.has(lower as IgPlaceCategory)) return lower as IgPlaceCategory;
  return CATEGORY_ALIASES[lower] ?? 'other';
}

const VALID_SIGNAL_SOURCES = new Set<IgSignalSource>([
  'caption', 'transcript', 'ocr', 'location_tag', 'multiple', 'comment',
]);

const SIGNAL_SOURCE_ALIASES: Record<string, IgSignalSource> = {
  image: 'ocr', slide: 'ocr', frame: 'ocr', visual: 'ocr', screenshot: 'ocr',
  audio: 'transcript', voice: 'transcript', speech: 'transcript',
  text: 'caption', description: 'caption', post: 'caption',
  tag: 'location_tag', location: 'location_tag',
  combined: 'multiple', merged: 'multiple', mixed: 'multiple',
};

export function coerceSignalSource(input: unknown, fallback: IgSignalSource = 'caption'): IgSignalSource {
  if (typeof input !== 'string') return fallback;
  const lower = input.toLowerCase().trim();
  if (VALID_SIGNAL_SOURCES.has(lower as IgSignalSource)) return lower as IgSignalSource;
  return SIGNAL_SOURCE_ALIASES[lower] ?? fallback;
}

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Single source of truth for which Gemini model every Gemini surface uses
 *  (Lim's chat, IG text/video/carousel extraction, geocode dispute
 *  resolution, busyness, concierge chat, trips generation and review).
 *  Override with the `GEMINI_MODEL` env var; per-call `model` overrides on
 *  the factories still work.
 *
 *  Gemini 4 Neon limits that matter here (probed 2026-11-20): thinking
 *  level MINIMAL is a 400, and a request's history may not end on a model
 *  turn. */
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-neon'

/** Previous app model. Used automatically when the primary model is not
 *  available to this API key (404, or a 400 that names the model), so a
 *  staged rollout or a regional gap degrades instead of breaking AI. */
export const GEMINI_FALLBACK_MODEL = 'gemini-3.8-flash'

let primaryModelUnavailable = false

/** True when a response says "this key cannot use this model" rather than
 *  "this request is wrong". Only then is the older model worth trying. */
export async function isModelUnavailable(res: Response): Promise<boolean> {
  if (res.status === 404) return true
  if (res.status !== 400 && res.status !== 403) return false
  const body = await res.clone().text().catch(() => '')
  return /models\/[\w.-]+ is not (found|supported)|model (is )?not (found|supported|available)|unknown model|not available in your (country|region)/i.test(body)
}

/** Rewrite a `…/models/<primary>:method` URL to the fallback model. */
function fallbackUrl(url: string): string | null {
  const primary = `/models/${GEMINI_MODEL}:`
  if (GEMINI_MODEL === GEMINI_FALLBACK_MODEL || !url.includes(primary)) return null
  return url.replace(primary, `/models/${GEMINI_FALLBACK_MODEL}:`)
}

/**
 * Fetch a Gemini endpoint on the app model, stepping down to the previous
 * model when the primary is unavailable to this key. Once that happens the
 * process stops trying the primary (no doubled latency on every call).
 */
export async function fetchGeminiModel(
  f: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const alt = fallbackUrl(url)
  if (alt && primaryModelUnavailable) return f(alt, init)
  const res = await f(url, init)
  if (!alt || res.ok || !(await isModelUnavailable(res))) return res
  await res.text().catch(() => {})
  primaryModelUnavailable = true
  console.warn(`[gemini] ${GEMINI_MODEL} is unavailable to this key; using ${GEMINI_FALLBACK_MODEL}`)
  return f(alt, init)
}

/** Test seam: forget that the primary model was unavailable. */
export function resetGeminiModelFallback(): void {
  primaryModelUnavailable = false
}

/** Thinking levels. Neon accepts low / medium / high / xhigh and rejects
 *  `minimal` (as 3.7 Flash did), so `minimal` maps to `low` and every
 *  Gemini surface stays valid on both the app model and the fallback. */
export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high'

export function geminiThinking(level: GeminiThinkingLevel = 'low'): {
  thinkingLevel: Exclude<GeminiThinkingLevel, 'minimal'>
} {
  if (level === 'minimal') return { thinkingLevel: 'low' }
  return { thinkingLevel: level }
}

/** Status codes Google documents as transient on Generative Language API.
 *  https://ai.google.dev/gemini-api/docs/troubleshooting */
const TRANSIENT_5XX = new Set([500, 502, 503, 504]);

/**
 * `fetchGeminiModel` with one retry on a transient 5xx: Google's "Internal
 * error encountered" is intermittent, and a short wait and one more try beats
 * failing through to a slower backup. The wait ends early, with the signal's
 * reason, when the request's signal aborts. A 429 is not retried here.
 */
export async function fetchGeminiWithTransientRetry(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const first = await fetchGeminiModel(fetchImpl, url, init);
  if (!TRANSIENT_5XX.has(first.status)) return first;
  await first.text().catch(() => {});
  await delay(800, init.signal);
  return fetchGeminiModel(fetchImpl, url, init);
}

/** Wait `ms`, or reject with the signal's reason as soon as it aborts. */
export function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The Instagram importer's model: every Gemini read of a post (video and
 * carousel analysis, text extraction, transcription, geocode disputes,
 * busyness). Hydrogen costs half of what Neon does per token. Override with
 * `IG_GEMINI_MODEL`; the rest of the app stays on `GEMINI_MODEL`.
 */
export const IG_GEMINI_MODEL = process.env.IG_GEMINI_MODEL?.trim() || 'gemini-4-hydrogen'

/** Importer models that refused a request shape for good (no such model, or no such tool on it). */
const importerModelRefused = new Set<string>()
/** Test seam. */
export const resetImporterModelFallback = (): void => importerModelRefused.clear()

/** Output-token caps for the importer's requests (thinking included), so a
 *  post cannot make the model write without end. The analyzers copy a whole
 *  transcript and every on-screen text, so they get the most room. */
export const IG_MAX_OUTPUT_TOKENS = { analyzer: 32_768, transcript: 16_384, extract: 8_192, resolver: 4_096 } as const;

const REFUSED_FOR_GOOD = /not (?:supported|enabled|available)|unsupported|unknown (?:model|tool|field)/i

/**
 * `generateContent` on the importer's model, with the app model behind it.
 * The importer sends video with Maps grounding, which a cheaper model may
 * refuse where the app model accepts it. A request the importer's model
 * rejects (400, 403, 404) is sent again to `GEMINI_MODEL`, so a job is never
 * worse off than before the switch; when the rejection says the model or the
 * tool is not there, later calls skip the first try. Each step-down is logged
 * with the reason. 429s and 5xx are the caller's, as before.
 */
export async function fetchImporterModel(
  f: typeof fetch,
  model: string,
  init: RequestInit,
  what = 'call',
): Promise<Response> {
  const url = (m: string) => `${GEMINI_BASE}/models/${m}:generateContent`
  if (model === GEMINI_MODEL || importerModelRefused.has(model)) return fetchGeminiWithTransientRetry(url(GEMINI_MODEL), init, f)
  const res = await fetchGeminiWithTransientRetry(url(model), init, f)
  if (res.status !== 400 && res.status !== 403 && res.status !== 404) return res
  const body = await res.text().catch(() => '')
  const forGood = res.status === 404 || REFUSED_FOR_GOOD.test(body)
  if (forGood) importerModelRefused.add(model)
  console.warn(
    `[ig:gemini] ${model} refused the ${what} request (${res.status}: ${body.replace(/\s+/g, ' ').slice(0, 160)}); ` +
      `using ${GEMINI_MODEL}${forGood ? ' from now on' : ' for this one'}`,
  )
  return fetchGeminiWithTransientRetry(url(GEMINI_MODEL), init, f)
}

/**
 * One generateContent request and the visible text of its answer. A 429 is
 * a RetryableError (the worker requeues the job after Retry-After); any other
 * failure is an Error naming the call (`what`), e.g. "gemini extract 500: …".
 */
async function generateText(opts: {
  apiKey: string;
  model: string;
  what: string;
  body: object;
  signal: AbortSignal;
  fetch: typeof fetch;
  /** Reject a reply cut off by `maxOutputTokens` instead of returning it, so
   *  the caller's fallback runs rather than reading half an answer. */
  rejectCapped?: boolean;
}): Promise<string> {
  const r = await fetchImporterModel(opts.fetch, opts.model, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
    body: JSON.stringify(opts.body),
    signal: opts.signal,
  }, opts.what);
  if (r.status === 429) {
    const retryAfter = Number(r.headers.get('retry-after')) * 1000 || 60_000;
    throw new RetryableError(`gemini ${opts.what} rate-limited`, retryAfter);
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`gemini ${opts.what} ${r.status}: ${body.slice(0, 200)}`);
  }
  const j = await r.json() as { candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }> };
  if (opts.rejectCapped && j.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
    throw new Error(`gemini ${opts.what} reply hit its output cap`);
  }
  return textFromGeminiParts(j.candidates?.[0]?.content?.parts);
}

export interface GeminiExtractorDeps {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}

export type GeminiExtractor = (bundle: ExtractionBundle, signal?: AbortSignal) => Promise<VotedPlace[]>;

/**
 * Last-resort text extractor. Gemini with Maps grounding so it can confirm
 * whether vague mentions ("the chicken place near Hannam") resolve to a
 * real, addressable venue. Single pass — no self-consistency voting (we're
 * already on the cold fallback path, more API calls aren't worth it).
 * Confidence is taken at face value and mapped to bands.
 */
export function createGeminiExtractor(deps: GeminiExtractorDeps): GeminiExtractor {
  const f = deps.fetch ?? fetch;
  const model = deps.model ?? IG_GEMINI_MODEL;
  return async (bundle, signal) => {
    const text = await generateText({
      apiKey: deps.apiKey, model, fetch: f, what: 'extract',
      body: {
        contents: [{ role: 'user', parts: [{ text: `${SYSTEM_PROMPT}\n\n${renderBundle(bundle)}` }] }],
        tools: [{ googleMaps: {} }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: IG_MAX_OUTPUT_TOKENS.extract,
          // Low thinking: enough to resolve ambiguous venues via Maps
          // grounding without the latency of medium/high.
          thinkingConfig: geminiThinking('low'),
        },
      },
      signal: requestDeadline(45_000, signal),
    });
    return parseGeminiPlaces(text);
  };
}

// ─── Geocode-dispute resolver ──────────────────────────────────────────
//
// When Google Places and Kakao Local return locations that disagree
// (different name OR > 200 m apart), we used to flag the row as
// `geocode_disagree=true` and surface a red banner to the user. Now we
// run a single Gemini call with Maps grounding, give the model both
// candidates plus the LLM-extracted hint, and ask it to pick (or
// override with) the canonical venue. Same factory is used live during
// ingestion AND retroactively by the backfill script.

export interface GeminiResolverCandidate {
  source: 'google' | 'kakao';
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface GeminiResolveInput {
  name: string;
  nameRomanized?: string | null;
  city?: string | null;
  /** LLM-extracted address hint from the source text. */
  addressHint?: string | null;
  category?: string | null;
  /** Either candidate may be omitted (e.g. backfill, where the original
   *  Kakao result wasn't preserved on the DB row). */
  google?: GeminiResolverCandidate | null;
  kakao?:  GeminiResolverCandidate | null;
}

export interface GeminiResolveResult {
  /** Canonical English-first name as confirmed by Maps grounding. */
  name: string;
  /** Canonical street address. */
  address: string;
  lat: number;
  lng: number;
  /** 0..1 — how confidently the model believes this is the right venue. */
  confidence: number;
  /** Which input the model accepted; "gemini-new" means it overrode both
   *  with a different ground-truth location it found via grounding. */
  chose: 'google' | 'kakao' | 'gemini-new';
}

export interface GeminiResolverDeps {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}

export type GeminiPlaceResolver = (input: GeminiResolveInput, signal?: AbortSignal) => Promise<GeminiResolveResult | null>;

export function createGeminiPlaceResolver(deps: GeminiResolverDeps): GeminiPlaceResolver {
  const f = deps.fetch ?? fetch;
  const model = deps.model ?? IG_GEMINI_MODEL;
  return async (input, signal) => {
    const korea = expectsKorea({ ...input, address: input.addressHint });
    const text = await generateText({
      apiKey: deps.apiKey, model, fetch: f, what: 'geocode resolver',
      body: {
        contents: [{ role: 'user', parts: [{ text: buildResolverPrompt(input, korea) }] }],
        tools: [{ googleMaps: {} }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: IG_MAX_OUTPUT_TOKENS.resolver,
          // Low temp + low thinking: precision pick A/B/C, not creative.
          thinkingConfig: geminiThinking('low'),
        },
      },
      signal: requestDeadline(45_000, signal),
    });
    return parseResolverOutput(text, korea);
  };
}

function buildResolverPrompt(input: GeminiResolveInput, korea: boolean): string {
  const sections: string[] = [];
  sections.push(
    `You are resolving a geographic dispute for a place${korea ? ' in South Korea' : ''}. ` +
    `Use Google Maps grounding to determine the correct venue and return its coordinates.`,
  );
  const placeBits: string[] = [];
  placeBits.push(`name: "${input.name}"`);
  if (input.nameRomanized && input.nameRomanized !== input.name) {
    placeBits.push(`local-script name: "${input.nameRomanized}"`);
  }
  if (input.city) placeBits.push(`city: ${input.city}`);
  if (input.category) placeBits.push(`category: ${input.category}`);
  if (input.addressHint) placeBits.push(`address hint from source text: "${input.addressHint}"`);
  sections.push(`PLACE:\n  ${placeBits.join('\n  ')}`);

  if (input.google) {
    sections.push(
      `CANDIDATE A — Google Places:\n  name: "${input.google.name}"\n  address: "${input.google.address}"\n  lat/lng: ${input.google.lat}, ${input.google.lng}`,
    );
  }
  if (input.kakao) {
    sections.push(
      `CANDIDATE B — Kakao Local:\n  name: "${input.kakao.name}"\n  address: "${input.kakao.address}"\n  lat/lng: ${input.kakao.lat}, ${input.kakao.lng}`,
    );
  }
  sections.push(
    `Pick the correct venue. If either A or B matches the canonical Maps entry, choose it; ` +
    `otherwise return the actual location you find via grounding (chose: "gemini-new"). ` +
    `Return JSON ONLY — no fencing, no preamble:\n` +
    `{\n` +
    `  "name": "<canonical English name>",\n` +
    `  "address": "<canonical street address>",\n` +
    `  "lat": <number>,\n` +
    `  "lng": <number>,\n` +
    `  "confidence": <0..1>,\n` +
    `  "chose": "google" | "kakao" | "gemini-new"\n` +
    `}`,
  );
  return sections.join('\n\n');
}

/** Longest model reply the importer will parse. The requests cap their output
 *  tokens (IG_MAX_OUTPUT_TOKENS); this bounds the parse whatever comes back. */
export const MAX_REPLY_CHARS = 256_000;

/** The `{…}` from the first `{` to the last `}` in a model's answer (often
 *  wrapped in ```json fences), parsed; null when there is none, the reply is
 *  too long, or it is not JSON. Found with indexOf, never a backtracking
 *  regex: the reply is untrusted and parsed on the server's event loop. */
export function jsonObjectIn(text: string): Record<string, unknown> | null {
  if (text.length > MAX_REPLY_CHARS) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** A coordinate the model wrote as a number or a numeric string; null for
 *  anything else (`Number(null)` and `Number('')` are 0, a real place). */
function coordinate(value: unknown): number | null {
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value)
    : NaN;
  return Number.isFinite(n) ? n : null;
}

function parseResolverOutput(text: string, korea: boolean): GeminiResolveResult | null {
  const parsed = jsonObjectIn(text);
  if (!parsed) return null;
  const lat = coordinate(parsed.lat);
  const lng = coordinate(parsed.lng);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  // A Korean post that resolves outside Korea is a same-name venue elsewhere.
  if (korea && !withinKoreaBbox(lat, lng)) return null;
  const name = typeof parsed.name === 'string' ? parsed.name : '';
  const address = typeof parsed.address === 'string' ? parsed.address : '';
  if (!name || !address) return null;
  const conf = typeof parsed.confidence === 'number' ? parsed.confidence : 0.7;
  const chose = parsed.chose === 'google' || parsed.chose === 'kakao' || parsed.chose === 'gemini-new'
    ? parsed.chose : 'gemini-new';
  return { name, address, lat, lng, confidence: conf, chose };
}

const NAME_MAX = 200;
const CITY_MAX = 120;
const ADDRESS_MAX = 300;
const QUOTE_MAX = 300;

/** A text field as the model wrote it: a string (trimmed) or a number, capped
 *  at `max`; null for anything else or nothing. */
function textField(value: unknown, max: number): string | null {
  const text = typeof value === 'string' ? value.trim()
    : typeof value === 'number' && Number.isFinite(value) ? String(value)
    : '';
  return text ? text.slice(0, max) : null;
}

/**
 * One place from a Gemini answer, as a single-vote VotedPlace; null when the
 * entry is not a place (no name, not an object). Every field is checked:
 * the model's JSON is untrusted, and one bad entry must cost only itself.
 */
function cleanPlace(raw: unknown, defaultSource: IgSignalSource): VotedPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const name = typeof p.name === 'string' ? textField(p.name, NAME_MAX) : null;
  if (!name) return null;
  const said = typeof p.confidence === 'number' && Number.isFinite(p.confidence)
    ? p.confidence
    : confidenceFromWord(String(p.confidence ?? 'medium'));
  const confidence = Math.min(1, Math.max(0, said));
  return {
    name,
    name_romanized: textField(p.name_romanized, NAME_MAX),
    city: textField(p.city, CITY_MAX),
    address: textField(p.address, ADDRESS_MAX),
    category: coerceCategory(p.category),
    confidence,
    is_subject: p.is_subject === true,
    supporting_quote: textField(p.supporting_quote, QUOTE_MAX) ?? '',
    signal_source: coerceSignalSource(p.signal_source, defaultSource),
    vote_count: 1,
    confidence_band: confidence >= 0.8 ? 'high' : confidence >= 0.5 ? 'medium' : 'low',
  };
}

/** The answer's places, cleaned, at most MAX_PLACES_PER_POST (the most
 *  confident). */
function cleanPlaces(raw: unknown, defaultSource: IgSignalSource): VotedPlace[] {
  if (!Array.isArray(raw)) return [];
  return mostConfident(raw.flatMap((p) => cleanPlace(p, defaultSource) ?? []));
}

export function parseGeminiPlaces(text: string): VotedPlace[] {
  return cleanPlaces(jsonObjectIn(text)?.places, 'caption');
}

function confidenceFromWord(s: string): number {
  const w = s.toLowerCase();
  if (w.includes('high') || w.includes('certain')) return 0.9;
  if (w.includes('medium')) return 0.7;
  if (w.includes('low')) return 0.4;
  return 0.6;
}

// ─── Video transcriber fallback ─────────────────────────────────────────────

export interface GeminiVideoTranscriberDeps {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}

export type GeminiVideoTranscriber = (videoPath: string, signal?: AbortSignal) => Promise<string>;

/**
 * Uploads a local video file via Gemini's resumable Files API, polls until
 * processed, and asks the model for a verbatim transcript. Returns the
 * transcript text (the extractor pipeline takes it from there).
 *
 * Latency budget: upload ~5-15s for a 5-10 MB reel, processing ~5-15s,
 * generation ~5-15s. Plan on 20-45s total — slower than Groq Whisper
 * (~5s) but only invoked when Groq is rate-limited.
 */
export function createGeminiVideoTranscriber(deps: GeminiVideoTranscriberDeps): GeminiVideoTranscriber {
  const f = deps.fetch ?? fetch;
  const model = deps.model ?? IG_GEMINI_MODEL;

  return async (videoPath, signal) => {
    const fileUri = await uploadFile(deps.apiKey, videoPath, 'video/mp4', f, signal);
    const text = await generateText({
      apiKey: deps.apiKey, model, fetch: f, what: 'video',
      body: {
        contents: [{
          role: 'user',
          parts: [
            { text: 'Transcribe every spoken word in this video verbatim. ' +
                    'Keep each language as spoken (do not translate). ' +
                    'Return ONLY the transcript text — no preamble, no labels, no timestamps.' },
            { file_data: { mime_type: 'video/mp4', file_uri: fileUri } },
          ],
        }],
        generationConfig: { temperature: 0.0, maxOutputTokens: IG_MAX_OUTPUT_TOKENS.transcript },
      },
      signal: signal ?? AbortSignal.timeout(120_000),
    });
    return text.trim();
  };
}

const FILE_POLL_FIRST_MS = 300;
const FILE_POLL_MAX_MS = 1500;

async function uploadFile(
  apiKey: string,
  filePath: string,
  mimeType: string,
  f: typeof fetch,
  signal?: AbortSignal,
): Promise<string> {
  const { size } = await stat(filePath);
  // Step 1: start resumable upload, get the per-upload URL.
  const initR = await f('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'ig-worker-video' } }),
    signal,
  });
  if (!initR.ok) {
    throw new Error(`gemini upload init ${initR.status}: ${(await initR.text()).slice(0, 200)}`);
  }
  const uploadUrl = initR.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('gemini upload: no upload URL returned');

  // Step 2: stream the bytes straight from disk (a BunFile body is sent
  // without being read into memory; the old readFile + Uint8Array copy held
  // the video twice).
  const upR = await f(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(size),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: Bun.file(filePath),
    signal,
  });
  if (!upR.ok) throw new Error(`gemini upload ${upR.status}: ${(await upR.text()).slice(0, 200)}`);
  const meta = await upR.json() as { file?: { name?: string; uri?: string; state?: string } };
  if (!meta.file?.uri || !meta.file.name) throw new Error('gemini upload: missing file uri/name');

  // Step 3: poll for ACTIVE. Files are usually ready in 2-10s; cap at 60s.
  // The first checks come quickly and then ease off: at a fixed 1.5 s the
  // job waited, on average, 750 ms past the moment the file was ready.
  let state = meta.file.state;
  const fileName = meta.file.name;
  const deadline = Date.now() + 60_000;
  let wait = FILE_POLL_FIRST_MS;
  while (state === 'PROCESSING') {
    if (Date.now() > deadline) throw new Error('gemini upload: file PROCESSING > 60s');
    await delay(wait, signal);
    wait = Math.min(FILE_POLL_MAX_MS, Math.round(wait * 1.5));
    const sR = await f(`${GEMINI_BASE}/${fileName}`, {
      headers: { 'x-goog-api-key': apiKey },
      signal,
    });
    if (!sR.ok) throw new Error(`gemini file poll ${sR.status}`);
    const sJ = await sR.json() as { state?: string };
    state = sJ.state;
  }
  if (state !== 'ACTIVE') throw new Error(`gemini upload: unexpected file state ${state}`);
  return meta.file.uri;
}

// ─── Video analyzer (primary path for video posts) ─────────────────────────

export interface GeminiVideoAnalyzeResult {
  transcript: string;
  ocrText: string;
  places: VotedPlace[];
}

export interface GeminiVideoAnalyzerDeps {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}

export type GeminiVideoAnalyzer = (
  post: PostPayload,
  videoPath: string,
  signal?: AbortSignal,
) => Promise<GeminiVideoAnalyzeResult>;

/**
 * One-shot video understanding: uploads the local video file and asks
 * the configured Gemini model (see GEMINI_MODEL) for transcript +
 * on-screen text (OCR) + structured places in a single generateContent
 * call, with Maps grounding enabled.
 *
 * Wired as the PRIMARY video-processing path in buildBundle.ts. If this
 * call succeeds, we skip the Groq Whisper + ffmpeg-frames + Google Vision
 * OCR pipeline entirely. On failure (429, quota, parse error), the
 * existing pipeline takes over.
 *
 * Latency budget: 15-45s end-to-end (upload + processing + generation).
 * Slower per-call than running the legacy pipeline in parallel, but
 * delivers richer extraction quality — the model sees the video + audio
 * + caption together and can ground place names against Maps.
 */
export function createGeminiVideoAnalyzer(deps: GeminiVideoAnalyzerDeps): GeminiVideoAnalyzer {
  const f = deps.fetch ?? fetch;
  const model = deps.model ?? IG_GEMINI_MODEL;
  return async (post, videoPath, signal) => {
    const fileUri = await uploadFile(deps.apiKey, videoPath, 'video/mp4', f, signal);
    const text = await generateText({
      apiKey: deps.apiKey, model, fetch: f, what: 'video analyzer', rejectCapped: true,
      body: {
        contents: [{
          role: 'user',
          parts: [
            { text: buildAnalyzerPrompt(post) },
            { file_data: { mime_type: 'video/mp4', file_uri: fileUri } },
          ],
        }],
        tools: [{ googleMaps: {} }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: IG_MAX_OUTPUT_TOKENS.analyzer,
          // Medium thinking for multimodal planning (audio + frames +
          // caption + grounding). Minimal/low occasionally short-circuits OCR.
          thinkingConfig: geminiThinking('medium'),
        },
      },
      signal: signal ?? AbortSignal.timeout(180_000),
    });
    return parseAnalyzerOutput(text);
  };
}

// ─── Carousel analyzer (primary path for multi-image posts) ───────────────

export interface GeminiCarouselAnalyzeResult {
  ocrText: string;
  places: VotedPlace[];
}

export interface GeminiCarouselAnalyzerDeps {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  /** Hard cap on how many images we'll upload per post. Keeps the API
   *  payload bounded and the call latency tight. Default 12 — wide
   *  enough for typical "Seoul restaurants round-up" carousels (most
   *  have 5-10 slides) while staying under the 60-second analyzer budget. */
  maxImages?: number;
}

export type GeminiCarouselAnalyzer = (
  post: PostPayload,
  imagePaths: string[],
  signal?: AbortSignal,
) => Promise<GeminiCarouselAnalyzeResult>;

/**
 * One-shot carousel understanding: uploads every (up-to-maxImages) image
 * via the Files API, then asks Gemini to read each slide's on-screen text
 * and return both the joined OCR and a structured list of places, with
 * Maps grounding turned on.
 *
 * Why this exists: many Korea-trip carousels are "10 Seoul restaurants
 * I loved" lists, with the restaurant name + neighborhood burned into
 * each slide. The legacy carousel path (Google Vision OCR per slide →
 * gpt-oss-120b) loses the visual context — the model sees a flat OCR
 * blob with no idea which lines belong to which slide, and no way to
 * infer "these are all Seoul restaurants" from the imagery alone. The
 * Gemini analyzer reads each slide as a unit with the caption + location
 * tag as context and grounds names against Maps.
 *
 * Latency budget: upload ~5-20s (parallel; one Files API call per image),
 * generation ~10-30s. Plan on 20-50s. Slower than parallel Vision OCR
 * but produces much richer place extraction on this post shape.
 */
export function createGeminiCarouselAnalyzer(deps: GeminiCarouselAnalyzerDeps): GeminiCarouselAnalyzer {
  const f = deps.fetch ?? fetch;
  const model = deps.model ?? IG_GEMINI_MODEL;
  const maxImages = deps.maxImages ?? 12;
  return async (post, imagePaths, signal) => {
    const capped = imagePaths.slice(0, maxImages);
    // Upload images in parallel — Files API tolerates concurrent uploads
    // and the limiting factor here is per-image upload latency, not
    // request count.
    const fileUris = await Promise.all(
      capped.map((p) => uploadFile(deps.apiKey, p, 'image/jpeg', f, signal)),
    );

    const parts: Array<{ text?: string; file_data?: { mime_type: string; file_uri: string } }> = [
      { text: buildCarouselPrompt(post, capped.length) },
      ...fileUris.map((uri) => ({ file_data: { mime_type: 'image/jpeg', file_uri: uri } })),
    ];
    const text = await generateText({
      apiKey: deps.apiKey, model, fetch: f, what: 'carousel analyzer', rejectCapped: true,
      body: {
        contents: [{ role: 'user', parts }],
        tools: [{ googleMaps: {} }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: IG_MAX_OUTPUT_TOKENS.analyzer,
          // Medium thinking — plan across multimodal inputs (N images +
          // caption + grounding), matching the video analyzer.
          thinkingConfig: geminiThinking('medium'),
        },
      },
      signal: signal ?? AbortSignal.timeout(180_000),
    });
    const out = parseAnalyzerOutput(text);
    return { ocrText: out.ocrText, places: out.places };
  };
}

function buildCarouselPrompt(post: PostPayload, slideCount: number): string {
  const captionSection = post.caption ? `\n\nCAPTION:\n${post.caption}` : '';
  const locationSection = post.locationTag?.name ? `\n\nLOCATION TAG: ${post.locationTag.name}` : '';
  return `${SYSTEM_PROMPT}

You are analyzing an Instagram carousel with ${slideCount} image${slideCount === 1 ? '' : 's'}. Treat each image as one slide in a sequence. Read every readable text overlay, store sign, menu, banner, or burned-in caption visible on every slide.

Many travel carousels are "list" posts (e.g. "10 Seoul restaurants I loved", "Where to eat in Lisbon"). Each slide typically pictures a SINGLE venue with its name burned into the image. When a clear theme emerges from the caption, hashtags, or repeated visual cues across slides (e.g. all signage in one language, every neighbourhood named in one city), use that theme to infer the city/neighborhood for slides that don't state it explicitly. Do NOT invent unrelated cities.

Return a single JSON object with EXACTLY these fields:

{
  "transcript": "",
  "ocrText": "<every readable on-screen text from every slide, prefixed with [slide N] markers and joined by newlines>",
  "places": [
    {
      "name": "<English-first venue name; see SYSTEM_PROMPT rule 2>",
      "name_romanized": "<original-script name from rule 3>",
      "city": "<the city, e.g. Seoul, Lisbon, Mexico City>",
      "address": "<verbatim address from caption / on-screen text; null if not stated>",
      "category": "<restaurant | cafe | bar | shopping | activity | hotel | landmark | other>",
      "confidence": <0..1>,
      "is_subject": <bool>,
      "supporting_quote": "<verbatim ≤120-char quote from the OCR or caption that grounds this place>",
      "signal_source": "<ocr | caption | location_tag>"
    }
  ]
}

Use Google Maps grounding to confirm place names exist and to add structure. If no places can be confidently extracted, return places: []. Output ONLY the JSON object — no fencing, no preamble.${captionSection}${locationSection}`;
}

function buildAnalyzerPrompt(post: PostPayload): string {
  const captionSection = post.caption ? `\n\nCAPTION:\n${post.caption}` : '';
  const locationSection = post.locationTag?.name ? `\n\nLOCATION TAG: ${post.locationTag.name}` : '';
  return `${SYSTEM_PROMPT}

You are analyzing an Instagram video. Watch every frame, listen to every spoken word, and read every on-screen text overlay. Then return a single JSON object with EXACTLY these three fields:

{
  "transcript": "<verbatim transcript of every spoken word, each language as spoken, not translated>",
  "ocrText": "<every readable text overlay, store sign, menu, or burned-in caption visible in any frame, joined by newlines>",
  "places": [
    {
      "name": "<English-first venue name; see SYSTEM_PROMPT rule 2>",
      "name_romanized": "<original-script name from rule 3>",
      "city": "<the city, e.g. Seoul, Lisbon, Mexico City>",
      "address": "<verbatim address from caption / transcript / on-screen text; null if not stated>",
      "category": "<restaurant | cafe | bar | shopping | activity | hotel | landmark | other>",
      "confidence": <0..1>,
      "is_subject": <bool>,
      "supporting_quote": "<verbatim ≤120-char quote from transcript, OCR, or caption that grounds this place>",
      "signal_source": "<transcript | ocr | caption | location_tag>"
    }
  ]
}

Use Google Maps grounding to confirm place names exist and to add structure. If no places can be confidently extracted, return places: []. Output ONLY the JSON object, no fencing, no preamble.${captionSection}${locationSection}`;
}

export function parseAnalyzerOutput(text: string): GeminiVideoAnalyzeResult {
  const parsed = jsonObjectIn(text);
  if (!parsed) return { transcript: '', ocrText: '', places: [] };
  return {
    transcript: typeof parsed.transcript === 'string' ? parsed.transcript : '',
    ocrText: typeof parsed.ocrText === 'string' ? parsed.ocrText
      : typeof parsed.ocr === 'string' ? parsed.ocr : '',
    places: cleanPlaces(parsed.places, 'transcript'),
  };
}
