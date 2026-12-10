# Observability and self-healing

Request ids, the access log, `/health`, `/health/ready`, `/health/metrics` and the error beacon: `server/src/observability.ts` (routes in `server/app.ts`, browser side in `frontend/src/lib/telemetry.ts`). Security headers: `server/src/securityHeaders.ts`. Rate limits: `server/src/middleware/rateLimit.ts`. Clerk proxy: `server/src/clerkProxy.ts`. Stalled sign-in: `frontend/src/lib/authStall.ts`.

Keep `/health` dependency-free: deploys, the uptime workflow and the in-process watchdog (`server/src/watchdog.ts`) poll it. Nothing automated reads `/health/metrics`.

Cloudflare emails the account when its edge cannot reach the origin (notification policy "anthonyl.im origin unreachable", type Passive Origin Monitoring, account-wide because that type takes no zone filter). Cloudflare Health Checks would probe `/health` but are not on the Free plan. Smart Tiered Cache is on for the zone. Both are dashboard settings, not in this repo. Railway restarts a server that exits; deploy checks and rollback: [`railway.md`](railway.md#deploys).

Some home networks (Xfinity Advanced Security) block `anthonyl.im` hostnames over TCP while HTTP/3 still gets through, so a visitor sees the shell load and sign-in fail. The stalled sign-in screen exists for that case, and blames a request with no answer on the network rather than the site because Cloudflare answers for this site even when the origin is down. It cannot be fixed from the server.

## Traces

The server exports OpenTelemetry traces to Railway (the project's Traces page) when the service has tracing on. Railway then sets `OTEL_EXPORTER_OTLP_ENDPOINT`, `_PROTOCOL`, `_HEADERS`, `OTEL_SERVICE_NAME` and `OTEL_SERVICE_VERSION` on the next deploy; never set or hardcode any of them, and without an endpoint (a laptop, CI) nothing starts. It is on in production; a PR environment copies the setting.

All of it is `server/src/tracing.ts`, loaded ahead of the app by `bun --preload` (`server/src/tracingPreload.ts`, the Dockerfile's `CMD`). OpenTelemetry's Node.js auto-instrumentation patches `node:http`, which neither `Bun.serve` nor Bun's `fetch` uses, so the spans are made by hand:

| Span | Made by | Notes |
|------|---------|-------|
| SERVER, one per request | `traceRequests()` middleware | Continues the edge's trace (`traceparent`). Named by route pattern; invite tokens redacted. `/health` with no trace to continue (watchdog, deploy check) is skipped |
| CLIENT, one per outgoing `fetch` | the global `fetch`, wrapped | Every HTTP client here is `fetch` (Gemini, Groq, Clerk, Google, Kakao, Apify). The query string is dropped: it holds API keys |
| CLIENT with `db.*`, per Supabase REST call | the same wrapper | The database is reached through PostgREST, not a driver: `SELECT trips`, `CALL ig_claim_job` |
| `exec <tool>` | `Bun.spawn`, wrapped | yt-dlp, ffmpeg, dev-browser |
| `instagram import`, `trip review` | `inSpan()` | Groups a background job's calls into one trace |

A new way out of the process that is not `fetch` or `Bun.spawn` (a Postgres driver, a queue client) produces no span until it is wrapped there. Only a `*.railway.internal` host is sent `traceparent`. Spans are flushed on SIGTERM after the HTTP drain (`index.ts`). A worker thread has its own globals and is not traced.

## Sentry

Errors only, in two Sentry projects of the `anthonylim` organization: `anthonyl-im-api` (the server) and `anthonyl-im-web` (the browser). Each half is off until its DSN is set (`SENTRY_DSN`, `VITE_SENTRY_DSN`: [`railway.md`](railway.md#variables)), and off in tests whatever is set. The error beacon above stays: it reaches our own origin on networks that block third parties, and Sentry does not.

| Half | Where | Reports |
|------|-------|---------|
| Server | `server/src/sentry.ts`, started by the same preload as tracing | What `onError` answered with a 500 (tagged with method, path and request id), unhandled rejections, an uncaught exception before the process exits |
| Browser | `frontend/src/lib/sentry.ts` (entry), `sentryClient.ts` (the lazy `sentry` chunk, fetched after `load`, also when a boundary catches an error before it) | Uncaught errors and rejections from our own origin, and a route crash caught by `RouteErrorBoundary`. Not chunk-load failures |

Sentry does no tracing here and registers no OpenTelemetry provider; the traces above are untouched. It wraps neither `Bun.serve` nor `fetch`, so `/health` and every request run as before. `bun --watch server/app.ts` has no preload, so a laptop reports nothing even with a DSN.

Privacy: every `dataCollection` category is off (no user, cookies, headers, bodies, query strings or local variables), and no breadcrumbs or sessions are recorded. `beforeSend` goes through every string of an event outside its stack frames, cuts the query string off each URL and path (an upstream error can quote a URL with an API key or a user id in it) and redacts invite tokens; that covers what the SDK copies from a rejected value that is not an Error. A new integration that reads requests needs the same care.

The browser's environment is `production` on `anthonyl.im` and `preview` on any other host; the server's is Railway's environment name. The server's release is the deployed commit. A frontend build given `SENTRY_AUTH_TOKEN` uploads its source maps to Sentry and leaves none in `dist` (`frontend/vite.config.ts`), so the browser's stack traces read as source; without the token they are minified. The server runs its TypeScript as written and needs none.

## PostHog

Product analytics in the PostHog project on the US cloud. The browser half is off without `VITE_POSTHOG_KEY`, in a dev server, under tests, and for a browser that sends Do Not Track or Global Privacy Control. The project's own settings turn on session replay, heatmaps and web vitals; what may leave the browser is decided in code.

| Piece | Where | Does |
|-------|-------|------|
| Starter | `frontend/src/lib/analytics.ts` | `installAnalytics` (main.tsx) fetches the lazy `posthog` chunk after `load`. `track` and `identify` hold up to 20 calls until it is in. The typed event list (`AnalyticsEvents`) and `NO_CAPTURE` live here |
| Client | `frontend/src/lib/posthogClient.ts` | `posthog.init` with pinned `defaults`, `before_send` (`prepareEvent`), replay pausing on private pages, `tracing_headers` for same-origin requests |
| Identity | `AnalyticsIdentity` in `frontend/src/lib/clerkProvider.tsx` | Identifies a signed-in visitor by Clerk user id; resets after sign-out |
| Proxy | `server/src/posthogProxy.ts`, at `/_lens/*` | Forwards to `us.i.posthog.com` (scripts and config to `us-assets`), with the visitor's address and no cookies. Rate limited to 600 a minute per client, kept out of the access log and the service worker |
| LLM analytics | `server/src/posthogCapture.ts`, called by `POST /api/invoke` | One `$ai_generation` per Lim reply: provider, model, latency, time to first text, length, Jev's route, errors. Never the prompt or the answer. Linked to the visitor's replay through posthog-js's `X-POSTHOG-*` headers. Reads the same public key at runtime |

Privacy rules, all in `prepareEvent` unless noted:

- Trips and sign-in are private apps (`PRIVATE_APPS`): no replay there (paused on entry, resumed on leaving), no click, rage-click, dead-click or copy events. No event carries the tab title: it still names the page being left when a page view is sent, and a trip's title is its name.
- Every string in every event goes through `scrubText` (`frontend/src/lib/privacyScrub.ts`, shared with Sentry): invite tokens and query strings are cut. Replay's network tab gets the same through `maskCapturedNetworkRequestFn`.
- Elements with `NO_CAPTURE` (`ph-no-capture`) show as blank boxes in replay and are not autocaptured: Lim's transcript bubbles and BreathFlow's account row (name, email, photo). Put it on anything new that shows what someone wrote or who they are. Inputs are masked by replay's default.
- Exception autocapture is off in code: Sentry owns errors.

Each event carries `app` (from the path: `lim`, `lab`, `breathwork`, ...) and `environment` (`production` on anthonyl.im, else `preview`). Hand-written events are the `AnalyticsEvents` list; add one there and the compiler checks every call. To see what the project has switched on without signing in, POST `{"api_key": "<key>", "distinct_id": "x"}` to `https://us.i.posthog.com/flags/?v=2&config=true`.
