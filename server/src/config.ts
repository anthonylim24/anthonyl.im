import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clerkSecretFor, isPreviewEnvironment, previewClerkJwksUrl } from './railwayEnv';

const isTruthy = (v: string | undefined) => v !== undefined && v !== 'false' && v !== '0';

/**
 * A positive number from the environment, or `fallback` (with a warning)
 * when the value is blank or not one. `Number()` alone read a blank
 * IG_WORKER_STALE_SEC as 0 (every job reaped and timed out at once) and
 * "1m" as NaN (a timer that fires every millisecond).
 */
export function positiveNumber(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw.trim());
  if (raw.trim() !== '' && Number.isFinite(n) && n > 0) return n;
  console.warn(`[config] ${name}=${JSON.stringify(raw)} is not a positive number; using ${fallback}`);
  return fallback;
}

/** Extract VITE_DEV_BEARER from a frontend .env file's text. Exported for tests. */
export function parseDevBearer(envText: string): string | undefined {
  const m = envText.match(/^\s*VITE_DEV_BEARER\s*=\s*(.+)\s*$/m);
  const value = m?.[1]?.trim().replace(/^["']|["']$/g, '');
  return value || undefined;
}

/**
 * Local-dev auth bridge. The frontend dev server hands out VITE_DEV_BEARER
 * (frontend/.env) as its bearer token — see frontend/src/lib/safeAuth.ts.
 * When the backend has no explicit IG_DEV_BEARER, mirror the frontend's
 * value so a bare `bun --watch server/app.ts` + `bun run dev` stack
 * authenticates out of the box instead of 401ing on every gated route.
 *
 * Inert in production: guarded on NODE_ENV, and the image's frontend build takes no
 * VITE_DEV_BEARER (the Dockerfile declares no such build argument).
 */
function readFrontendDevBearer(): string | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  try {
    const envPath = resolve(import.meta.dir, '../../frontend/.env');
    return parseDevBearer(readFileSync(envPath, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Accepted dev bearers: IG_DEV_BEARER plus every VITE_DEV_BEARER we can
 *  see — process env AND frontend/.env. Cloud agents often have the Vite
 *  token only in the environment, with no frontend/.env file; both must work
 *  even when the values differ.
 *
 *  Production accepts none, and neither does any Railway environment (a
 *  preview runs beside the live database) whatever NODE_ENV says. A dev
 *  bearer there is a master key to every Clerk-gated route, so a stray
 *  variable is ignored with a loud warning instead of throwing: it must not
 *  take the site down either. */
export function resolveDevBearers(
  env: NodeJS.ProcessEnv = process.env,
  fileBearer: string | undefined = readFrontendDevBearer(),
): string | string[] | undefined {
  const railway = env.RAILWAY_ENVIRONMENT_NAME?.trim();
  if (env.NODE_ENV === "production" || railway) {
    const stray = (["IG_DEV_BEARER", "VITE_DEV_BEARER"] as const).filter((k) => env[k]?.trim());
    if (stray.length) {
      const where = env.NODE_ENV === "production" ? "with NODE_ENV=production" : `in Railway environment ${railway}`;
      console.warn(
        `[config] !!! ${stray.join(" and ")} set ${where} — IGNORED. ` +
          "Dev bearers never authenticate in production or on Railway; remove them from the environment.",
      );
    }
    return undefined;
  }
  const bearers = [env.IG_DEV_BEARER, env.VITE_DEV_BEARER, fileBearer]
    .map((v) => v?.trim())
    .filter((v): v is string => !!v);
  const unique = [...new Set(bearers)];
  if (unique.length === 0) return undefined;
  return unique.length === 1 ? unique[0] : unique;
}

// A Railway PR environment runs a pull request's code beside the live
// database (docs/pr-previews.md). Whatever its variables say, it never claims
// rows from the shared queues and never verifies production sign-ins.
const preview = isPreviewEnvironment();

export const config = {
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',

  supabaseUrl: process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL,
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,

  groqApiKey: process.env.GROQ_API_KEY,
  // Optional Cerebras Inference fallback. When set, a Groq 429 on the place
  // extractor retries the same call against Cerebras (same gpt-oss-120b model,
  // OpenAI-compatible API). Only if Cerebras also 429s do we re-queue the job.
  cerebrasApiKey: process.env.CEREBRAS_API_KEY,
  // Optional Gemini API key. Powers (a) the primary video analyzer
  // (transcript + OCR + place extraction with Maps grounding in one call),
  // (b) the skip-video text extractor, (c) the Groq-Whisper 429 fallback,
  // and (d) the last-resort text extractor when the primary chain yields
  // 0 places. Model: gemini.ts → IG_GEMINI_MODEL.
  geminiApiKey: process.env.GEMINI_API_KEY,
  // Bright Data Web Scraper API — initial Instagram post metadata fetch
  // (caption + videoUrl + locationTag) + comments fallback. Synchronous
  // /datasets/v3/scrape endpoint, one HTTP round-trip per call.
  brightDataApiKey: process.env.BRIGHT_DATA_API_KEY,
  // Apify Instagram scraper — the first-choice post fetcher (free plan is
  // enough for personal use). Bright Data and yt-dlp are fallbacks.
  apifyToken: process.env.APIFY_TOKEN,
  googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY,
  aviationstackApiKey: process.env.AVIATIONSTACK_API_KEY?.trim(),
  googleVisionApiKey: process.env.GOOGLE_VISION_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY,
  kakaoRestApiKey: process.env.KAKAO_REST_API_KEY,

  clerkSecretKey: clerkSecretFor(),
  clerkPreviewJwksUrl: previewClerkJwksUrl(),
  clerkProxyUrl: process.env.CLERK_PROXY_URL ?? "https://anthonyl.im/__clerk",
  // Clerk Agent Tasks (PR-preview screenshots / agent login). Unset →
  // POST /api/agent/session returns 404. Never bake a frontend bypass.
  agentLoginSecret: process.env.AGENT_LOGIN_SECRET,
  agentGithubRepo: process.env.AGENT_GITHUB_REPO ?? "anthonylim24/anthonyl.im",
  agentRedirectHosts: process.env.AGENT_REDIRECT_HOSTS,
  // Bearer for GET /health/metrics from outside the container. Unset → local requests only.
  metricsToken: process.env.METRICS_TOKEN?.trim() || undefined,

  igWorkerEnabled: !preview && isTruthy(process.env.IG_WORKER_ENABLED ?? 'true'),
  igWorkerConcurrency: positiveNumber('IG_WORKER_CONCURRENCY', process.env.IG_WORKER_CONCURRENCY, 3),
  igWorkerPollMs: positiveNumber('IG_WORKER_POLL_MS', process.env.IG_WORKER_POLL_MS, 60_000),
  igWorkerStaleSec: positiveNumber('IG_WORKER_STALE_SEC', process.env.IG_WORKER_STALE_SEC, 600),
  igDevBearer: resolveDevBearers(),
  igDevUserId: process.env.IG_DEV_USER_ID ?? 'dev-user',

  // The AI review queue's sweep (server/src/trips/reviewWorker.ts): retries,
  // runs whose worker died, runs stranded by a restart. On by default only in
  // production, so a dev server holding real keys never claims production
  // reviews and `bun test` (NODE_ENV=test) starts no timers. Off, a review
  // still starts the moment it is asked for, in this process.
  tripsReviewWorkerEnabled: !preview && isTruthy(
    process.env.TRIPS_REVIEW_WORKER ?? (process.env.NODE_ENV === 'production' ? 'true' : 'false'),
  ),
} as const;

if (preview && process.env.CLERK_SECRET_KEY && !config.clerkSecretKey) {
  console.warn('[config] !!! production CLERK_SECRET_KEY in a preview environment: IGNORED. Sign-in is off until this environment has the development instance\'s key.');
}

if (process.env.NODE_ENV === 'production' && process.env.RATE_LIMITS === 'off') {
  console.warn('[config] !!! RATE_LIMITS=off set with NODE_ENV=production — IGNORED. Rate limits stay on in production.');
}

// Warn about keys for features that are enabled. Nothing is required at boot:
// a missing key degrades that feature, it does not take the site down.
if (config.igWorkerEnabled) {
  const required = ['GOOGLE_MAPS_API_KEY', 'GROQ_API_KEY', 'CLERK_SECRET_KEY',
                    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  if (!process.env.APIFY_TOKEN && !process.env.BRIGHT_DATA_API_KEY) {
    console.warn('[ig-worker] env missing: APIFY_TOKEN (or BRIGHT_DATA_API_KEY) — posts can only be fetched with yt-dlp');
  }
  for (const v of required) {
    if (!process.env[v] && !(v === 'SUPABASE_URL' && process.env.VITE_SUPABASE_URL)) {
      console.warn(`[ig-worker] env missing: ${v} — worker will fail on first job`);
    }
  }
}
