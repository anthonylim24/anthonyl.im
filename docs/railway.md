# Railway

The server packaged to run on [Railway](https://railway.com): one container holding the Bun server (site and API), the built frontend and the tools the Instagram import shells out to.

| Piece | File |
|-------|------|
| Image | [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore) |
| Entrypoint (yt-dlp cookies from a variable) | [`deploy/docker-entrypoint.sh`](../deploy/docker-entrypoint.sh) |
| Service settings as code | [`.railway/railway.ts`](../.railway/railway.ts) |
| Image build and smoke test on PRs | [`.github/workflows/image.yml`](../.github/workflows/image.yml) |
| Check after each deployment, rollback, alert | [`.github/workflows/railway-verify.yml`](../.github/workflows/railway-verify.yml), [`deploy/smoke.sh`](../deploy/smoke.sh), [`deploy/railway-rollback.sh`](../deploy/railway-rollback.sh) |

## The image

Four build stages, one runtime:

- **Frontend.** `bun run build` in `frontend/`, with the `VITE_*` values Railway passes as build arguments. Railway hands a service variable to the build only when the Dockerfile declares it as an `ARG`, so a new `VITE_*` variable needs a line there. `VITE_DEV_BEARER`, `VITE_API_BASE` and `VITE_BASE` are deliberately not declared.
- **Server dependencies.** `bun install --frozen-lockfile --production` at the root.
- **Tools.** `ffmpeg`, `chromium` and `tini` from Debian; `yt-dlp` (standalone build, no Python) and `dev-browser` at the versions pinned at the top of the Dockerfile. A tool that fails to download fails the build, and Railway keeps the previous deployment.
- **Runtime.** Runs as the `bun` user, not root, with `NODE_ENV=production`. `tini` is PID 1. dev-browser is configured headless and pointed at the apt Chromium (`~/.dev-browser/v1/config.json`).

Versions: `BUN_VERSION` in the Dockerfile must equal `.bun-version`; the build fails when they differ, so bump both. Bump `YT_DLP_VERSION` when Instagram downloads start failing. Its standalone install is a separate layer, so a version bump can reuse the Debian packages layer.

Run it locally:

```bash
docker build -t anthonyl.im .
docker run --rm -p 3000:3000 -e IG_WORKER_ENABLED=false -e TRIPS_REVIEW_WORKER=false anthonyl.im
curl -s http://localhost:3000/health
```

No `.env` is ever in the image (`.dockerignore`), so every key comes from the platform.

## Deploys

A merge to `main` deploys by itself. Railway is connected to the repository and no workflow pushes to it.

| Step | Who | What stops a bad build |
|------|-----|------------------------|
| 1. Gate | Railway's "Wait for CI" (`checkSuites` in `.railway/railway.ts`) | The deployment waits until every GitHub Actions run on the commit has finished. One failed run and the deployment is skipped. A run still going after two hours skips it too |
| 2. Build | Railway, from the `Dockerfile` | A failed build (a tool that will not download, a type error in `bun run build`) deploys nothing |
| 3. Go live | Railway's healthcheck on `/health` | The new deployment takes requests only once it answers. Until then, and if it never does, the previous deployment keeps serving |
| 4. Check | `railway-verify.yml`, started by the deployment status Railway reports to GitHub | `deploy/smoke.sh` waits for `/health` to report the deployed commit, then checks the pages, the caching headers, a bundle, the API's 401 and the sign-in API on `https://anthonyl.im` |
| 5. Roll back | `deploy/railway-rollback.sh`, when step 4 fails on the commit just deployed | Asks Railway to put back the newest earlier deployment it can roll back to (image and variables), then runs the check again |
| 6. Alert | The same workflow | An issue labeled `deploy`, opened when step 4 fails or when Railway reports a deployment as failed. It closes by itself when a later check passes on `main`'s newest commit |

Things to know:

- **Which pushes deploy.** Only a push that changes something the image is made from (`IMAGE_SOURCES` in `.railway/railway.ts`, Railway's watch patterns). A docs-only or workflow-only merge deploys nothing. To deploy the current commit anyway: the Railway command palette, Deploy Latest Commit.
- **Step 1 needs a workflow that runs on a push to `main`.** That is `main.yml` (server typecheck and tests). Its length is added to every deploy.
- **`/health` reports `commit`**, which the image carries as `APP_COMMIT` (the Dockerfile takes it from Railway's `RAILWAY_GIT_COMMIT_SHA` at build, and gives the same value to the frontend build as its Sentry release, so the frontend is built again on every deploy; Railway does not set that variable on a rollback's deployment, measured in the 2026-12-08 drill). It is `null` on any other host. On a mismatch, the smoke check still probes the live site but fails verification without rolling it back. The workflow accepts a healthy replacement only if GitHub confirms it is a newer commit on `main` and Railway reports a successful production deployment for that exact SHA.
- **Rollback needs the `RAILWAY_TOKEN` repository secret**: a project token for the production environment (the Railway project's Settings, Tokens). It can act on that environment only. Without the secret a failed check opens the issue and changes nothing. The script's deployment list can be tried with no effect: run the workflow by hand with `rollback_dry_run`. `rollback_drill` runs the rollback for real on a healthy site: the previous deployment goes live, is checked, and the current one is put back.
- **Automatic rollback verifies the active commit.** A different commit from public `/health` vetoes rollback. If `/health` is unreachable, Railway's active deployments can still confirm the failed commit; unknown or conflicting state prevents rollback.
- **Disable Cloudflare origin-auth injection before rolling back to any image older than [#811](https://github.com/anthonylim24/anthonyl.im/pull/811).** Older images can forward `X-Origin-Auth` to Clerk. Check that the newest eligible rollback image includes #811 before relying on automatic rollback with the rule enabled.
- **By hand.** Roll back in the dashboard from the earlier deployment's menu, Rollback. Check the live site with `bash deploy/smoke.sh https://anthonyl.im`, or run the workflow from the Actions tab.
- **A rollback restores the job flags of the deployment it goes back to.** A deployment from before the jobs moved to Railway has `IG_WORKER_ENABLED` and `TRIPS_REVIEW_WORKER` set to `false`, so after such a rollback no server runs the Instagram import worker or the review sweep. Nothing is lost: imports and reviews wait in the database. After any rollback, read the two flags on the service; if they are `false`, run `railway config apply` from `main` (it sets them from `BACKGROUND_JOBS` and redeploys), or fix `main` and let the next deployment ship. A rollback between two deployments made after the move keeps them on. The workflow does that reading after a rollback it makes: it compares `/health`'s `backgroundJobs` with `BACKGROUND_JOBS` and says in the issue when they differ.
- **A rollback does not change `main`.** The next push that deploys ships `main` again, including the commit that was rolled back, so revert or fix it first.
- **Railway emails the project's members** when a deployment fails or crashes (account settings, Notifications). The `deploy` issue covers the same ground on GitHub and adds the failed check.

## Service settings

`.railway/railway.ts` is Railway's Infrastructure as Code. (`railway.json` is deprecated: new services cannot use it and Railway stops reading it on 2027-01-01.) Railway does **not** read the file on a deploy. It takes effect when someone runs the CLI from a checkout linked to the project:

```bash
bun install                # the `railway` package the file imports
railway link               # once: pick the project and environment
railway config plan        # read-only: what would change
railway config apply       # the same plan; asks before changing anything
```

It declares one service, `anthonyl.im` (the name must match the live service, or the plan creates a second one): built from this repo's `main` with the Dockerfile once the commit's workflows pass, only for a push that touches the image's sources, healthcheck on `/health` (a deploy goes live only once it answers; until then the previous deployment serves), restart on any exit, and 15 s between SIGTERM and SIGKILL so the server can finish its requests and drain its workers. The file exports `partial = "site"`, so it manages only that service and leaves anything else in the Railway project alone.

The file declares no domain. Production answers on `anthonyl.im` (a custom domain on the service; Cloudflare's apex and `www` records are proxied CNAMEs to the target Railway names for it) and on its generated `anthonylim-production.up.railway.app` address. It runs one replica in US West (`us-west2`), next to the Supabase project (us-west-2).

Read the plan before applying, every time. Two things in particular are not covered by Railway's documentation and the plan is the only place to see them: whether a variable set in the dashboard but not named in the file is removed, and what `preserve()` does for a variable that has not been set yet. If the plan lists a variable for removal that should stay, add its name to `SET_IN_RAILWAY` in the file.

## Variables

Set these on the service in the Railway dashboard. The file lists them with `preserve()`, which keeps whatever value Railway holds, so no secret is ever written in the repo.

| Variable | Notes |
|----------|-------|
| `CLERK_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `APIFY_TOKEN` | Railway holds the only copy of the server secrets. `SUPABASE_URL` is not needed: the server falls back to `VITE_SUPABASE_URL` |
| `AVIATIONSTACK_API_KEY` | Optional runtime secret for Orbit flight tracking. See [Orbit setup](env.md#orbit-travel-tools). |
| `GOOGLE_MAPS_API_KEY` | A server key restricted by API with quota caps and no IP restriction |
| `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PROXY_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_POSTHOG_KEY` (also read by the server for LLM analytics), `VITE_GOOGLE_INBOX_CLIENT_ID`, `VITE_GOOGLE_PLACES_API_KEY`, `VITE_GOOGLE_MAP_TILES_API_KEY`, `VITE_ENABLE_SERVICE_WORKER` | Build-time. Changing one needs a redeploy, since it is baked into the bundle |
| `SENTRY_DSN`, `VITE_SENTRY_DSN` | Optional, listed in the file. The DSNs of the server's and the browser's Sentry projects (`sentry dsn list anthonylim/<project>`); a DSN is not a secret. `VITE_SENTRY_DSN` is build-time. Unset, nothing is reported: [`observability.md`](observability.md#sentry) |
| `SENTRY_AUTH_TOKEN` | Optional and a secret. Build-time only: with it, the frontend build uploads its source maps to the `anthonyl-im-web` Sentry project. A Sentry organization token (Settings → Developer Settings → Organization Tokens), which can upload source maps and nothing else. Unset, the build makes no maps |
| `JEV_API_KEY`, `CEREBRAS_API_KEY`, `KAKAO_REST_API_KEY`, `BRIGHT_DATA_API_KEY` | Optional keys, listed in the file |
| `METRICS_TOKEN`, the agent sign-in variables | Not listed in the file. Add a name to `SET_IN_RAILWAY` before setting it, or the plan may remove it |
| `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | Both `none` (declared in the file): Railway's receiver takes traces only. Every other `OTEL_*` variable is Railway's to set: [`observability.md`](observability.md#traces) |
| `CLOUDFLARE_ORIGIN_SECRET` | A secret, listed in the file. The same random value (`openssl rand -hex 32`) as the anthonyl.im zone's request header Transform Rule "origin auth" (Rules → Transform Rules → Modify Request Header, match `http.host in {"anthonyl.im" "www.anthonyl.im"}`, set static `X-Origin-Auth`). Unset or not matching, no request's `CF-Connecting-IP` is believed: [Who the caller is](#things-to-know) |
| `YT_DLP_COOKIES_B64` | The yt-dlp cookie file: `base64 < instagram.cookies \| tr -d '\n'`. The entrypoint decodes it to a file and sets `YT_DLP_COOKIES_FILE` |

Never set `IG_DEV_BEARER` or `VITE_DEV_BEARER` there; the server ignores them in any Railway environment, whatever `NODE_ENV` says. `PORT` is Railway's to set.

## Background jobs

`BACKGROUND_JOBS` at the top of `.railway/railway.ts` sets `IG_WORKER_ENABLED` and `TRIPS_REVIEW_WORKER` together. It is `true`: this service runs the Instagram import worker and the AI review sweep.

## Things to know

- **Sign-in on the generated address.** The frontend is built with the production Clerk key, which only works on `anthonyl.im`. On `anthonylim-production.up.railway.app` the public apps work (Lim, the lab page, BreathFlow, the static pages) but Trips cannot sign in.
- **Who the caller is.** The service also answers on its own `*.up.railway.app` address, without Cloudflare. Railway's edge writes `X-Forwarded-For` itself, with the peer that connected to it first, so `CF-Connecting-IP` is believed only when that peer is a Cloudflare address (`server/src/clientAddress.ts`); a direct caller who types the header is counted by their real address. Every Cloudflare customer's zone connects from those addresses, and a Worker in one picks the `CF-Connecting-IP` it sends, so the header is also believed only when `X-Origin-Auth` matches `CLOUDFLARE_ORIGIN_SECRET`; the Clerk proxy never forwards that header. Without the variable, or with the zone's rule missing, every visitor through Cloudflare is counted by the Cloudflare address that reached Railway, so visitors share rate-limit buckets. To rotate it, set the new value in Railway and the rule together. If Cloudflare adds ranges, add them to that file's list: a missing range makes its visitors share one rate-limit bucket per Cloudflare address.
- **Old bundles.** An image holds one build, so the production build fetches the earlier builds' hashed chunks from the live site and keeps them for 14 days (`server/src/carryAssets.ts`, run by the Dockerfile after the frontend build). Each image serves `/asset-manifest.json`, the list the next build reads: the files it built and the older ones it carries, with the time each stopped being current. Only Railway's production build downloads (`RAILWAY_ENVIRONMENT_NAME` is `production`); a preview or CI build writes the manifest alone. It never fails a build: if the site cannot be read the build log says `[carry-assets] ... no manifest` and a tab open across that deploy gets a 404 on an old chunk and reloads once (`lazyRetry`, `RouteErrorBoundary`). One build carries at most 3000 files or 300 MB.
- **PR previews.** Each pull request gets a Railway PR environment of its own, forked from the `preview` environment: [`pr-previews.md`](pr-previews.md). Any environment not named `production` runs with the background jobs off and refuses a production Clerk key.
- **A hung server.** The server watches itself: a worker thread asks its own `/health` every minute and, after three failures in a row, kills the process, which Railway then restarts (`server/src/watchdog.ts`; on by default on Railway only, `WATCHDOG=0` turns it off).
- **Memory.** The ceiling is 2 GB (`limitOverride` in `.railway/railway.ts`; the plan's own limit is 8 GB). A container that passes it is killed and restarted.
- **Healthcheck.** Railway asks `/health` only while deploying, not afterward. `.github/workflows/uptime.yml` still probes whatever `anthonyl.im` points at.
