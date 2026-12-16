import { Hono } from "hono";
import { cors } from "hono/cors";
import { prettyJSON } from "hono/pretty-json";
import { config } from "./src/config";
import { REVIEW_SWEEP_MS } from "./src/trips/reviewWorker";
import { onShutdown } from "./src/shutdown";
import { clientKey, createRateLimit } from "./src/middleware/rateLimit";
import { gzipCompress } from "./src/middleware/compress";
import { checkPreviewClerkKeys } from "./src/middleware/clerkAuth";
import { bootIgWorker } from "./src/igPlaces/wire";
import { createAgentSessionRouter } from "./src/routes/agentSession";
import { parseAgentOnBehalfOf, parseAllowedRedirectHosts } from "./src/agentTasks";
import { CLERK_FRONTEND_API, CLERK_PROXY_PATH, clerkProxyHeaders, createClerkProxy } from "./src/clerkProxy";
import { createPosthogProxy, POSTHOG_PROXY_PATH } from "./src/posthogProxy";
import {
  canReadMetrics,
  createReadiness,
  httpCheck,
  metricsSnapshot,
  onError,
  requestLog,
  type HealthCheck,
} from "./src/observability";
import { join, resolve } from "path";
import { BUN_IDLE_TIMEOUT_SEC } from "./src/httpIdleTimeout";
import { securityHeaders } from "./src/securityHeaders";
import { clerkInstanceKind, isPreviewEnvironment, railwayPublicHost } from "./src/railwayEnv";
import { mountApi } from "./src/mountApi";
import { mountSite } from "./src/distFiles";
import { traceRequests } from "./src/tracing";
import { reportServerErrors } from "./src/sentry";

const app = new Hono();
// A Railway PR environment (docs/pr-previews.md) answers on its own
// `*.up.railway.app` host. Its pages name that host, not anthonyl.im.
const preview = isPreviewEnvironment();
const publicHost = railwayPublicHost();
const siteUrl = (
  process.env.SITE_URL || (preview && publicHost ? `https://${publicHost}` : "https://anthonyl.im")
).replace(/\/+$/, "");

// Group middleware by functionality
const commonMiddleware = [
  traceRequests(),
  requestLog(),
  ...securityHeaders,
  gzipCompress(),
  prettyJSON(),
  cors({
    origin: config.corsOrigin,
    credentials: true,
    exposeHeaders: ["Content-Type"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  }),
];

// Apply common middleware
app.use("*", ...commonMiddleware);
// A preview is a copy of the site on another host: keep it out of search.
if (preview) {
  app.use("*", async (c, next) => {
    await next();
    c.res.headers.set("X-Robots-Tag", "noindex, nofollow");
  });
}
app.onError(reportServerErrors(onError));

// Clerk Agent Tasks — mint a one-time sign-in URL for AI agents / Playwright
// against production or a PR preview. 404 until CLERK_SECRET_KEY and
// CLERK_AGENT_USER_ID (or _EMAIL) are set. Never a public bypass. Production
// only, so it goes ahead of the shared API and its JSON 404.
const agentSessionRateLimit = createRateLimit({
  windowMs: 60_000,
  max: 10,
  keyPrefix: "agent-session",
  key: clientKey,
});
app.use("/api/agent/*", agentSessionRateLimit);
app.route(
  "/api/agent",
  createAgentSessionRouter({
    clerkSecretKey: config.clerkSecretKey,
    loginSecret: config.agentLoginSecret,
    onBehalfOf: parseAgentOnBehalfOf(process.env),
    // A preview may also send the screenshot user back to its own host.
    allowedHosts: [
      ...parseAllowedRedirectHosts(config.agentRedirectHosts),
      ...(preview && publicHost ? [publicHost] : []),
    ],
    githubRepo: config.agentGithubRepo,
  }),
);

const { reviewWorker } = mountApi(app);

// The sweep picks up retries, runs whose worker died, and (with its first
// pass, now) the runs this process's restart left behind. On shutdown the
// runs in progress are handed back so the next process takes them at once
// without spending an attempt; Railway kills the process 15 s after SIGTERM.
// The hand-back runs with the sweep off too: `/enhance` still starts reviews
// in this process.
if (reviewWorker) {
  onShutdown("trips-review", async () => {
    reviewWorker.stop();
    await reviewWorker.drain(1_000);
  });
}
if (reviewWorker && config.tripsReviewWorkerEnabled) {
  reviewWorker.start(REVIEW_SWEEP_MS);
  console.log(`[trips/review] worker sweeping every ${REVIEW_SWEEP_MS / 1000}s`);
} else if (reviewWorker) {
  console.log("[trips/review] TRIPS_REVIEW_WORKER is off: reviews start when asked for, nothing sweeps");
}

bootIgWorker();

if (config.clerkSecretKey) {
  app.all(`${CLERK_PROXY_PATH}/*`, createClerkProxy({
    secretKey: config.clerkSecretKey,
    proxyUrl: config.clerkProxyUrl,
  }));
}

// PostHog from our own origin (docs/observability.md#posthog). A tab sends a
// batch every few seconds while replay records; the cap is for a runaway loop.
app.use(`${POSTHOG_PROXY_PATH}/*`, createRateLimit({ windowMs: 60_000, max: 600, keyPrefix: "posthog", key: clientKey }));
app.all(`${POSTHOG_PROXY_PATH}/*`, createPosthogProxy());

const distPath = resolve(import.meta.dir, "../frontend/dist");

// Health. `/health` answers from memory (deploys and the watchdog poll
// it); `/health/ready` also asks the services sign-in and trips depend on, and
// `/health/metrics` reports request counts, latencies and memory.
// `commit` is the commit this deployment was built from: the image carries
// it as APP_COMMIT (Dockerfile), because Railway sets its own variable on a
// build's deployment but not on a rollback to it. Null on a host that is not
// an image. The deploy check waits for it to read the commit it is checking
// (deploy/smoke.sh). `backgroundJobs` says whether this process runs the
// Instagram worker or the review sweep, so a check after a rollback can tell
// that the restored variables switched them off (docs/railway.md).
const DEPLOYED_COMMIT = process.env.APP_COMMIT || process.env.RAILWAY_GIT_COMMIT_SHA || null;
const previewClerk = config.clerkPreviewJwksUrl ? "development" : clerkInstanceKind(config.clerkSecretKey) ?? "off";
app.get("/health", (c) =>
  c.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || "1.0.0",
    environment: process.env.NODE_ENV || "development",
    commit: DEPLOYED_COMMIT,
    backgroundJobs: config.igWorkerEnabled || config.tripsReviewWorkerEnabled,
    // In a preview (docs/pr-previews.md): that it is one, and which kind of
    // Clerk instance it signs in with. scripts/wait-for-preview.ts reads both.
    ...(preview ? { preview: true, clerk: publicHost ? previewClerk : "off" } : {}),
  })
);

const readinessChecks: HealthCheck[] = [
  {
    name: "frontend",
    run: async () => {
      if (!(await Bun.file(join(distPath, "index.html")).exists())) throw new Error("index.html missing");
    },
  },
];
if (preview && previewClerk === "development") {
  readinessChecks.push({ name: "clerk", run: (signal) => checkPreviewClerkKeys(signal, config) });
} else if (config.clerkSecretKey) {
  readinessChecks.push(
    httpCheck("clerk", `${CLERK_FRONTEND_API}/v1/environment`, {
      headers: clerkProxyHeaders(new Headers(), { secretKey: config.clerkSecretKey, proxyUrl: config.clerkProxyUrl }),
    }),
  );
}
if (config.supabaseUrl && config.supabaseServiceKey) {
  readinessChecks.push(
    httpCheck("supabase", `${config.supabaseUrl}/auth/v1/health`, { headers: { apikey: config.supabaseServiceKey } }),
  );
}
const readiness = createReadiness(readinessChecks);

app.get("/health/ready", async (c) => {
  const report = await readiness();
  c.header("Cache-Control", "no-store");
  return c.json(report, report.status === "ok" ? 200 : 503);
});
// Request counts and memory are not for the public: a shell in the container,
// or a bearer matching METRICS_TOKEN.
app.get("/health/metrics", (c) => {
  c.header("Cache-Control", "no-store");
  if (!canReadMetrics(c, config.metricsToken)) return c.json({ error: "forbidden" }, 403);
  return c.json(metricsSnapshot());
});

mountSite(app, { dist: distPath, siteUrl, memoise: process.env.NODE_ENV === "production" });

// Bun auto-serves this default export when the entry is `server/app.ts`.
// Attach idleTimeout so that path keeps SSE alive the same way `index.ts` does.
Object.assign(app, { idleTimeout: BUN_IDLE_TIMEOUT_SEC });

export default app;
