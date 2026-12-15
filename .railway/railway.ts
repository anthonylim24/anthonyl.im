// The anthonyl.im service on Railway, as code (Railway Infrastructure as
// Code; railway.json is deprecated and new services cannot use it).
//
// Railway does not read this file on a deploy. It changes the service only
// when someone runs, from a checkout linked to the project (`railway link`):
//
//   railway config plan     # read-only: what would change
//   railway config apply    # the same plan, then asks before changing anything
//
// How the pieces fit and the variables to set by hand:
// docs/railway.md.
import { defineRailway, github, preserve, project, service } from "railway/iac";

// This file owns only what it declares. Without a partial name, a resource in
// the Railway project that is missing here would be planned for deletion.
export const partial = "site";

// Whether this service runs the background jobs: the Instagram import worker
// and the sweep of the AI review queue. Off, it still serves the site and the
// whole API, and a review still starts when a request asks for one.
const BACKGROUND_JOBS = true;

// Variables whose values live only in Railway. `preserve()` keeps whatever is
// set there, so applying this file never writes or clears a secret; set them
// in the dashboard first (docs/railway.md has what each one is for).
const SET_IN_RAILWAY = [
  // Server runtime. No SUPABASE_URL: the server falls back to
  // VITE_SUPABASE_URL (server/src/config.ts), which is set for the build.
  "CLERK_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "JEV_API_KEY",
  "GROQ_API_KEY",
  "CEREBRAS_API_KEY",
  "GOOGLE_MAPS_API_KEY",
  "AVIATIONSTACK_API_KEY",
  "KAKAO_REST_API_KEY",
  "APIFY_TOKEN",
  "BRIGHT_DATA_API_KEY",
  "YT_DLP_COOKIES_B64",
  // The anthonyl.im zone's X-Origin-Auth value (server/src/clientAddress.ts).
  "CLOUDFLARE_ORIGIN_SECRET",
  // Sentry (docs/observability.md#sentry). Unset, nothing is reported.
  "SENTRY_DSN",
  // Frontend build (the Dockerfile declares each as a build ARG).
  "VITE_CLERK_PUBLISHABLE_KEY",
  "VITE_CLERK_PROXY_URL",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  "VITE_POSTHOG_KEY",
  "VITE_GOOGLE_INBOX_CLIENT_ID",
  "VITE_GOOGLE_PLACES_API_KEY",
  "VITE_GOOGLE_MAP_TILES_API_KEY",
  "VITE_ENABLE_SERVICE_WORKER",
  "VITE_SENTRY_DSN",
  // A secret, read by the build only: uploads source maps to Sentry.
  "SENTRY_AUTH_TOKEN",
] as const;

// What the Dockerfile reads (gitignore-style, from the repository root).
const IMAGE_SOURCES = [
  "/frontend/**",
  "/server/**",
  "/index.ts",
  "/package.json",
  "/bun.lock",
  "/bunfig.toml",
  "/.bun-version",
  "/Dockerfile",
  "/.dockerignore",
  "/deploy/docker-entrypoint.sh",
];

export default defineRailway(() => {
  const jobs = BACKGROUND_JOBS ? "true" : "false";

  // The name is how Railway matches this to the live service: a different
  // name plans a second service instead of an update.
  const site = service("anthonyl.im", {
    // Every push to main deploys. `checkSuites` is the dashboard's "Wait for
    // CI": the deployment waits until every GitHub Actions run on the commit
    // has finished and is skipped when one failed, so main's own test run
    // gates the deploy.
    source: github("anthonylim24/anthonyl.im", { branch: "main", checkSuites: true }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      // A push that changes none of these builds nothing: a docs-only merge
      // does not restart production. This is the list of what the image is
      // made from, so a new COPY in the Dockerfile needs a line here.
      watchPatterns: IMAGE_SOURCES,
    },

    // A deploy goes live only once /health answers 2xx; until then the
    // previous deployment keeps serving. /health answers from memory, so two
    // minutes is generous: a deploy that needs longer is broken.
    healthcheck: "/health",
    healthcheckTimeout: 120,

    // US West (California): the Supabase project is in us-west-2 (Oregon),
    // and through Cloudflare a West Coast visitor's request reached the
    // server in 30 to 45 ms here against 115 to 135 ms from US East
    // (measured 2026-12-08). One replica: the rate limiter, the caches and
    // the trips lock live in the process.
    regions: { "us-west2": 1 },

    deploy: {
      restartPolicyType: "ALWAYS",
      // On SIGTERM the server stops listening, finishes its requests (8 s at
      // most) and drains the workers (server/src/shutdown.ts). 15 s lets that
      // finish before SIGKILL.
      drainingSeconds: 15,
      // A ceiling for the server and everything it starts (Chromium, ffmpeg,
      // yt-dlp), so a runaway process is killed and restarted instead of
      // billed: the plan allows 8 GB. The server idles near 50 MB.
      limitOverride: { containers: { memoryBytes: 2_000_000_000 } },
    },

    // Railway's edge records a span per request and gives the next deploy the
    // OTEL_EXPORTER_OTLP_* variables the server exports its own spans with
    // (server/src/tracing.ts). Those variables are Railway's: never set an
    // OTLP endpoint by hand, or the spans go elsewhere.
    tracing: { enabled: true },

    env: {
      IG_WORKER_ENABLED: jobs,
      TRIPS_REVIEW_WORKER: jobs,
      // Railway's receiver takes traces only.
      OTEL_METRICS_EXPORTER: "none",
      OTEL_LOGS_EXPORTER: "none",
      ...Object.fromEntries(SET_IN_RAILWAY.map((name) => [name, preserve()])),
    },
  });

  return project("anthonyl.im", { resources: [site] });
});
