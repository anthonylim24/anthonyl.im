// server/src/igPlaces/process.ts
import type { IgEmptyOutcome, IgJob, IgJobStep, PostPayload, ExtractionBundle, VotedPlace, EnrichedPlace, StoredMedia } from './types';
import { MAX_PLACES_PER_POST, mostConfident, NonRetryableError, RetryableError, WorkerDraining } from './types';
import type { BundleOpts } from './buildBundle';
import type { GeocodedPlace, Geocoder } from './geocode';
import type { Queue } from './queue';
import type { IgComment } from './fetchComments';
import { renderCommentsForBundle } from './fetchComments';
import { inChildSpan } from '../tracing';
import type { Extractor } from './extractPlaces';
import type { GeminiExtractor } from './gemini';
import type { VenuePresenceGate } from './decisions';
import { isShareLink, normalizeInstagramUrl, shortcodeOf } from './normalizeUrl';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, sep } from 'node:path';

export interface ProcessorDeps {
  fetchPost:   (url: string, cached: PostPayload | null) => Promise<PostPayload>;
  upsertPost:  (dedupeKey: string, url: string, p: PostPayload, transcript: string | undefined, ocr: string | undefined, media?: StoredMedia[]) => Promise<number>;
  buildBundle: (p: PostPayload, opts?: BundleOpts) => Promise<ExtractionBundle>;
  extract:     Extractor;
  refineCategories?: (places: GeocodedPlace[], signal?: AbortSignal) => Promise<GeocodedPlace[]>;
  geocode:     Geocoder;
  savePlaces:  (postId: number, userId: string, places: EnrichedPlace[]) => Promise<void>;
  complete:    (job: IgJob, postId: number, outcome: IgEmptyOutcome | null) => Promise<void>;
  continueWithMedia?: (job: IgJob) => Promise<void>;
  fail:        (jobId: number, error: Error, retryable: boolean) => Promise<void>;
  /** Hands a job back when the worker shuts down (`WorkerDraining`). Without
   *  it such a job is failed like one that timed out. */
  release?:    (job: IgJob) => Promise<void>;
  setStep:     (jobId: number, step: IgJobStep) => Promise<void>;
  log:         Queue['log'];
  /** Optional: fetches top-liked comments for a post URL. When present and
   *  primary extraction yields 0 places, comments are appended to the bundle
   *  and extraction is retried once. */
  fetchComments?: (igUrl: string, opts?: { limit?: number; signal?: AbortSignal }) => Promise<IgComment[]>;
  /** Optional last-resort extractor (Gemini with Maps
   *  grounding). Called only when the primary (+comments) chain yields
   *  0 places. */
  geminiExtract?: GeminiExtractor;
  /** Optional skip-video primary extractor (Gemini with Maps grounding).
   *  When a job has `skipVideo: true` the bundle never gets a video
   *  signal — Gemini handles the caption-only extraction directly with
   *  grounding, before the gpt-oss-120b 3-vote backup. Model in use:
   *  see gemini.ts → IG_GEMINI_MODEL. */
  geminiPrimaryExtract?: GeminiExtractor;
  /** Optional Decision 2 gate: confirms whether a bundle actually names a
   *  venue or street address before paying for the gpt-oss-120b ×3 backup on
   *  a 0-place caption or comment block. */
  hasVenueMention?: VenuePresenceGate;
  /** Optional cache hook: if a previous job already fetched + stored this
   *  URL's PostPayload in instagram_posts, return it here so we skip the
   *  3-9s Bright Data round-trip. Returning null means "no cache hit;
   *  go fetch fresh". The cached row's media URLs may be expired — the
   *  downstream video chain (yt-dlp / direct CDN / headless) handles that
   *  by re-resolving from the canonical post URL. */
  findCachedPost?: (dedupeKey: string) => Promise<PostPayload | null>;
  /** Optional: yt-dlp against the post's address. A reel's address already
   *  says it is a video, so its download starts with the scrape (about 5 s)
   *  instead of after it. */
  prefetchVideo?: (igUrl: string, signal?: AbortSignal) => Promise<string>;
  /** Optional: copies the post's pictures into storage while Instagram's
   *  addresses for them still work. Best-effort; resolves with what it kept. */
  keepMedia?: (p: PostPayload) => Promise<StoredMedia[]>;
  /** The post a share link leads to, as Instagram redirects it. Without it a
   *  share link's job fails. */
  resolveShareLink?: (shareUrl: string, signal?: AbortSignal) => Promise<string>;
}

/** Addresses that can only be a video. A `/p/` post may be photos. */
const VIDEO_URL = /\/(?:reel|reels|tv)\/[A-Za-z0-9_-]+/;

/** The address a job asks for: the canonical form of its dedupe key, never
 *  `job.url`, which older jobs hold as it was pasted. '' when the key names
 *  no post. */
function requestedUrlOf(job: IgJob): string {
  let key: string;
  try { key = normalizeInstagramUrl(job.dedupeKey); } catch { return ''; }
  // Share links were once keyed as the post their token named: such a job
  // holds the share link only in its url.
  try {
    const pasted = normalizeInstagramUrl(job.url);
    if (isShareLink(pasted) && pasted.replace('/share/', '/') === key) return pasted;
  } catch { /* the key decides */ }
  return key;
}

/** Paid geocode lookups in flight at once for one job. */
const LOOKUP_CONCURRENCY = 4;

function collapseBilingualPlaces(places: GeocodedPlace[], extracted: VotedPlace[]): GeocodedPlace[] {
  const kept: Array<{ place: GeocodedPlace; romanAddress: boolean | null; id: string | null }> = [];
  for (const [i, place] of places.entries()) {
    const address = extracted[i]?.address ?? '';
    const letters = address.match(/\p{L}/gu) ?? [];
    const romanAddress = letters.length > 0 ? letters.every((letter) => /\p{Script=Latin}/u.test(letter)) : null;
    const id = place.geocode_disagree ? null
      : place.google_place_id ? `google:${place.google_place_id}`
      : place.geocode_kakao_id ? `kakao:${place.geocode_kakao_id}` : null;
    const duplicate = id && romanAddress != null
      ? kept.find((entry) => entry.id === id && entry.romanAddress != null && entry.romanAddress !== romanAddress)
      : undefined;
    if (!duplicate) kept.push({ place, romanAddress, id });
    else if (place.is_subject !== duplicate.place.is_subject
      ? place.is_subject : place.confidence > duplicate.place.confidence) {
      duplicate.place = place;
    }
  }
  return kept.map(({ place }) => place);
}

/** `fn` over `items`, at most `limit` at a time, results in input order. The
 *  first rejection, or `signal` aborting, rejects the whole and starts no more. */
async function mapLimit<T, R>(
  items: T[], limit: number, fn: (item: T) => Promise<R>, signal?: AbortSignal,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const run = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        signal?.throwIfAborted();
        out[i] = await fn(items[i]);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

/** Remove a download made by `prefetchVideo` (a file in its own temp dir). */
async function removeDownload(filePath: string): Promise<void> {
  const dir = dirname(filePath);
  if (dir.startsWith(tmpdir() + sep)) await rm(dir, { recursive: true, force: true });
}

export function createProcessor(deps: ProcessorDeps) {
  return async function process(job: IgJob, signal?: AbortSignal): Promise<void> {
    let lastStep: IgJobStep = 'queued';
    // Once the worker's deadline passes, the job is failed right away and the
    // pipeline stops at its next step instead of writing to a job it no
    // longer owns.
    // Log lines are written in order behind the pipeline, never in front of
    // it: each is a round trip to the database, a job writes about twenty,
    // and none of them is worth making the job wait. They are flushed before
    // the job's outcome is recorded.
    let logged: Promise<void> = Promise.resolve();
    const log = (at: IgJobStep, level: 'info' | 'warn' | 'error', message: string): void => {
      logged = logged.then(() => deps.log(job.id, at, level, message)).catch(() => {});
    };
    const step = async (next: IgJobStep) => {
      signal?.throwIfAborted();
      lastStep = next;
      await deps.setStep(job.id, next);
    };
    const aborted = new Promise<never>((_, reject) => {
      if (!signal) return;
      const onAbort = () => reject(new RetryableError(signal.reason instanceof Error ? signal.reason.message : 'job timed out'));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    aborted.catch(() => {});
    // Stopped when the job ends, however it ends, so a failed scrape does
    // not leave yt-dlp running or its file on disk.
    const requested = requestedUrlOf(job);
    // The post itself; for a share link, known once Instagram says where it leads.
    let postUrl = isShareLink(requested) ? '' : requested;
    const early = new AbortController();
    let prefetchedVideo: BundleOpts['prefetchedVideo'];
    const startPrefetch = () => {
      if (!deps.prefetchVideo || job.skipVideo || signal?.aborted || !VIDEO_URL.test(postUrl)) return;
      prefetchedVideo = { url: postUrl, path: deps.prefetchVideo(postUrl, signal ? AbortSignal.any([early.signal, signal]) : early.signal) };
      prefetchedVideo.path.catch(() => {});
    };
    startPrefetch();
    try {
      await Promise.race([pipeline(), aborted]);
    } catch (err) {
      if (deps.release && signal?.reason instanceof WorkerDraining) {
        // A restart is no fault of the job's: the next worker starts it over at once.
        console.warn(`[ig-worker] release id=${job.id}: ${signal.reason.message}`);
        log(lastStep, 'warn', `${signal.reason.message}; the import starts over`);
        try {
          // First, ahead of the log: the process may be killed any moment.
          await deps.release(job);
        } catch (releaseErr) {
          // The row stays `running`; the stale reaper re-queues it.
          console.warn(`[ig-worker] could not hand back id=${job.id}:`,
            releaseErr instanceof Error ? releaseErr.message : releaseErr);
        }
        await logged;
        return;
      }
      const e = err instanceof Error ? err : new Error(String(err));
      const retryable = !(err instanceof NonRetryableError);
      console.warn(`[ig-worker] fail id=${job.id} retryable=${retryable} err=${e.message}`);
      log(lastStep, 'error', e.message);
      // The job's lines, its error last, land before it reads as failed.
      await logged;
      try {
        await deps.fail(job.id, e, retryable);
      } catch (failErr) {
        // The row stays `running`; the stale reaper re-queues (or buries) it.
        console.warn(`[ig-worker] could not record failure for id=${job.id}:`,
          failErr instanceof Error ? failErr.message : failErr);
      }
    } finally {
      early.abort();
      void prefetchedVideo?.path.then(removeDownload).catch(() => {});
    }

    async function pipeline(): Promise<void> {
      await step('fetching');
      if (!requested) throw new NonRetryableError(`not an instagram post: ${job.dedupeKey}`);
      if (!postUrl) {
        if (!deps.resolveShareLink) throw new NonRetryableError(`cannot follow share link ${requested}`);
        const resolved = await deps.resolveShareLink(requested, signal);
        let target = '';
        try { target = normalizeInstagramUrl(resolved); } catch { /* not a post */ }
        if (!target || isShareLink(target)) throw new NonRetryableError(`share link ${requested} leads to no post`);
        postUrl = target;
        log('fetching', 'info', `share link leads to ${postUrl}`);
        startPrefetch();
      }
      const shortcode = shortcodeOf(postUrl);
      // A share link's post is filed under the post itself, so importing it
      // by its share link and by its own link shares one post and its places.
      const postKey = isShareLink(requested) ? postUrl : job.dedupeKey;
      log('fetching', 'info', 'starting fetch');
      // Short-circuit when we've already scraped this URL: the
      // instagram_posts table is keyed on dedupe_key and already holds
      // caption + media_urls + location_tag from the first fetch. Saves
      // a 3-9s Bright Data round-trip on resubmits / cross-user shares.
      const stored = deps.findCachedPost ? await deps.findCachedPost(postKey).catch(() => null) : null;
      // A stored post read from some other post is not this one's: read it afresh.
      const cached = stored && stored.shortcode === shortcode ? stored : null;
      if (cached) {
        log('fetching', 'info', 'cache hit: reusing stored post payload');
      } else if (stored) {
        log('fetching', 'warn', `stored post is ${stored.shortcode || 'unnamed'}, not ${shortcode}; reading it afresh`);
      }
      const fetched = await deps.fetchPost(postUrl, cached);
      // Whatever a scraper answers is filed under this job's post, so it must
      // be this post: anything else would land in every importer's copy.
      if (fetched.shortcode !== shortcode) {
        throw new NonRetryableError(`fetched post ${fetched.shortcode || '(none)'} is not the requested ${shortcode}`);
      }
      let payload: PostPayload = { ...fetched, url: postUrl };
      log('fetching', 'info',
        `got payload via ${payload.source}; ${payload.mediaItems.length} media item(s)` +
        (payload.locationTag ? `; location_tag="${payload.locationTag.name}"` : ''));

      // Copied alongside the read of the post: a few small pictures, done
      // long before the places are. A cached post that has its pictures
      // keeps them.
      const keepMedia = (post: PostPayload) => deps.keepMedia && !post.storedMedia?.length
        ? deps.keepMedia(post).catch(() => [])
        : Promise.resolve(undefined);
      let keptMedia = keepMedia(payload);

      await step('bundling');
      log('bundling', 'info', 'building extraction bundle');
      const bundleOpts: BundleOpts = {
        log: (level, message) => log('bundling', level, message),
        skipVideo: job.skipVideo,
        signal,
        prefetchedVideo,
      };
      let bundle = await deps.buildBundle(payload, bundleOpts);
      if (cached && bundle.imageDownloadFailed) {
        log('bundling', 'info', 'cached image downloads failed; refreshing the slide URLs');
        signal?.throwIfAborted();
        const fresh = await deps.fetchPost(postUrl, null).catch(() => null);
        signal?.throwIfAborted();
        if (fresh?.shortcode === shortcode && fresh.mediaItems.some((item) => item.type === 'image')) {
          payload = { ...fresh, url: postUrl, storedMedia: cached.storedMedia };
          keptMedia = keepMedia(payload);
          bundle = await deps.buildBundle(payload, bundleOpts);
        }
      }
      log('bundling', 'info',
        `caption=${bundle.caption.length} chars` +
        `; transcript=${bundle.transcript ? bundle.transcript.length + ' chars' : 'none'}` +
        `; ocr=${bundle.ocr ? bundle.ocr.length + ' chars' : 'none'}`);
      // Kick off the post upsert in parallel with extraction — the postId
      // isn't needed until savePlaces (5 phases later). This overlaps a
      // Supabase round-trip (~200-500ms) with the extract LLM call.
      const postIdPromise = keptMedia.then((media) => {
        if (media) log('bundling', 'info', `kept ${media.length} picture(s) of the post`);
        return deps.upsertPost(postKey, postUrl, payload, bundle.transcript, bundle.ocr, media);
      });
      // A later stage may fail first, and then nothing awaits this promise.
      // Its failure still reaches the job through the await before saving.
      postIdPromise.catch(() => {});

      await step('extracting');

      // If Gemini's primary video analyzer already produced places, skip the
      // Groq 3-vote extractor — the analyzer's output is what we'd ask the
      // secondary chain to confirm anyway, and re-running adds latency + cost.
      let voted: VotedPlace[];
      let extractionSucceeded = bundle.preExtractedPlaces !== undefined;
      let extractionError: unknown;
      const readText = async () => {
        try {
          const places = await deps.extract(bundle, {
            signal,
            log: (level, message) => log('extracting', level, message),
          });
          extractionSucceeded = true;
          return places;
        } catch (err) {
          signal?.throwIfAborted();
          extractionError = err;
          log('extracting', 'warn', `text extraction failed: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }
      };
      // Set once Gemini has read the bundle as it now stands and answered with
      // no places. The last-resort read below is the same request; it is
      // worth paying for only after comments have changed the bundle.
      let geminiFoundNothing = false;
      if (bundle.preExtractedPlaces && bundle.preExtractedPlaces.length > 0) {
        voted = bundle.preExtractedPlaces;
        log('extracting', 'info',
          `using Gemini primary extraction (${voted.length} place(s); bands: ` +
          voted.map(p => p.confidence_band).join(', ') + ')');
      } else if (deps.geminiPrimaryExtract) {
        // Gemini with Maps grounding leads for every post: one call,
        // checked against the live Maps index, over whatever the bundle
        // holds (caption, comments, transcript, on-screen text). The
        // gpt-oss-120b three-way vote is the backup when Gemini fails or
        // finds nothing.
        log('extracting', 'info',
          'trying Gemini w/ Maps grounding (primary)'
        );
        try {
          voted = await deps.geminiPrimaryExtract(bundle, signal);
          extractionSucceeded = true;
          geminiFoundNothing = voted.length === 0;
          if (voted.length > 0) {
            log('extracting', 'info',
              `Gemini primary returned ${voted.length} place(s); bands: ` +
              voted.map(p => p.confidence_band).join(', ')
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          extractionError = err;
          log('extracting', 'warn',
            `Gemini primary failed: ${msg}; falling back to gpt-oss-120b`
          );
          voted = [];
        }
        if (voted.length === 0) {
          signal?.throwIfAborted();
          const worthBackup = !geminiFoundNothing || !deps.hasVenueMention || await deps.hasVenueMention(bundle, signal);
          if (worthBackup) {
            log('extracting', 'info', 'Gemini returned 0 places; calling gpt-oss-120b ×3 backup');
            voted = await readText();
          } else {
            log('extracting', 'info', 'Decision 2 confirmed no named venue; skipping gpt-oss-120b ×3 backup');
          }
        }
      } else {
        log('extracting', 'info', 'calling gpt-oss-120b ×3 in parallel');
        voted = await readText();
      }

      // LATE-STAGE FALLBACK: when no place extracted from primary signals,
      // fetch comments and re-extract. Only triggers on full 0-result to keep
      // Bright Data quota usage bounded. Neither fallback is paid for once
      // the job has stopped.
      signal?.throwIfAborted();
      if (voted.length === 0 && deps.fetchComments && payload.url) {
        log('extracting', 'info',
          'no places from primary signals; fetching comments as fallback'
        );
        try {
          const comments = await deps.fetchComments(payload.url, { limit: 50, signal });
          if (comments.length === 0) {
            log('extracting', 'info',
              'no comments available — staying at 0 places'
            );
          } else {
            const rendered = renderCommentsForBundle(comments);
            log('extracting', 'info',
              `${comments.length} comments fetched, ${rendered.split('\n').length} after filter; re-extracting`
            );
            bundle.comments = rendered;
            const commentsWorthReading = !deps.hasVenueMention || await deps.hasVenueMention(bundle, signal);
            if (commentsWorthReading) {
              geminiFoundNothing = false;
              voted = await readText();
            } else {
              log('extracting', 'info', 'Decision 2 confirmed comments name no venue; skipping re-extraction');
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          log('extracting', 'warn',
            `comments fetch failed: ${msg}`
          );
        }
      }

      // GEMINI LAST-RESORT FALLBACK: primary + comments retry both came back
      // with 0 places. Try Gemini with Maps grounding before
      // giving up — Maps grounding can sometimes resolve a vague mention
      // ("the chicken place near Hannam") to a real venue.
      signal?.throwIfAborted();
      if (voted.length === 0 && deps.geminiExtract && !geminiFoundNothing) {
        log('extracting', 'info',
          'primary chain returned 0 places; trying Gemini with Maps grounding'
        );
        try {
          const geminiPlaces = await deps.geminiExtract(bundle, signal);
          extractionSucceeded = true;
          if (geminiPlaces.length > 0) {
            voted = geminiPlaces;
            log('extracting', 'info',
              `gemini fallback found ${voted.length} place(s); bands: ` +
              voted.map(p => p.confidence_band).join(', ')
            );
          } else {
            log('extracting', 'info',
              'gemini fallback also returned 0 places'
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          log('extracting', 'warn',
            `gemini fallback failed: ${msg}`
          );
        }
      }

      const hasMedia = payload.mediaItems.length > 0;
      if (voted.length === 0 && job.skipVideo && hasMedia && deps.continueWithMedia) {
        await postIdPromise;
        log('extracting', 'info', 'no caption or comment match; queuing a media read');
        await logged;
        signal?.throwIfAborted();
        await deps.continueWithMedia(job);
        return;
      }

      if (!extractionSucceeded) throw extractionError ?? new RetryableError('place extraction providers failed');
      const hasEvidence = [bundle.caption, bundle.transcript, bundle.ocr, bundle.locationTagName, bundle.comments].some((text) => text?.trim());
      const missingMedia = (hasMedia || VIDEO_URL.test(postUrl)) && !bundle.mediaRead;
      const emptyOutcome = voted.length > 0 ? null
        : missingMedia || !hasEvidence ? 'evidence_unavailable' : 'no_named_venue';
      if (emptyOutcome) {
        // No places. This is usually a CORRECT outcome (the post is about an
        // unnamed activity, a generic vibe, a person, etc.). Log a clear note
        // explaining the absence so the user doesn't think the worker broke.
        const why = explainEmptyExtraction(bundle);
        log('extracting', 'info',
          `extracted 0 places — ${why}`);
      } else {
        log('extracting', 'info',
          `voted ${voted.length} place(s); bands: ` +
          voted.map(p => p.confidence_band).join(', '));
      }

      // Every extractor's output is untrusted model text: only the most
      // confident places reach the paid lookups.
      if (voted.length > MAX_PLACES_PER_POST) {
        log('extracting', 'warn',
          `keeping the ${MAX_PLACES_PER_POST} most confident of ${voted.length} places`);
        voted = mostConfident(voted);
      }

      await step('geocoding');
      log('geocoding', 'info', 'querying Google Places + Kakao');
      const geocoded = await inChildSpan('instagram geocode', { 'places.count': voted.length }, async () => {
        const candidates = await mapLimit(voted, LOOKUP_CONCURRENCY, (v) => deps.geocode(v, payload.locationTag, {
          signal,
          log: (level, message) => log('geocoding', level, message),
        }), signal);
        return collapseBilingualPlaces(candidates, voted);
      });
      const srcCounts = geocoded.reduce((m, p) => {
        const k = p.geocode_source ?? 'none';
        m[k] = (m[k] ?? 0) + 1;
        return m;
      }, {} as Record<string, number>);
      log('geocoding', 'info',
        `geocode sources: ${Object.entries(srcCounts).map(([k, v]) => `${k}=${v}`).join(' ')}`);

      // Keep category changes out of pin selection and branch matching.
      const places = deps.refineCategories ? await deps.refineCategories(geocoded, signal) : geocoded;
      await step('saving');
      await inChildSpan('instagram save', { 'places.count': places.length }, async () => {
        const postId = await postIdPromise;
        log('saving', 'info', `saving ${places.length} place(s) to post #${postId}`);
        signal?.throwIfAborted();
        await deps.savePlaces(postId, job.userId, places.map((p) => ({
          ...p, busyness: null, busyness_source: null, busyness_confidence: null,
        })));
        signal?.throwIfAborted();
        await logged;
        signal?.throwIfAborted();
        await deps.complete(job, postId, emptyOutcome);
      });
      log('done', 'info', 'done');
      await logged;
      console.log(`[ig-worker] complete id=${job.id} places=${places.length} source=${payload.source}`);
    }
  };
}

/**
 * Heuristic explanation for a zero-place extraction. Surfaced in the worker
 * logs so the user understands WHY nothing was saved — usually the post is
 * about an activity or a person, not a specific venue.
 */
function explainEmptyExtraction(b: ExtractionBundle): string {
  const total =
    (b.caption?.length ?? 0) +
    (b.transcript?.length ?? 0) +
    (b.ocr?.length ?? 0);
  if (total < 30) {
    return 'the post has almost no text content (no caption, transcript, or readable on-screen text).';
  }
  if (!b.transcript && !b.ocr) {
    return 'only the caption was available and it did not name any specific venue or landmark.';
  }
  if (b.transcript && !b.locationTagName) {
    return 'the source mentions no specific named venue or landmark — likely a personal experience, ' +
           'product, or activity rather than a place. The transcript was reviewed.';
  }
  return 'no specific named venue or landmark could be confidently extracted from the available text.';
}
