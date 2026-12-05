// server/src/igPlaces/process.ts
import type { IgJob, IgJobStep, PostPayload, ExtractionBundle, VotedPlace, EnrichedPlace, LocationTag } from './types';
import { NonRetryableError, RetryableError } from './types';
import type { BundleOpts } from './buildBundle';
import type { Geocoder } from './geocode';
import type { Queue } from './queue';
import type { IgComment } from './fetchComments';
import { renderCommentsForBundle } from './fetchComments';
import type { BusynessFetcher } from './fetchBusyness';

export interface ProcessorDeps {
  fetchPost:   (url: string, cached: PostPayload | null) => Promise<PostPayload>;
  upsertPost:  (dedupeKey: string, url: string, p: PostPayload, transcript: string | undefined, ocr: string | undefined) => Promise<number>;
  buildBundle: (p: PostPayload, opts?: BundleOpts) => Promise<ExtractionBundle>;
  extract:     (b: ExtractionBundle, opts?: { log?: (level: 'info'|'warn'|'error', message: string) => Promise<void> | void }) => Promise<VotedPlace[]>;
  geocode:     Geocoder;
  savePlaces:  (postId: number, userId: string, places: EnrichedPlace[]) => Promise<void>;
  complete:    (job: IgJob, postId: number) => Promise<void>;
  fail:        (jobId: number, error: Error, retryable: boolean) => Promise<void>;
  setStep:     (jobId: number, step: IgJobStep) => Promise<void>;
  log:         Queue['log'];
  /** Optional: fetches top-liked comments for a post URL. When present and
   *  primary extraction yields 0 places, comments are appended to the bundle
   *  and extraction is retried once. */
  fetchComments?: (igUrl: string, opts?: { limit?: number; signal?: AbortSignal }) => Promise<IgComment[]>;
  /** Optional last-resort extractor (Gemini with Maps
   *  grounding). Called only when the primary (+comments) chain yields
   *  0 places. */
  geminiExtract?: (b: ExtractionBundle) => Promise<VotedPlace[]>;
  /** Optional skip-video primary extractor (Gemini with Maps grounding).
   *  When a job has `skipVideo: true` the bundle never gets a video
   *  signal — Gemini handles the caption-only extraction directly with
   *  grounding, before the gpt-oss-120b 3-vote backup. Model in use:
   *  see gemini.ts → GEMINI_MODEL. */
  geminiPrimaryExtract?: (b: ExtractionBundle) => Promise<VotedPlace[]>;
  /** Optional cache hook: if a previous job already fetched + stored this
   *  URL's PostPayload in instagram_posts, return it here so we skip the
   *  3-9s Bright Data round-trip. Returning null means "no cache hit;
   *  go fetch fresh". The cached row's media URLs may be expired — the
   *  downstream video chain (yt-dlp / direct CDN / headless) handles that
   *  by re-resolving from the canonical post URL. */
  findCachedPost?: (dedupeKey: string) => Promise<PostPayload | null>;
  /** Optional busyness fetcher. When present, called after geocoding to
   *  annotate each place with a typical busyness level. Best-effort —
   *  failures are logged but never block the save step. */
  fetchBusyness?: BusynessFetcher;
}

export function createProcessor(deps: ProcessorDeps) {
  return async function process(job: IgJob, signal?: AbortSignal): Promise<void> {
    let lastStep: IgJobStep = 'queued';
    // Once the worker's deadline passes, the job is failed right away and the
    // pipeline stops at its next step instead of writing to a job it no
    // longer owns.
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
    try {
      await Promise.race([pipeline(), aborted]);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      const retryable = !(err instanceof NonRetryableError);
      console.warn(`[ig-worker] fail id=${job.id} retryable=${retryable} err=${e.message}`);
      await deps.log(job.id, lastStep, 'error', e.message).catch(() => {});
      try {
        await deps.fail(job.id, e, retryable);
      } catch (failErr) {
        // The row stays `running`; the stale reaper re-queues (or buries) it.
        console.warn(`[ig-worker] could not record failure for id=${job.id}:`,
          failErr instanceof Error ? failErr.message : failErr);
      }
    }

    async function pipeline(): Promise<void> {
      await step('fetching');
      await deps.log(job.id, 'fetching', 'info', 'starting fetch').catch(() => {});
      // Short-circuit when we've already scraped this URL: the
      // instagram_posts table is keyed on dedupe_key and already holds
      // caption + media_urls + location_tag from the first fetch. Saves
      // a 3-9s Bright Data round-trip on resubmits / cross-user shares.
      const cached = deps.findCachedPost ? await deps.findCachedPost(job.dedupeKey).catch(() => null) : null;
      if (cached) {
        await deps.log(job.id, 'fetching', 'info', 'cache hit: reusing stored post payload').catch(() => {});
      }
      const payload = await deps.fetchPost(job.url, cached);
      await deps.log(job.id, 'fetching', 'info',
        `got payload via ${payload.source}; ${payload.mediaItems.length} media item(s)` +
        (payload.locationTag ? `; location_tag="${payload.locationTag.name}"` : ''))
        .catch(() => {});

      await step('bundling');
      await deps.log(job.id, 'bundling', 'info', 'building extraction bundle').catch(() => {});
      const bundle = await deps.buildBundle(payload, {
        log: (level, message) => deps.log(job.id, 'bundling', level, message).catch(() => {}),
        skipVideo: job.skipVideo,
        signal,
      });
      await deps.log(job.id, 'bundling', 'info',
        `caption=${bundle.caption.length} chars` +
        `; transcript=${bundle.transcript ? bundle.transcript.length + ' chars' : 'none'}` +
        `; ocr=${bundle.ocr ? bundle.ocr.length + ' chars' : 'none'}`)
        .catch(() => {});
      // Kick off the post upsert in parallel with extraction — the postId
      // isn't needed until savePlaces (5 phases later). This overlaps a
      // Supabase round-trip (~200-500ms) with the extract LLM call.
      const postIdPromise = deps.upsertPost(job.dedupeKey, job.url, payload, bundle.transcript, bundle.ocr);
      // A later stage may fail first, and then nothing awaits this promise.
      // Its failure still reaches the job through the await before saving.
      postIdPromise.catch(() => {});

      await step('extracting');

      // If Gemini's primary video analyzer already produced places, skip the
      // Groq 3-vote extractor — the analyzer's output is what we'd ask the
      // secondary chain to confirm anyway, and re-running adds latency + cost.
      let voted: VotedPlace[];
      // Set once Gemini has read the bundle as it now stands and answered with
      // no places. The last-resort read below is the same request; it is
      // worth paying for only after comments have changed the bundle.
      let geminiFoundNothing = false;
      if (bundle.preExtractedPlaces && bundle.preExtractedPlaces.length > 0) {
        voted = bundle.preExtractedPlaces;
        await deps.log(job.id, 'extracting', 'info',
          `using Gemini primary extraction (${voted.length} place(s); bands: ` +
          voted.map(p => p.confidence_band).join(', ') + ')').catch(() => {});
      } else if (deps.geminiPrimaryExtract) {
        // Gemini with Maps grounding leads for every post: one call,
        // checked against the live Maps index, over whatever the bundle
        // holds (caption, comments, transcript, on-screen text). The
        // gpt-oss-120b three-way vote is the backup when Gemini fails or
        // finds nothing.
        await deps.log(job.id, 'extracting', 'info',
          'trying Gemini w/ Maps grounding (primary)'
        ).catch(() => {});
        try {
          voted = await deps.geminiPrimaryExtract(bundle);
          geminiFoundNothing = voted.length === 0;
          if (voted.length > 0) {
            await deps.log(job.id, 'extracting', 'info',
              `Gemini primary returned ${voted.length} place(s); bands: ` +
              voted.map(p => p.confidence_band).join(', ')
            ).catch(() => {});
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await deps.log(job.id, 'extracting', 'warn',
            `Gemini primary failed: ${msg}; falling back to gpt-oss-120b`
          ).catch(() => {});
          voted = [];
        }
        if (voted.length === 0) {
          await deps.log(job.id, 'extracting', 'info', 'Gemini returned 0 places; calling gpt-oss-120b ×3 backup').catch(() => {});
          voted = await deps.extract(bundle, {
            log: (level, message) => deps.log(job.id, 'extracting', level, message).catch(() => {}),
          });
        }
      } else {
        await deps.log(job.id, 'extracting', 'info', 'calling gpt-oss-120b ×3 in parallel').catch(() => {});
        voted = await deps.extract(bundle, {
          log: (level, message) => deps.log(job.id, 'extracting', level, message).catch(() => {}),
        });
      }

      // LATE-STAGE FALLBACK: when no place extracted from primary signals,
      // fetch comments and re-extract. Only triggers on full 0-result to keep
      // Bright Data quota usage bounded. Neither fallback is paid for once
      // the job has stopped.
      signal?.throwIfAborted();
      if (voted.length === 0 && deps.fetchComments && payload.url) {
        await deps.log(job.id, 'extracting', 'info',
          'no places from primary signals; fetching comments as fallback'
        ).catch(() => {});
        try {
          const comments = await deps.fetchComments(payload.url, { limit: 50, signal });
          if (comments.length === 0) {
            await deps.log(job.id, 'extracting', 'info',
              'no comments available — staying at 0 places'
            ).catch(() => {});
          } else {
            const rendered = renderCommentsForBundle(comments);
            await deps.log(job.id, 'extracting', 'info',
              `${comments.length} comments fetched, ${rendered.split('\n').length} after filter; re-extracting`
            ).catch(() => {});
            bundle.comments = rendered;
            geminiFoundNothing = false;
            voted = await deps.extract(bundle, {
              log: (l, m) => deps.log(job.id, 'extracting', l, m).catch(() => {}),
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await deps.log(job.id, 'extracting', 'warn',
            `comments fetch failed: ${msg}`
          ).catch(() => {});
        }
      }

      // GEMINI LAST-RESORT FALLBACK: primary + comments retry both came back
      // with 0 places. Try Gemini with Maps grounding before
      // giving up — Maps grounding can sometimes resolve a vague mention
      // ("the chicken place near Hannam") to a real venue.
      signal?.throwIfAborted();
      if (voted.length === 0 && deps.geminiExtract && !geminiFoundNothing) {
        await deps.log(job.id, 'extracting', 'info',
          'primary chain returned 0 places; trying Gemini with Maps grounding'
        ).catch(() => {});
        try {
          const geminiPlaces = await deps.geminiExtract(bundle);
          if (geminiPlaces.length > 0) {
            voted = geminiPlaces;
            await deps.log(job.id, 'extracting', 'info',
              `gemini fallback found ${voted.length} place(s); bands: ` +
              voted.map(p => p.confidence_band).join(', ')
            ).catch(() => {});
          } else {
            await deps.log(job.id, 'extracting', 'info',
              'gemini fallback also returned 0 places'
            ).catch(() => {});
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await deps.log(job.id, 'extracting', 'warn',
            `gemini fallback failed: ${msg}`
          ).catch(() => {});
        }
      }

      if (voted.length === 0) {
        // No places. This is usually a CORRECT outcome (the post is about an
        // unnamed activity, a generic vibe, a person, etc.). Log a clear note
        // explaining the absence so the user doesn't think the worker broke.
        const why = explainEmptyExtraction(bundle);
        await deps.log(job.id, 'extracting', 'info',
          `extracted 0 places — ${why}`).catch(() => {});
      } else {
        await deps.log(job.id, 'extracting', 'info',
          `voted ${voted.length} place(s); bands: ` +
          voted.map(p => p.confidence_band).join(', '))
          .catch(() => {});
      }

      await step('geocoding');
      await deps.log(job.id, 'geocoding', 'info', 'querying Google Places + Kakao in parallel').catch(() => {});
      const geocoded = await Promise.all(voted.map(v => deps.geocode(v, payload.locationTag, {
        log: (level, message) => deps.log(job.id, 'geocoding', level, message).catch(() => {}),
      })));
      const srcCounts = geocoded.reduce((m, p) => {
        const k = p.geocode_source ?? 'none';
        m[k] = (m[k] ?? 0) + 1;
        return m;
      }, {} as Record<string, number>);
      await deps.log(job.id, 'geocoding', 'info',
        `geocode sources: ${Object.entries(srcCounts).map(([k, v]) => `${k}=${v}`).join(' ')}`)
        .catch(() => {});

      // Best-effort busyness enrichment — runs in parallel across places.
      // Failures are logged but never block saving.
      let enriched: EnrichedPlace[];
      if (deps.fetchBusyness && geocoded.length > 0) {
        await deps.log(job.id, 'geocoding', 'info', 'fetching busyness data in parallel').catch(() => {});
        const busynessResults = await Promise.allSettled(
          geocoded.map((p) => deps.fetchBusyness!(p)),
        );
        enriched = geocoded.map((p, i) => {
          const r = busynessResults[i];
          if (r.status === 'fulfilled') {
            return {
              ...p,
              busyness: r.value.busyness,
              busyness_source: r.value.source,
              busyness_confidence: r.value.confidence,
            };
          }
          return { ...p, busyness: null, busyness_source: null, busyness_confidence: null };
        });
        const bCounts = enriched.reduce((m, p) => {
          if (p.busyness) m[p.busyness] = (m[p.busyness] ?? 0) + 1;
          return m;
        }, {} as Record<string, number>);
        await deps.log(job.id, 'geocoding', 'info',
          `busyness: ${Object.entries(bCounts).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}`)
          .catch(() => {});
      } else {
        enriched = geocoded.map((p) => ({
          ...p, busyness: null, busyness_source: null, busyness_confidence: null,
        }));
      }

      await step('saving');
      // postIdPromise was kicked off in parallel with extraction — await
      // it here. If the extract phase took longer than the upsert (the
      // common case), this resolves instantly.
      const postId = await postIdPromise;
      await deps.log(job.id, 'saving', 'info', `saving ${enriched.length} place(s) to post #${postId}`).catch(() => {});
      signal?.throwIfAborted();
      await deps.savePlaces(postId, job.userId, enriched);

      signal?.throwIfAborted();
      await deps.complete(job, postId);
      await deps.log(job.id, 'done', 'info', 'done').catch(() => {});
      console.log(`[ig-worker] complete id=${job.id} places=${enriched.length} source=${payload.source}`);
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
