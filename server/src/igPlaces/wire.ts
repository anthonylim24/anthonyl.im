import Groq from 'groq-sdk';
import { config } from '../config';
import { onShutdown } from '../shutdown';
import { createSupabaseClient, type SupabaseClient } from './supabase';
import { createQueue } from './queue';
import { createFetchPost } from './fetchPost';
import { createTranscriber, BIAS_PROMPT } from './transcribe';
import { createGeminiCarouselAnalyzer, createGeminiExtractor, createGeminiPlaceResolver, createGeminiVideoAnalyzer, createGeminiVideoTranscriber } from './gemini';
import { createFrameExtractor } from './extractFrames';
import { createOcr } from './ocr';
import { createBundleBuilder } from './buildBundle';
import { createExtractor } from './extractPlaces';
import { ENODEVBROWSER, type PostPayload } from './types';
import { createGeocoder, realGoogleLookup, realKakaoLookup } from './geocode';
import { memoLRU } from './lru';
import { upsertPostFactory, createSavePlaces } from './savePlaces';
import { createCategoryRefiner } from './categories';
import { createDecisionDisputeResolver, createVenuePresenceGate } from './decisions';
import { createProcessor } from './process';
import { createWorkerLoop } from './worker';
import { createCommentsFetcher } from './fetchComments';
import { createBusynessFetcher } from './fetchBusyness';
import { createBusynessEnrichment } from './enrichBusyness';
import { inTempDir, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, saveBodyToFile, YT_DLP_MAX_FILESIZE } from './download';
import type { LookupQuery } from './geocode';
import { shortcodeOf } from './normalizeUrl';
import { createShareLinkResolver } from './shareLink';
import { cdnUrl, fetchFromCdn } from './cdnFetch';
import { cleanStoredMedia, createMediaStore, mediaLinks, type MediaStore } from './media';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';

// Instagram's CDN throttles or 403s fetches with an empty / generic UA.
// Pretending to be a recent Chrome on macOS keeps the download fast + reliable.
const CDN_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.instagram.com/',
};

// Media is streamed to disk under a hard size cap (see download.ts): reading
// a whole video into memory, then copying it, took a 1 GB server down.
export function downloadVideo(url: string, signal?: AbortSignal): Promise<string> {
  return inTempDir('ig-video-', async (dir) => {
    const out = join(dir, 'video.mp4');
    const r = await fetchFromCdn(url, { signal, headers: CDN_FETCH_HEADERS });
    if (!r.ok) throw new Error(`video download ${r.status}`);
    await saveBodyToFile(r, out, MAX_VIDEO_BYTES);
    return out;
  });
}

export function downloadImage(url: string, signal?: AbortSignal): Promise<string> {
  return inTempDir('ig-image-', async (dir) => {
    const out = join(dir, 'image.jpg');
    const r = await fetchFromCdn(url, { signal, headers: CDN_FETCH_HEADERS });
    if (!r.ok) throw new Error(`image download ${r.status}`);
    await saveBodyToFile(r, out, MAX_IMAGE_BYTES);
    return out;
  });
}

// Cache of `<cmd> --version` probes so we only spawn each binary once per
// process. The image installs yt-dlp and dev-browser; on a machine without
// one, every job would otherwise waste a Bun.spawn attempt before falling
// back, and that log noise hid the real error. Concurrent first-callers may both race the spawn; the call is
// idempotent so the duplicate work is harmless.
const binaryProbeCache: Record<string, boolean | undefined> = {};

async function probeBinaryOnce(cmd: string, onMiss?: () => void): Promise<boolean> {
  if (binaryProbeCache[cmd] !== undefined) return binaryProbeCache[cmd]!;
  let ok = false;
  try {
    const proc = Bun.spawn([cmd, '--version'], { stdout: 'pipe', stderr: 'ignore' });
    const exit = await proc.exited;
    ok = exit === 0;
  } catch {
    ok = false;
  }
  binaryProbeCache[cmd] = ok;
  if (ok) console.log(`[ig:bundle] ${cmd} available`);
  else onMiss?.();
  return ok;
}

async function probeYtDlpOnce(): Promise<boolean> {
  return probeBinaryOnce('yt-dlp', () => {
    const installHint = process.platform === 'darwin'
      ? '`brew install yt-dlp`'
      : '`apt install yt-dlp` or `pip install yt-dlp`';
    console.warn(
      '[ig:bundle] yt-dlp NOT in $PATH. Video downloads will use direct CDN ' +
      'fetch only (slower, often hits the 60s timeout on cloud IPs). Install ' +
      `with: ${installHint}. If already installed, make sure the bun process's ` +
      'PATH includes the install dir (e.g. /opt/homebrew/bin on Apple Silicon).'
    );
  });
}

/** yt-dlp's arguments for one post's video. Flags target IG rate-limiting
 *  from data-center IPs: throttled-rate 50K re-extracts if the CDN throttles
 *  us below 50 KB/s (otherwise returns a corrupt file). `cookiesFile`
 *  (YT_DLP_COOKIES_FILE): optional Netscape cookies.txt, the single biggest
 *  reliability bump from a data-center IP, but ToS-sensitive, so opt-in. The
 *  address comes after `--`, so it is never read as an option. */
export function ytDlpDownloadArgs(igUrl: string, out: string, cookiesFile?: string): string[] {
  return [
    'yt-dlp',
    '-f', 'best[ext=mp4]/best',
    '-o', out,
    '--no-warnings', '--quiet', '--no-playlist',
    '--socket-timeout', '30',
    '--extractor-retries', '5',
    '--retry-sleep', 'extractor:exp=1:16:2',
    '--sleep-requests', '1',
    '--throttled-rate', '50K',
    // Same cap as the direct download; a larger file is skipped (no output).
    '--max-filesize', YT_DLP_MAX_FILESIZE,
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    '--', igUrl,
  ];
}

/**
 * Fallback video download via yt-dlp using the canonical IG post URL. yt-dlp
 * handles Instagram CDN signing / cookies that raw `fetch` doesn't, and often
 * succeeds when the direct CDN URL throttles. Takes the IG post URL (not the
 * signed CDN URL), since yt-dlp re-resolves the media URL itself.
 *
 * Throws an `ENOYTDLP` Error if yt-dlp isn't installed — callers can skip the
 * download attempt entirely on subsequent jobs.
 */
async function downloadVideoYtDlp(igUrl: string, signal?: AbortSignal): Promise<string> {
  if (!(await probeYtDlpOnce())) {
    throw new Error('ENOYTDLP: yt-dlp not installed on server');
  }
  return inTempDir('ig-video-ytdlp-', async (dir) => {
    const out = join(dir, 'video.%(ext)s');
    const args = ytDlpDownloadArgs(igUrl, out, process.env.YT_DLP_COOKIES_FILE);
    const proc = Bun.spawn(args, { stdout: 'ignore', stderr: 'pipe' });
    const onAbort = () => { try { proc.kill(); } catch {} };
    signal?.addEventListener('abort', onAbort);
    try {
      const code = await proc.exited;
      if (signal?.aborted) throw new Error('yt-dlp aborted');
      if (code !== 0) {
        let err = '';
        try { err = await new Response(proc.stderr as ReadableStream<Uint8Array>).text(); } catch {}
        throw new Error(`yt-dlp exit ${code}: ${err.slice(0, 200)}`);
      }
      const files = (await readdir(dir)).filter(f => f.startsWith('video.'));
      if (!files.length) throw new Error('yt-dlp produced no output file');
      return join(dir, files[0]);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  });
}

/**
 * Headless-browser video downloader: drives `dev-browser` (Playwright under
 * the hood) at Instagram's embed iframe URL —
 * `https://www.instagram.com/p/SHORTCODE/embed/` — and extracts the
 * `<video src>` from the rendered DOM, then streams the CDN URL to disk.
 *
 * Why the embed URL: the canonical /p/ and /reel/ pages serve a login wall
 * to datacenter IPs. The embed iframe (intended for third-party blogs)
 * renders the actual video tag without authentication for video posts.
 *
 * Requires `dev-browser` on the server's PATH. Install once:
 *   npm install -g dev-browser && dev-browser install
 *
 * Memory footprint: ~190-220 MB RSS for the headless Chromium shell.
 * The browser daemon persists between calls so subsequent fetches reuse
 * the existing process (~8-15s warm vs ~20-35s cold).
 *
 * Throws ENODEVBROWSER if dev-browser isn't on PATH so the chain can
 * skip cleanly. Surfaces LOGIN_WALL when IG intercepts the embed for
 * the datacenter IP — when that starts happening, the chain should
 * fall through (eventually we'd need a residential proxy here).
 */
async function downloadVideoHeadless(igUrl: string, signal?: AbortSignal): Promise<string> {
  if (!(await probeDevBrowserOnce())) {
    throw new Error(`${ENODEVBROWSER}: dev-browser not installed on server`);
  }
  const shortcode = shortcodeOf(igUrl);
  if (!shortcode) throw new Error(`headless: cannot parse shortcode from ${igUrl}`);

  const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/`;
  const scriptDir = await mkdtemp(join(tmpdir(), 'ig-headless-script-'));
  const scriptPath = join(scriptDir, 'extract.js');
  // domcontentloaded (vs networkidle): IG's embed page keeps the network
  // busy with tracking pixels well after the <video src> is rendered; waiting
  // for idle adds 5-10s of dead time. The video tag is in the server-rendered
  // HTML; the JS-fallback regex covers the rare JS-rendered case.
  const script = `
const page = await browser.newPage()
try {
  await page.goto(${JSON.stringify(embedUrl)}, { waitUntil: 'domcontentloaded', timeout: 25000 })
  const result = await page.evaluate(() => {
    if (document.querySelector('a[href*="login"]')) return { loginWall: true }
    const v = document.querySelector('video')
    const src = v ? (v.getAttribute('src') || v.currentSrc) : null
    if (src) return { src }
    // Only Instagram's own JSON, never the page's text: a caption can spell out "video_url":"…".
    for (const script of document.querySelectorAll('script')) {
      const m = (script.textContent || '').match(/"video_url":"(https:[^"]+)"/)
      if (m) return { src: m[1].replace(/\\\\u0026/g, '&').replace(/\\\\\\//g, '/') }
    }
    return { src: null }
  })
  if (result.loginWall) console.error('LOGIN_WALL')
  else if (!result.src) console.error('NO_SRC')
  else console.log(result.src)
} catch (err) {
  console.error('NAV_ERR:' + (err && err.message ? err.message : String(err)))
}
`;
  let onAbort: (() => void) | null = null;
  try {
    await Bun.write(scriptPath, script);
    const proc = Bun.spawn(
      ['dev-browser', 'run', scriptPath],
      { stdout: 'pipe', stderr: 'pipe' },
    );
    onAbort = () => { try { proc.kill(); } catch {} };
    signal?.addEventListener('abort', onAbort);
    const code = await proc.exited;
    if (signal?.aborted) throw new Error('headless aborted');
    const stdout = await new Response(proc.stdout as ReadableStream<Uint8Array>).text();
    const stderr = await new Response(proc.stderr as ReadableStream<Uint8Array>).text();

    if (stderr.includes('LOGIN_WALL')) throw new Error('headless: IG login wall intercepted (datacenter IP flagged?)');
    if (stderr.includes('NO_SRC')) throw new Error('headless: no <video src> in embed DOM');
    const navErr = stderr.match(/NAV_ERR:(.+)/)?.[1];
    if (navErr) throw new Error(`headless nav: ${navErr.slice(0, 200)}`);
    if (code !== 0) throw new Error(`headless exit ${code}: ${stderr.slice(0, 200)}`);

    const videoSrc = stdout.trim().split('\n').pop() || '';
    if (!cdnUrl(videoSrc)) throw new Error('headless: video address is not on Instagram\'s CDN');

    return await inTempDir('ig-video-headless-', async (dir) => {
      const outPath = join(dir, 'video.mp4');
      const dl = await fetchFromCdn(videoSrc, { signal, headers: CDN_FETCH_HEADERS });
      if (!dl.ok) throw new Error(`headless CDN stream ${dl.status}`);
      await saveBodyToFile(dl, outPath, MAX_VIDEO_BYTES);
      return outPath;
    });
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    void rm(scriptDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function probeDevBrowserOnce(): Promise<boolean> {
  return probeBinaryOnce('dev-browser', () => {
    console.warn(
      '[ig:bundle] dev-browser NOT in $PATH. Headless video fallback ' +
      'will be skipped. Install with `npm install -g dev-browser && dev-browser install`.'
    );
  });
}

export function buildWorld() {
  if (!config.supabaseUrl || !config.supabaseServiceKey || !config.groqApiKey) {
    throw new Error('ig-worker: missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / GROQ_API_KEY');
  }
  const supabase = createSupabaseClient({ url: config.supabaseUrl, serviceKey: config.supabaseServiceKey });
  const groq = new Groq({ apiKey: config.groqApiKey });

  const queue = createQueue(supabase);
  const fetchPost = createFetchPost({ brightDataApiKey: config.brightDataApiKey, apifyToken: config.apifyToken });
  // Gemini fallbacks fire when their primary chain is exhausted. Both are
  // optional — if GEMINI_API_KEY is unset, the deps stay undefined and the
  // primary code paths surface their own failures.
  const geminiVideoTranscriber = config.geminiApiKey
    ? createGeminiVideoTranscriber({ apiKey: config.geminiApiKey })
    : undefined;
  const geminiVideoAnalyzer = config.geminiApiKey
    ? createGeminiVideoAnalyzer({ apiKey: config.geminiApiKey })
    : undefined;
  const geminiCarouselAnalyzer = config.geminiApiKey
    ? createGeminiCarouselAnalyzer({ apiKey: config.geminiApiKey })
    : undefined;
  const geminiExtract = config.geminiApiKey
    ? createGeminiExtractor({ apiKey: config.geminiApiKey })
    : undefined;
  // Text extractor used as the PRIMARY when the user chose "skip video"
  // on the submit form. Gemini with Maps grounding outperforms gpt-oss-120b
  // on caption-only inputs — see gemini.ts:IG_GEMINI_MODEL for the model
  // currently being used.
  const geminiPrimaryExtract = config.geminiApiKey
    ? createGeminiExtractor({ apiKey: config.geminiApiKey })
    : undefined;
  const transcribe = createTranscriber({ groq, geminiVideoTranscriber });
  const extractFrames = createFrameExtractor();
  const ocr = createOcr({ apiKey: config.googleVisionApiKey ?? '' });
  const buildBundle = createBundleBuilder({
    transcribe: (input) => transcribe({ ...input, biasPrompt: BIAS_PROMPT }),
    ocr,
    downloadVideo,
    downloadVideoFallback: downloadVideoYtDlp,
    downloadVideoHeadless,
    downloadImage,
    extractFrames,
    biasPrompt: BIAS_PROMPT,
    geminiVideoAnalyzer,
    geminiCarouselAnalyzer,
  });
  const extract = createExtractor({ groq, cerebrasApiKey: config.cerebrasApiKey });
  // Geocode lookups for the same name+address are deterministic over short
  // timescales — wrap with an in-process LRU. 7-day TTL is conservative
  // (closures are rare). null misses get a shorter TTL (default 1/10) so
  // transient API failures reattempt within minutes.
  const lookupKey = (q: LookupQuery) =>
    `${q.name}|${q.nameRomanized ?? ''}|${q.city ?? ''}|${q.address ?? ''}`.toLowerCase();
  const googleLookupRaw = realGoogleLookup(config.googleMapsApiKey ?? '');
  const kakaoLookupRaw = config.kakaoRestApiKey ? realKakaoLookup(config.kakaoRestApiKey) : async () => null;
  // Auto-resolves Google ↔ Kakao geocode disputes: Gemini Decision 2 handles
  // clear single-candidate matches in ~130ms, deferring ambiguous or both-wrong
  // disputes to Gemini + Maps grounding. Optional when GEMINI_API_KEY is unset.
  const resolveDispute = config.geminiApiKey
    ? createDecisionDisputeResolver(config.geminiApiKey, createGeminiPlaceResolver({ apiKey: config.geminiApiKey }))
    : undefined;
  const geocode = createGeocoder({
    googleLookup: memoLRU(googleLookupRaw, { keyFn: lookupKey, max: 2000, ttlMs: 7 * 24 * 60 * 60_000 }),
    kakaoLookup:  memoLRU(kakaoLookupRaw,  { keyFn: lookupKey, max: 2000, ttlMs: 7 * 24 * 60 * 60_000 }),
    resolveDispute,
  });
  const upsertPost = upsertPostFactory(supabase);
  const savePlaces = createSavePlaces(supabase);
  const fetchComments = createCommentsFetcher({ brightDataApiKey: config.brightDataApiKey, apifyToken: config.apifyToken });

  const findCachedPost = createCachedPostLookup(supabase);
  const media = igMediaStore();

  const fetchBusyness = createBusynessFetcher({
    geminiApiKey: config.geminiApiKey,
    kakaoApiKey: config.kakaoRestApiKey,
  });
  const workerId = `${process.pid}@${hostname()}`;
  const enrichment = createWorkerLoop({
    ...createBusynessEnrichment(supabase, fetchBusyness),
    span: { name: 'instagram enrichment', idAttribute: 'place.id' },
    concurrency: 4,
    workerId,
    processTimeoutMs: 60_000,
  });

  const processor = createProcessor({
    fetchPost, upsertPost, buildBundle, extract, geocode, savePlaces,
    refineCategories: config.geminiApiKey ? createCategoryRefiner(config.geminiApiKey) : undefined,
    hasVenueMention: config.geminiApiKey ? createVenuePresenceGate(config.geminiApiKey) : undefined,
    fetchComments,
    geminiExtract,
    geminiPrimaryExtract,
    findCachedPost,
    prefetchVideo: downloadVideoYtDlp,
    resolveShareLink: createShareLinkResolver(),
    keepMedia: media ? (payload) => media.keep(payload) : undefined,
    complete: async (job, postId, outcome) => {
      await queue.complete(job, postId, outcome);
      enrichment.kick();
    },
    continueWithMedia: queue.continueWithMedia,
    fail: queue.fail, release: queue.release, setStep: queue.setStep, log: queue.log,
  });

  const loop = createWorkerLoop({
    claim: queue.claim,
    process: processor,
    reapStale: queue.reapStale,
    concurrency: config.igWorkerConcurrency,
    workerId,
    staleThresholdSec: config.igWorkerStaleSec,
  });

  const thenKick = <A extends unknown[], R>(write: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      const result = await write(...args);
      loop.kick();
      return result;
    };

  return {
    queue: {
      ...queue,
      enqueue: thenKick(async (...args: Parameters<typeof queue.enqueue>) => {
        const result = await queue.enqueue(...args);
        if (result.shared_from_other_user) enrichment.kick();
        return result;
      }),
      retryJob: thenKick(queue.retryJob),
      reextractJob: thenKick(queue.reextractJob),
    },
    loop,
    enrichment,
    supabase,
  };
}

let booted: ReturnType<typeof buildWorld> | null = null;
/** How long shutdown waits for the jobs in progress to be handed back. */
const SHUTDOWN_DRAIN_MS = 5_000;

export function bootIgWorker() {
  if (!config.igWorkerEnabled) {
    console.log('[ig-worker] disabled by IG_WORKER_ENABLED=false');
    return null;
  }
  if (booted) return booted;
  try {
    booted = buildWorld();
    // Probe binaries at boot so the operator sees missing-tool warnings
    // during start-up rather than after submitting the first job.
    void probeYtDlpOnce();
    void probeDevBrowserOnce();
    booted.loop.start(config.igWorkerPollMs);
    booted.enrichment.start(config.igWorkerPollMs);
    console.log(`[ig-worker] started concurrency=${config.igWorkerConcurrency} sweep=${config.igWorkerPollMs}ms`);

    // The shared handler exits once every worker has wound down; exiting
    // here would cut the others short. A job takes about half a minute and
    // the process is killed 15 s (Railway) after SIGTERM,
    // so the jobs in progress are handed back at once for the next process
    // to start over, instead of staying locked until the stale reaper.
    onShutdown('ig-worker', async () => {
      if (!booted) return;
      await Promise.all([booted.loop.drain(SHUTDOWN_DRAIN_MS), booted.enrichment.drain(SHUTDOWN_DRAIN_MS)]);
      console.log('[ig-worker] shutdown complete');
    });
    return booted;
  } catch (err) {
    console.warn('[ig-worker] failed to boot:', err);
    return null;
  }
}

export function getQueue() {
  if (booted) return booted.queue;
  // Lazy build: only the queue is needed (e.g., the worker is disabled but the
  // endpoint still has to enqueue). Reuse the booted instance if buildWorld
  // succeeds so subsequent calls don't rebuild.
  const built = buildWorld();
  booted = built;
  return built.queue;
}

export type ExtractedPlacesOpts = {
  userId: string;
  limit?: number;
  offset?: number;
  category?: string;
  band?: string;
  busyness?: string;
  q?: string;
};

// ── IG place day assignment helpers ───────────────────────────────────────────

/**
 * Lookup helper passed to processor.findCachedPost. Reads instagram_posts
 * by dedupe_key and reconstructs a PostPayload. Returns null on miss so
 * the worker falls through to the live Bright Data fetch.
 *
 * NB: the cached media URLs may be expired CDN-signed URLs. The video
 * download chain (yt-dlp → direct CDN → headless) handles that — yt-dlp
 * + headless both resolve a fresh URL from the canonical post URL, and
 * the direct-CDN attempt simply fails fast on expired tokens.
 */
/** How long Instagram's signed media addresses can be counted on after a read. */
const MEDIA_URLS_LIVE_MS = 60 * 60_000;

let mediaStore: MediaStore | null | undefined;

/** Where posts' pictures are kept; null without a database to keep them in. */
export function igMediaStore(): MediaStore | null {
  if (mediaStore !== undefined) return mediaStore;
  mediaStore = config.supabaseUrl && config.supabaseServiceKey
    ? createMediaStore({
        supabaseUrl: config.supabaseUrl,
        serviceKey: config.supabaseServiceKey,
        cdnHeaders: CDN_FETCH_HEADERS,
        keepOriginal: process.env.NODE_ENV !== 'production' && !process.env.RAILWAY_ENVIRONMENT_NAME?.trim(),
      })
    : null;
  return mediaStore;
}

function createCachedPostLookup(supabase: ReturnType<typeof createSupabaseClient>) {
  return async function findCachedPost(dedupeKey: string) {
    type Row = {
      shortcode: string | null;
      url: string;
      owner_username: string | null;
      caption: string | null;
      media_urls: unknown;
      location_tag: unknown;
      raw: unknown;
      source: string;
      media: unknown;
      fetched_at: string;
    };
    const rows = await supabase.select<Row>('instagram_posts', {
      select: 'shortcode,url,owner_username,caption,media_urls,location_tag,raw,source,media,fetched_at',
      eq: { dedupe_key: dedupeKey },
      limit: 1,
    }).catch(() => [] as Row[]);
    const row = rows[0];
    if (!row) return null;
    const mediaItems = Array.isArray(row.media_urls)
      ? row.media_urls as Array<{ type: 'video' | 'image'; url: string; thumbnail?: string }>
      : [];
    const storedMedia = cleanStoredMedia(row.media);
    // A post read before its pictures were kept: the stored addresses have
    // expired, so only a fresh read can still fetch them.
    const stale = Date.now() - Date.parse(row.fetched_at) > MEDIA_URLS_LIVE_MS;
    if (storedMedia.length === 0 && mediaItems.length > 0 && stale) return null;
    return {
      shortcode: row.shortcode ?? '',
      url: row.url,
      ownerUsername: row.owner_username ?? undefined,
      caption: row.caption ?? '',
      mediaItems,
      locationTag: (row.location_tag ?? undefined) as PostPayload['locationTag'],
      storedMedia,
      // Tag the cached payload distinctly so logs make the cache hit
      // visible: "got payload via bright-data" vs "got payload via cached".
      source: 'bright-data' as const,
      raw: row.raw,
    } satisfies PostPayload;
  };
}

/**
 * Returns the sorted list of day numbers (1-12) that this IG place has been
 * assigned to for the given user. Returns [] if none.
 */
export async function listIgPlaceDays(opts: { userId: string; placeId: number }): Promise<number[]> {
  const supabaseUrl = config.supabaseUrl;
  const supabaseServiceKey = config.supabaseServiceKey;
  if (!supabaseUrl || !supabaseServiceKey) return [];

  const { userId, placeId } = opts;
  const params = new URLSearchParams({
    select: 'day_n',
    place_id: `eq.${placeId}`,
    user_id: `eq.${userId}`,
    order: 'day_n.asc',
  });
  const url = `${supabaseUrl}/rest/v1/instagram_place_day_assignments?${params.toString()}`;
  const r = await fetch(url, {
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
    },
  });
  if (!r.ok) return [];
  const rows = await r.json() as Array<{ day_n: number }>;
  return rows.map((row) => row.day_n);
}

/**
 * Atomically replaces the day-assignment set for a place. Passing an empty
 * array removes all assignments. Throws if the place doesn't belong to the user.
 */
export async function setIgPlaceDays(opts: { userId: string; placeId: number; days: number[] }): Promise<void> {
  const supabaseUrl = config.supabaseUrl;
  const supabaseServiceKey = config.supabaseServiceKey;
  if (!supabaseUrl || !supabaseServiceKey) throw new Error('Supabase not configured');

  const { userId, placeId, days } = opts;
  const supabase = createSupabaseClient({ url: supabaseUrl, serviceKey: supabaseServiceKey });
  await supabase.rpc('ig_set_place_days', {
    p_user_id: userId,
    p_place_id: placeId,
    p_days: days,
  });
}

const PLACES_READ_TIMEOUT_MS = 10_000;

/** Where the saved places are read from; tests pass their own. */
type PlacesDb = { url?: string; serviceKey?: string; fetch?: typeof fetch };

/**
 * The user's saved places, a page at a time. A database that fails or does
 * not answer is an error (the sheet says the list could not load), never an
 * empty library.
 */
export async function listExtractedPlaces(
  opts: ExtractedPlacesOpts,
  db: PlacesDb = { url: config.supabaseUrl, serviceKey: config.supabaseServiceKey },
) {
  const supabaseUrl = db.url;
  const supabaseServiceKey = db.serviceKey;
  const fetch = db.fetch ?? globalThis.fetch;
  if (!supabaseUrl || !supabaseServiceKey) {
    return { places: [], total: 0, hasMore: false };
  }

  const { userId, limit = 50, offset = 0, category, band, busyness, q } = opts;

  const params = new URLSearchParams();
  params.set('select', '*,post:instagram_posts(id,url,shortcode,owner_username,caption,fetched_at,media)');
  params.set('user_id', `eq.${userId}`);
  params.set('status', 'neq.rejected');
  params.set('order', 'created_at.desc');

  // URLSearchParams encodes once; encoding here as well made non-ASCII and
  // multi-word searches match nothing.
  if (category) params.set('category', `eq.${category}`);
  if (band) params.set('confidence_band', `eq.${band}`);
  if (busyness) params.set('busyness', `eq.${busyness}`);
  // Quote the pattern so commas, dots and parentheses in a search stay
  // literal inside PostgREST's or=(…) list.
  const needle = q?.replace(/["\\*%]/g, ' ').trim();
  if (needle) {
    const pattern = `"*${needle}*"`;
    params.set(
      'or',
      `(name.ilike.${pattern},name_romanized.ilike.${pattern},city.ilike.${pattern},address.ilike.${pattern},supporting_quote.ilike.${pattern})`,
    );
  }

  const url = `${supabaseUrl}/rest/v1/instagram_places?${params.toString()}`;
  const rangeEnd = offset + limit - 1;

  const r = await fetch(url, {
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      'Range-Unit': 'items',
      Range: `${offset}-${rangeEnd}`,
      Prefer: 'count=exact',
    },
    signal: AbortSignal.timeout(PLACES_READ_TIMEOUT_MS),
  });

  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`saved places ${r.status}: ${body.slice(0, 200)}`);
  }

  const places = await r.json() as Array<{ id: number; [key: string]: unknown }>;
  const contentRange = r.headers.get('Content-Range') ?? '';
  // Format: "0-49/123" or "*/0"
  const total = Number(contentRange.split('/')[1] ?? 0) || 0;

  // Fetch day assignments for all returned places in one query.
  let daysByPlaceId: Record<number, number[]> = {};
  if (places.length > 0) {
    const placeIds = places.map((p) => p.id);
    const assignParams = new URLSearchParams({
      select: 'place_id,day_n',
      user_id: `eq.${userId}`,
      place_id: `in.(${placeIds.join(',')})`,
      order: 'day_n.asc',
    });
    const assignUrl = `${supabaseUrl}/rest/v1/instagram_place_day_assignments?${assignParams.toString()}`;
    // The days are a detail of the list: without them it still shows.
    const assignR = await fetch(assignUrl, {
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
      },
      signal: AbortSignal.timeout(PLACES_READ_TIMEOUT_MS),
    }).catch(() => null);
    if (assignR?.ok) {
      const rows = await assignR.json() as Array<{ place_id: number; day_n: number }>;
      for (const row of rows) {
        (daysByPlaceId[row.place_id] ??= []).push(row.day_n);
      }
    }
  }

  return {
    places: places.map(({
      extracted_at: _extractedAt, legacy_rank_at: _legacyRankAt,
      busyness_due_at: _busynessDue, busyness_attempts: _busynessAttempts, ...p
    }) => ({
      ...p, post: withMediaLinks(p.post), days: daysByPlaceId[p.id] ?? [],
    })),
    total,
    hasMore: offset + places.length < total,
  };
}

/** A joined post with its `media` column turned into the addresses the browser loads. */
function withMediaLinks(post: unknown): unknown {
  if (post == null || typeof post !== 'object') return post ?? null;
  const row = post as { shortcode?: string | null; media?: unknown };
  return { ...row, media: mediaLinks(row.shortcode, row.media) };
}

/** Delete one of a user's imports and the places it gave them. */
export async function deleteJobForUser(jobId: number, userId: string): Promise<'deleted' | 'busy' | 'missing'> {
  if (!config.supabaseUrl || !config.supabaseServiceKey) return 'missing';
  const supabase = createSupabaseClient({ url: config.supabaseUrl, serviceKey: config.supabaseServiceKey });
  const result = await supabase.rpc<string>('ig_delete_job', { p_id: jobId, p_user_id: userId });
  return result === 'deleted' || result === 'busy' ? result : 'missing';
}

/** Soft-delete: a removed place stops showing in the library and in jobs. */
export async function removeExtractedPlace(opts: { userId: string; placeId: number }): Promise<boolean> {
  const supabaseUrl = config.supabaseUrl;
  const supabaseServiceKey = config.supabaseServiceKey;
  if (!supabaseUrl || !supabaseServiceKey) return false;
  const supabase = createSupabaseClient({ url: supabaseUrl, serviceKey: supabaseServiceKey });
  const rows = await supabase.update<{ id: number }>(
    'instagram_places',
    { status: 'rejected' },
    { id: opts.placeId, user_id: opts.userId },
  );
  return rows.length > 0;
}

export async function listJobsForUser(userId: string, limit = 20, opts: { logs?: boolean; progress?: boolean } = {}) {
  if (!config.supabaseUrl || !config.supabaseServiceKey) return [];
  const supabase = createSupabaseClient({ url: config.supabaseUrl, serviceKey: config.supabaseServiceKey });
  return createJobLister(supabase)(userId, limit, opts);
}

interface PostPreviewRow {
  id: number;
  caption: string | null;
  transcript: string | null;
  ocr_text: string | null;
  location_tag: unknown | null;
  owner_username?: string | null;
  shortcode?: string | null;
  media?: unknown;
}

/** A follow-up read the list can do without: on failure its part is empty. */
function orNothing<T>(read: Promise<T[]>, what: string): Promise<T[]> {
  return read.catch((err) => {
    console.warn(`[ig:jobs] ${what} unavailable: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  });
}

/** A user's newest jobs, each with its places, a preview of its post and (unless `logs: false`) its log. */
export function createJobLister(supabase: SupabaseClient) {
  return async function listJobs(userId: string, limit = 20, opts: { logs?: boolean; progress?: boolean } = {}) {
    const jobs = await supabase.select<{
      id: number; url: string; status: string; step: string; step_started_at: string | null;
      attempts: number; last_error: string | null; created_at: string; updated_at: string; post_id: number | null;
      skip_video: boolean | null;
      empty_outcome: string | null;
    }>('instagram_jobs', {
      eq: { user_id: userId },
      select: 'id,url,status,step,step_started_at,attempts,last_error,created_at,updated_at,post_id,skip_video,empty_outcome',
      order: 'created_at.desc',
      limit,
    });

    if (opts.progress) return jobs;

    const postIds = jobs.map(j => j.post_id).filter((x): x is number => x != null);
    const jobIds = jobs.map(j => j.id);
    const [places, posts, logs] = await Promise.all([
      postIds.length
        ? orNothing(supabase.select<{ post_id: number }>('instagram_places', {
          // A post is a shared scrape; places are per user. Without the user
          // filter a shared post showed other people's rows (and removed ones).
          eq: { user_id: userId },
          filters: { post_id: `in.(${postIds.join(',')})`, status: 'neq.rejected' },
          order: 'is_subject.desc,confidence.desc',
          select: 'id,post_id,name,name_romanized,city,category,confidence,confidence_band,google_place_id,rating,' +
            'is_subject,supporting_quote,address,lat,lng,geocode_source,geocode_disagree,' +
            'signal_source,vote_count,geocode_kakao_id',
        }), 'places')
        : [],
      // The caption and transcript the model read, so the user can see why
      // a post gave no places.
      postIds.length
        ? orNothing(supabase.select<PostPreviewRow>('instagram_posts', {
          filters: { id: `in.(${postIds.join(',')})` },
          select: 'id,caption,transcript,ocr_text,location_tag,owner_username,shortcode,media',
        }), 'post previews')
        : [],
      jobIds.length && opts.logs !== false
        ? orNothing(supabase.select<{ job_id: number }>('instagram_job_logs', {
          filters: { job_id: `in.(${jobIds.join(',')})` },
          select: 'id,job_id,step,level,message,created_at',
          order: 'id.asc',
          limit: 2000,
        }), 'logs')
        : [],
    ]);

    const placesByPost: Record<number, unknown[]> = {};
    for (const p of places) (placesByPost[p.post_id] ??= []).push(p);
    const postsById: Record<number, PostPreviewRow> = {};
    for (const p of posts) postsById[p.id] = p;
    const logsByJob: Record<number, unknown[]> = {};
    for (const l of logs) (logsByJob[l.job_id] ??= []).push(l);

    return jobs.map(j => {
      const post = j.post_id != null ? postsById[j.post_id] : undefined;
      return {
        ...j,
        places: j.post_id != null ? (placesByPost[j.post_id] ?? []) : [],
        logs: logsByJob[j.id] ?? [],
        // Instagram caps captions at 2200 characters; a multi-minute reel's
        // transcript can be far longer, so its preview is capped to keep the
        // polling payload small. The model still read the whole transcript.
        post_preview: post ? {
          caption: post.caption ?? null,
          caption_truncated: false,
          transcript: post.transcript ? post.transcript.slice(0, 5000) : null,
          transcript_truncated: !!post.transcript && post.transcript.length > 5000,
          has_ocr: !!post.ocr_text,
          location_tag: post.location_tag,
          owner_username: post.owner_username ?? null,
          shortcode: post.shortcode ?? null,
          media: mediaLinks(post.shortcode, post.media),
        } : null,
      };
    });
  };
}
