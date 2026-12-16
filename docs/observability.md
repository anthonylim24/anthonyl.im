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

Two Sentry projects of the `anthonylim` organization: `anthonyl-im-api` (the server, errors only) and `anthonyl-im-web` (the browser: errors, traced page loads with Web Vitals, sessions, and a replay of a session that had an error). Each half is off until its DSN is set (`SENTRY_DSN`, `VITE_SENTRY_DSN`: [`railway.md`](railway.md#variables)), and off in tests whatever is set. The error beacon above stays: it reaches our own origin on networks that block third parties, and Sentry does not.

| Half | Where | Reports |
|------|-------|---------|
| Server | `server/src/sentry.ts`, started by the same preload as tracing | What `onError` answered with a 500 (tagged with method, path and request id), unhandled rejections, an uncaught exception before the process exits |
| Browser | `frontend/src/lib/sentry.ts` (entry), `sentryClient.ts` (the lazy `sentry` chunk, fetched after `load`, also when a boundary catches an error before it), `sentryReplay.ts` (the `sentry-replay` chunk, fetched when the browser is idle) | Uncaught errors and rejections from our own origin, and a route crash caught by `RouteErrorBoundary`. Not chunk-load failures. Also what the table below lists |

What the browser sends besides errors (`sentryClient.ts` holds each rate):

| What | How much | Notes |
|------|----------|-------|
| Traces | Half of page loads and navigations, about 50 spans each | Web Vitals (LCP, CLS, INP, TTFB) and the browser's own resource timings. `fetch` and XHR are not wrapped (Lim streams over `fetch`), and no request gets a `sentry-trace` or `baggage` header (`tracePropagationTargets: []`), so the server's traces never meet Sentry's |
| Sessions | One a page load | The crash-free rate of a release. Not billed |
| Replay | Only a session in which an error was reported; none for its own sake (`replaysSessionSampleRate: 0`). The plan holds 50 a month | Every text, input and picture is masked, and so are `title`, `placeholder` and `aria-label`. A link's `href` is masked too, by the transport (`sentryReplayLinks.ts`): the SDK's `maskAttributes` cannot reach it, so the recording is sent uncompressed (`useCompression: false`) to stay readable there, and one that cannot be read is not sent. No request or response body or header is kept. Never on an invite page (`/trips/join/…`, `/trips/:id/invites/…`) or a sign-in or sign-up step: `sentryReplayGate.ts` does not start there, stops before a navigation reaches one (which drops what was in memory) and starts again only when the router has committed the next route (`routeCommit.ts`), not when the address bar moves. Paths are read as the router reads them: percent-decoded and without regard to case. Not fetched for a visitor whose browser asks to save data. `REPLAY_ON_ERROR_SAMPLE_RATE` 0 turns it off |

A span and an error are filed under the route's pattern, never the address (`sentryRoutes.ts`: `/trips/:tripId`, `/trips/join/[token]`; a path it does not know is `/*`), and tagged `app` with the name `RouteErrorBoundary` uses. A new route needs a line there or its pages are counted under `/*`.

The server does no tracing with Sentry and registers no OpenTelemetry provider; the traces above are untouched. Sentry's tracing for Bun wraps `Bun.serve` and `fetch` and registers a tracer provider of its own, which is what `tracing.ts` already is. It wraps neither, so `/health` and every request run as before. `bun --watch server/app.ts` has no preload, so a laptop reports nothing even with a DSN.

Privacy: every `dataCollection` category is off (no user, cookies, headers, bodies, query strings or local variables), no breadcrumbs are recorded, the User-Agent is not sent (an event carries the browser's family, its major version and the system's name instead: `sentryBrowser.ts`), and both projects have "Prevent Storing of IP Addresses" on. `beforeSend` and `beforeSendSpan` go through every string of an event or a span outside its stack frames, cut the query string off each URL and path (an upstream error can quote a URL with an API key or a user id in it) and redact invite tokens; that covers what the SDK copies from a rejected value that is not an Error. A new integration that reads requests needs the same care.

What a replay sends that nothing scrubs, because the SDK hands `beforeAddRecordingEvent` only its own events (requests and navigations, which are scrubbed) and offers no hook over the rest, measured on real recordings: the address of each recorded page as it is, with its query string and a trip's id; any attribute of an element other than the four masked ones (`data-*`, `class`, `id`, an image's `src` is blocked with the image); and the page's own styles. That is why the pages whose address is a key are never recorded. A new page with a secret in its path or query needs a line in `isPrivatePath` (`sentryRoutes.ts`), and a secret must not be put in an element's attribute. PostHog records sessions too, under its own rules ([below](#posthog)).

The browser's environment is `production` on `anthonyl.im` and `preview` on any other host; the server's is Railway's environment name. The release of both halves is the commit: the server reads `APP_COMMIT`, and the frontend build writes `RAILWAY_GIT_COMMIT_SHA` (Railway's image build) or `GITHUB_SHA` (a PR preview) into `index.html` as `<meta name="app-commit">`, where `sentryClient.ts` reads it, so a deploy changes no hashed file's name. A frontend build given `SENTRY_AUTH_TOKEN` uploads its source maps to Sentry under that release and leaves none in `dist` (`frontend/vite.config.ts`), so the browser's stack traces read as source; without the token they are minified. The same build attaches the release's commits through Sentry's GitHub integration (`release.setCommits`), which is what lets an issue name its suspect commits. A failure of either step is a `[sentry] release step skipped` warning in the build log, never a failed build. The server runs its TypeScript as written and needs none.

In Sentry itself, not in this repository: per project, an email on a new or regressed issue and on an issue with 20 or more events in an hour; an uptime monitor on `https://anthonyl.im/health` every five minutes, with an email when it fails; the "anthonyl.im overview" dashboard. The plan is the free Developer plan (a month: 5,000 errors, 5 million spans, 50 replays, one uptime monitor) with no pay-as-you-go budget, so past a limit Sentry drops that kind of event and bills nothing.

## PostHog

Product analytics in the PostHog project on the US cloud. The browser half is off without `VITE_POSTHOG_KEY`, in a dev server, under tests, and for a browser that sends Do Not Track or Global Privacy Control. The project's own settings turn on session replay, heatmaps and web vitals; what may leave the browser is decided in code.

| Piece | Where | Does |
|-------|-------|------|
| Starter | `frontend/src/lib/analytics.ts` | `installAnalytics` (main.tsx) fetches the lazy `posthog` chunk after `load`. `track` and `identify` hold up to 20 calls until it is in. The typed event list (`AnalyticsEvents`) lives here |
| Client | `frontend/src/lib/posthogClient.ts` | `posthog.init` with pinned `defaults`, `before_send` (`prepareEvent`), replay masking (passwords starred, other inputs scrubbed), the replay pause on invite and sign-in pages (`syncRecording`), `tracing_headers` for same-origin requests |
| Identity | `AnalyticsIdentity` in `frontend/src/lib/clerkProvider.tsx` | Identifies a signed-in visitor by Clerk user id; resets after sign-out |
| Proxy | `server/src/posthogProxy.ts`, at `/_lens/*` | Forwards to `us.i.posthog.com` (scripts and config to `us-assets`), with the visitor's address and no cookies. Rate limited to 600 a minute per client, kept out of the access log and the service worker |
| LLM analytics | `server/src/posthogCapture.ts`, called by `POST /api/invoke` | One `$ai_generation` per Lim reply: provider, model, latency, time to first text, length, Gemini Decision 2's route, errors. Never the prompt or the answer. Linked to the visitor's replay through posthog-js's `X-POSTHOG-*` headers. Reads the same public key at runtime |

What is recorded (the site's owner chose full capture, Dec 2026; `frontend/public/privacy.html` says so):

- Every app, Trips included, gets replay, clicks with their text, rage and copy events, and the tab title. Replay records typed and shown text (`maskAllInputs: false`); only password fields are starred. Saved booking links are excluded with `ph-no-capture` so their destinations never enter the recorded DOM.
- Replay pauses on a page whose address is a key (`isPrivatePath`: an invite link, a sign-in step): it stops as the address bar moves there, before the page is on screen, and resumes once an ordinary route has replaced it. Events and clicks on those pages are still captured, scrubbed.
- Replay excludes the Orbit inbox, booking import, private journal and film images, Discover photos and camera coordinates, and GPS trace. The replay network filter drops Google identity, Gmail, booking extraction, journal and photo identification requests. The shared scrubber removes Gmail message paths.
- Every string in every event still goes through `scrubText` (`frontend/src/lib/privacyScrub.ts`, shared with Sentry): invite tokens and query strings are cut, because they are keys to a trip or an account. In replay, every text input's value goes through it (`maskInputFn`; the Share dialog shows the whole invite link), and so do page addresses (`maskCapturedNetworkRequestFn`, and `prepareEvent` again on page-load, input and custom records), and the network tab's request addresses.
- Exception autocapture is off in code: Sentry owns errors.

Each event carries `app` (from the path: `lim`, `lab`, `breathwork`, ...) and `environment` (`production` on anthonyl.im, else `preview`). Hand-written events are the `AnalyticsEvents` list; add one there and the compiler checks every call. To see what the project has switched on without signing in, POST `{"api_key": "<key>", "distinct_id": "x"}` to `https://us.i.posthog.com/flags/?v=2&config=true`.
