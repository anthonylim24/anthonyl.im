import { ENODEVBROWSER, type ExtractionBundle, type PostPayload } from './types';
import { rm } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { tmpdir } from 'node:os';

export type BundleLog = (level: 'info'|'warn'|'error', message: string) => Promise<void> | void;

export interface BundleOpts {
  log?: BundleLog;
  /** When true, skip the entire video/image pipeline (download, transcribe,
   *  frame extraction, OCR). The bundle contains caption + locationTag +
   *  hashtags + mentions only. Cuts job runtime from ~90s to ~10s. */
  skipVideo?: boolean;
  /** The job's signal. When it aborts, the running stage is aborted with it
   *  and the build rejects before starting another. */
  signal?: AbortSignal;
  /** A yt-dlp download of `url` the job started before it had the post, so
   *  the download ran alongside the scrape. The caller removes the file. */
  prefetchedVideo?: { url: string; path: Promise<string> };
}

export interface BundleDeps {
  transcribe: (input: { filePath: string; biasPrompt: string; signal?: AbortSignal }) => Promise<string>;
  ocr: (imagePath: string) => Promise<string>;
  downloadVideo: (url: string, signal?: AbortSignal) => Promise<string>;
  /** Primary downloader: yt-dlp against the canonical IG post URL. Fast
   *  (3-5s) when not rate-limited from the host's IP. */
  downloadVideoFallback?: (igUrl: string, signal?: AbortSignal) => Promise<string>;
  /** Tertiary downloader: headless-browser extraction of the
   *  `/p/SHORTCODE/embed/` iframe. Bypasses IG's login wall for datacenter
   *  IPs by hitting the embed endpoint (designed for third-party blog
   *  embeds). ~10-30s/fetch, free, ~190 MB RAM. Requires dev-browser on
   *  the server's PATH; skipped cleanly if not installed. */
  downloadVideoHeadless?: (igUrl: string, signal?: AbortSignal) => Promise<string>;
  downloadImage: (url: string, signal?: AbortSignal) => Promise<string>;
  extractFrames: (videoPath: string, count?: number, signal?: AbortSignal) => Promise<string[]>;
  biasPrompt?: string;
  /** PRIMARY video analysis: one-shot Gemini call returning
   *  transcript + OCR text + extracted places (with Maps grounding) in a
   *  single API trip. Skips the Groq Whisper + ffmpeg-frames + Vision OCR
   *  pipeline when it succeeds; that pipeline is the fallback when this
   *  function throws (rate-limit, parse error, content policy, etc.). */
  geminiVideoAnalyzer?: (
    post: PostPayload,
    videoPath: string,
    signal?: AbortSignal,
  ) => Promise<{ transcript: string; ocrText: string; places: import('./types').VotedPlace[] }>;
  /** PRIMARY carousel analysis: parallel to geminiVideoAnalyzer but for
   *  image-carousel posts. Uploads each image, reads on-screen text on
   *  every slide, and returns OCR + structured places with Maps
   *  grounding in one call. Falls back to the per-image Google Vision
   *  OCR chain on failure. */
  geminiCarouselAnalyzer?: (
    post: PostPayload,
    imagePaths: string[],
    signal?: AbortSignal,
  ) => Promise<{ ocrText: string; places: import('./types').VotedPlace[] }>;
}

export type BundleBuilder = (post: PostPayload, opts?: BundleOpts) => Promise<ExtractionBundle>;

const HASHTAG_RE = /#([\p{L}\p{N}_]+)/gu;
const MENTION_RE = /@([a-zA-Z0-9_.]+)/g;

const TIMEOUT_DOWNLOAD_MS = 120_000;
const TIMEOUT_TRANSCRIBE_MS = 90_000;
// Tight cap on the Gemini one-shot video call. Live runs are 15-45s end-to-
// end; anything longer is a stuck request — fail fast so the Whisper+OCR
// backup chain still has budget within the worker job timeout.
const TIMEOUT_GEMINI_ANALYZER_MS = 60_000;
const TIMEOUT_FFMPEG_MS = 60_000;
const TIMEOUT_OCR_MS = 20_000;

async function withTimeout<T>(p: Promise<T>, ms: number, label: string, ctrl?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tip = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (ctrl) ctrl.abort();
      reject(new Error(`${label} timed out after ${Math.round(ms/1000)}s`));
    }, ms);
  });
  try {
    return await Promise.race([p, tip]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createBundleBuilder(deps: BundleDeps): BundleBuilder {
  return async function build(post, opts = {}) {
    const job = opts.signal;
    job?.throwIfAborted();
    // Each stage gets a controller its own timeout aborts, with a signal that
    // also follows the job's. A stopped job starts no new stage.
    const stage = () => {
      job?.throwIfAborted();
      const ctrl = new AbortController();
      return { ctrl, signal: job ? AbortSignal.any([ctrl.signal, job]) : ctrl.signal };
    };
    const log = opts.log ?? (async () => {});
    const hashtags = [...post.caption.matchAll(HASHTAG_RE)].map(m => m[1]);
    const mentions = [...post.caption.matchAll(MENTION_RE)].map(m => m[1]);

    // Fast-path: user opted out of the video pipeline entirely.
    if (opts.skipVideo) {
      await log('info', 'video pipeline skipped per user request');
      return {
        caption: post.caption,
        locationTagName: post.locationTag?.name,
        hashtags,
        mentions,
      };
    }

    const video = post.mediaItems.find(m => m.type === 'video');
    const images = post.mediaItems.filter(m => m.type === 'image');

    let transcript: string | undefined;
    let ocr: string | undefined;
    let mediaRead = false;
    let imageDownloadFailed = false;
    const tmpPaths: string[] = [];
    // Only track dirs that are proper subdirectories of tmpdir (mkdtemp-created).
    // Guard against test mocks that return paths directly under a system tmp root
    // (e.g. /tmp/img.jpg) where dirname would be a protected system directory.
    const rootTmp = tmpdir();
    const trackTmpDir = (filePath: string) => {
      const dir = dirname(filePath);
      // Only register dirs that sit inside rootTmp (i.e. actual mkdtemp output).
      if (dir.startsWith(rootTmp + sep)) {
        tmpPaths.push(dir);
      }
    };

    try {
      if (video) {
        // 1. Download video.
        //
        // Empirically the scraper-supplied CDN URL throttles cloud-IP fetches —
        // we hit the 60s timeout on essentially every reel. yt-dlp resolves
        // its own CDN URL against the canonical IG post and consistently
        // returns the file in 3-5s, so we use it as the primary path when
        // available. Direct `fetch` stays as a fallback for the edge case
        // where the post's canonical URL is unavailable.
        const t0 = Date.now();
        let localPath: string | null = null;

        const early = opts.prefetchedVideo;
        if (early) {
          const yt = stage();
          await log('info', `downloading video via yt-dlp from ${early.url} (started with the fetch)…`);
          try {
            localPath = await withTimeout(early.path, TIMEOUT_DOWNLOAD_MS, 'yt-dlp download', yt.ctrl);
            trackTmpDir(localPath);
            await log('info', `video saved via yt-dlp (${Date.now() - t0}ms after the fetch)`);
          } catch (err) {
            await log('warn', `early yt-dlp download failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        // The early download already asked yt-dlp for this address: asking
        // again would only repeat the failure.
        if (!localPath && deps.downloadVideoFallback && post.url && post.url !== early?.url) {
          const yt = stage();
          await log('info', `downloading video via yt-dlp from ${post.url}…`);
          try {
            localPath = await withTimeout(
              deps.downloadVideoFallback(post.url, yt.signal),
              TIMEOUT_DOWNLOAD_MS, 'yt-dlp download', yt.ctrl,
            );
            trackTmpDir(localPath);
            await log('info', `video saved via yt-dlp (${Date.now() - t0}ms)`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('ENOYTDLP')) {
              const hint = process.platform === 'darwin'
                ? '`brew install yt-dlp`'
                : '`apt install yt-dlp`';
              await log('warn',
                `yt-dlp not in the server's $PATH — falling back to direct CDN fetch. ` +
                `If already installed (try ${hint}), make sure the bun process's PATH ` +
                'includes the install dir AND restart bun (the yt-dlp probe is cached at boot).');
            } else {
              await log('warn', `yt-dlp download failed: ${msg}; trying direct CDN fetch`);
            }
          }
        }

        if (!localPath) {
          // 2nd path: direct CDN fetch of the videoUrl we already have. Cheap
          // when it hasn't expired yet (IG signs URLs for ~10-30 min).
          const dl = stage();
          const host = (() => { try { return new URL(video.url).hostname; } catch { return video.url.slice(0, 40); } })();
          await log('info', `downloading video from ${host}…`);
          try {
            localPath = await withTimeout(
              deps.downloadVideo(video.url, dl.signal),
              TIMEOUT_DOWNLOAD_MS, 'video download', dl.ctrl,
            );
            trackTmpDir(localPath);
            await log('info', `video saved via direct fetch (${Date.now() - t0}ms)`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await log('warn', `direct CDN download failed: ${msg}; trying headless extraction…`);
          }
        }

        if (!localPath && deps.downloadVideoHeadless && post.url) {
          // 3rd path: headless-browser extraction of /embed/ iframe.
          // Works anonymously, bypasses datacenter-IP login walls, and
          // pulls a fresh <video src> from the rendered DOM.
          const hl = stage();
          try {
            localPath = await withTimeout(
              deps.downloadVideoHeadless(post.url, hl.signal),
              TIMEOUT_DOWNLOAD_MS, 'headless extraction', hl.ctrl,
            );
            trackTmpDir(localPath);
            await log('info', `video saved via headless extraction (${Date.now() - t0}ms)`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes(ENODEVBROWSER)) {
              await log('warn',
                `dev-browser not on server PATH — headless fallback skipped. ` +
                'Install once: `npm install -g dev-browser && dev-browser install`');
            } else {
              await log('warn', `headless extraction failed: ${msg} — bundle will have no transcript/frames`);
            }
          }
        }

        job?.throwIfAborted();
        if (!localPath) {
          return { caption: post.caption, transcript, ocr,
                   locationTagName: post.locationTag?.name, hashtags, mentions };
        }

        // PRIMARY: Gemini one-shot — uploads the video and returns
        // transcript + OCR + extracted places (with Maps grounding) in a
        // single call. Subsumes the Whisper + frames + Vision OCR chain
        // when it succeeds.
        if (deps.geminiVideoAnalyzer) {
          const g = stage();
          await log('info', 'analyzing video via Gemini (transcript + OCR + places + Maps grounding)…');
          const tGem = Date.now();
          try {
            const result = await withTimeout(
              deps.geminiVideoAnalyzer(post, localPath, g.signal),
              TIMEOUT_GEMINI_ANALYZER_MS,
              'Gemini video analyzer', g.ctrl,
            );
            await log('info',
              `Gemini analyzer done (${Date.now() - tGem}ms): transcript=${result.transcript.length} chars, ` +
              `ocr=${result.ocrText.length} chars, ${result.places.length} place(s)`);
            return {
              caption: post.caption,
              transcript: result.transcript || undefined,
              ocr: result.ocrText || undefined,
              locationTagName: post.locationTag?.name,
              hashtags,
              mentions,
              mediaRead: true,
              preExtractedPlaces: result.places,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await log('warn',
              `Gemini analyzer failed (${msg.slice(0, 120)}); falling back to Whisper + Vision OCR pipeline`);
          }
        }

        // 2. Transcribe + frames in parallel, each with its own timeout
        const tr = stage();
        const fr = stage();
        await log('info', 'transcribing audio (Whisper dual-pass) + extracting frames…');
        const t1 = Date.now();
        const [maybeTranscript, frames] = await Promise.all([
          withTimeout(
            deps.transcribe({ filePath: localPath, biasPrompt: deps.biasPrompt ?? '', signal: tr.signal }),
            TIMEOUT_TRANSCRIBE_MS, 'transcribe', tr.ctrl,
          ).then((heard) => ({ heard, read: true })).catch(async (err) => {
            await log('warn', `transcribe failed: ${err instanceof Error ? err.message : String(err)}`);
            return { heard: '', read: false };
          }),
          withTimeout(
            deps.extractFrames(localPath, 5, fr.signal),
            TIMEOUT_FFMPEG_MS, 'extract frames', fr.ctrl,
          ).then(framePaths => {
            if (framePaths.length) trackTmpDir(framePaths[0]);
            return framePaths;
          }).catch(async (err) => {
            await log('warn', `frame extraction failed: ${err instanceof Error ? err.message : String(err)}`);
            return [] as string[];
          }),
        ]);
        transcript = maybeTranscript.heard || undefined;
        await log('info', `transcript=${transcript ? transcript.length + ' chars' : 'none'}, ${frames.length} frame(s) (${Date.now() - t1}ms)`);

        // 3. OCR each frame
        job?.throwIfAborted();
        if (frames.length) {
          await log('info', `OCR\'ing ${frames.length} frame(s)…`);
          const t2 = Date.now();
          const texts = await Promise.all(frames.map((f, i) =>
            withTimeout(deps.ocr(f), TIMEOUT_OCR_MS, 'ocr frame')
              .then(t => t ? `[frame ${i+1}] ${t}` : '')
              .catch(() => null)));
          mediaRead = maybeTranscript.read && texts.every((t) => t !== null);
          const joined = texts.filter(Boolean).join('\n');
          if (joined) ocr = joined;
          await log('info', `frame OCR: ${texts.filter(Boolean).length}/${frames.length} had text (${Date.now() - t2}ms)`);
        }
      } else if (images.length) {
        // Download every image up front — both the Gemini carousel path
        // and the Vision OCR fallback need local files. Done once so the
        // fallback doesn't re-download on Gemini failure.
        await log('info', `downloading ${images.length} carousel image(s)…`);
        const tDl = Date.now();
        const localPaths = await Promise.all(images.map(async (img) => {
          const dl = stage();
          return withTimeout(
            deps.downloadImage(img.url, dl.signal), TIMEOUT_DOWNLOAD_MS, 'image download', dl.ctrl,
          ).then(p => { trackTmpDir(p); return p; }).catch(() => null);
        }));
        job?.throwIfAborted();
        const okPaths = localPaths.filter((p): p is string => Boolean(p));
        imageDownloadFailed = okPaths.length !== images.length;
        await log('info', `downloaded ${okPaths.length}/${images.length} image(s) (${Date.now() - tDl}ms)`);

        // PRIMARY: Gemini carousel analyzer — uploads every slide and
        // returns OCR + extracted places (with Maps grounding) in a
        // single call. Subsumes the per-image Vision OCR + gpt-oss-120b
        // chain when it succeeds. Lets the model use cross-slide visual
        // context (Korean signage, neighborhood cues, repeated venue
        // patterns) to infer e.g. "all of these are Seoul restaurants"
        // even when no single slide states the city.
        if (deps.geminiCarouselAnalyzer && okPaths.length > 0) {
          const c = stage();
          await log('info', `analyzing ${okPaths.length} carousel image(s) via Gemini (OCR + places + Maps grounding)…`);
          const tGem = Date.now();
          try {
            const result = await withTimeout(
              deps.geminiCarouselAnalyzer(post, okPaths, c.signal),
              TIMEOUT_GEMINI_ANALYZER_MS,
              'Gemini carousel analyzer', c.ctrl,
            );
            await log('info',
              `Gemini carousel analyzer done (${Date.now() - tGem}ms): ` +
              `ocr=${result.ocrText.length} chars, ${result.places.length} place(s)`);
            return {
              caption: post.caption,
              ocr: result.ocrText || undefined,
              locationTagName: post.locationTag?.name,
              hashtags,
              mentions,
              mediaRead: okPaths.length === images.length,
              imageDownloadFailed,
              preExtractedPlaces: result.places,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await log('warn',
              `Gemini carousel analyzer failed (${msg.slice(0, 120)}); falling back to Vision OCR per image`);
          }
        }

        job?.throwIfAborted();
        await log('info', `OCR\'ing ${okPaths.length} carousel image(s)…`);
        const t0 = Date.now();
        const texts = await Promise.all(okPaths.map((localPath, i) =>
          withTimeout(deps.ocr(localPath), TIMEOUT_OCR_MS, 'ocr image')
            .then(t => t ? `[image ${i+1}] ${t}` : '')
            .catch(() => null)));
        mediaRead = okPaths.length === images.length && texts.every((t) => t !== null);
        const joined = texts.filter(Boolean).join('\n');
        if (joined) ocr = joined;
        await log('info', `carousel OCR: ${texts.filter(Boolean).length}/${okPaths.length} had text (${Date.now() - t0}ms)`);
      } else {
        await log('info', 'no video or images on post — caption-only bundle');
      }

      return {
        caption: post.caption,
        transcript,
        ocr,
        mediaRead,
        imageDownloadFailed,
        locationTagName: post.locationTag?.name,
        hashtags,
        mentions,
      };
    } finally {
      if (tmpPaths.length) {
        const uniqueDirs = [...new Set(tmpPaths)];
        await Promise.all(uniqueDirs.map(dir => rm(dir, { recursive: true, force: true })));
        console.info(`[ig:bundle] cleaned ${uniqueDirs.length} tmp dir(s)`);
      }
    }
  };
}
