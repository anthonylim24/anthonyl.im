# Railway

The server packaged to run on [Railway](https://railway.com): one container holding the Bun server (site and API), the built frontend and the tools the Instagram import shells out to. The DigitalOcean droplet is still the live server ([`deploy/README.md`](../deploy/README.md)); nothing here changes it. This is for running the two side by side before any cutover.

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
- **Tools.** `ffmpeg`, `chromium` and `tini` from Debian; `yt-dlp` (standalone build, no Python) and `dev-browser` at the versions pinned at the top of the Dockerfile. A tool that fails to download fails the build, and Railway keeps the previous deployment. On the droplet the same failure is a warning and the import degrades.
- **Runtime.** Runs as the `bun` user, not root, with `NODE_ENV=production`. `tini` is PID 1. dev-browser is configured headless and pointed at the apt Chromium (`~/.dev-browser/v1/config.json`).

Versions: `BUN_VERSION` in the Dockerfile must equal `.bun-version`; the build fails when they differ, so bump both. Bump `YT_DLP_VERSION` when Instagram downloads start failing.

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
| 6. Alert | The same workflow | An issue labelled `deploy`, opened when step 4 fails or when Railway reports a deployment as failed. It closes by itself when a later check passes on `main`'s newest commit |

Things to know:

- **Which pushes deploy.** Only a push that changes something the image is made from (`IMAGE_SOURCES` in `.railway/railway.ts`, Railway's watch patterns). A docs-only or workflow-only merge deploys nothing. To deploy the current commit anyway: the Railway command palette, Deploy Latest Commit.
- **Step 1 needs a workflow that runs on a push to `main`.** While the droplet is the fallback that is `deploy.yml`, which runs the server tests and then deploys the droplet, so a droplet deploy that fails also holds back Railway and the two hosts stay on the same commit.
- **`/health` reports `commit`**, which the image carries as `APP_COMMIT` (the Dockerfile takes it from Railway's `RAILWAY_GIT_COMMIT_SHA` at build; Railway does not set that variable on a rollback's deployment, measured in the 2026-12-08 drill). It is `null` on any other host. When the check finds another commit live than the one it was started for (a newer deployment, a rollback, the droplet), it still checks the site and never rolls back.
- **Rollback needs the `RAILWAY_TOKEN` repository secret**: a project token for the production environment (the Railway project's Settings, Tokens). It can act on that environment only. Without the secret a failed check opens the issue and changes nothing. The script's deployment list can be tried with no effect: run the workflow by hand with `rollback_dry_run`. `rollback_drill` runs the rollback for real on a healthy site: the previous deployment goes live, is checked, and the current one is put back.
- **By hand.** Roll back in the dashboard from the earlier deployment's menu, Rollback. Check the live site with `bash deploy/smoke.sh https://anthonyl.im`, or run the workflow from the Actions tab.
- **A rollback restores the job flags of the deployment it goes back to.** A deployment from before the jobs moved to Railway has `IG_WORKER_ENABLED` and `TRIPS_REVIEW_WORKER` set to `false`, and the droplet's are off too, so after such a rollback no server runs the Instagram import worker or the review sweep. Nothing is lost: imports and reviews wait in the database. After any rollback, read the two flags on the service; if they are `false`, run `railway config apply` from `main` (it sets them from `BACKGROUND_JOBS` and redeploys), or fix `main` and let the next deployment ship. A rollback between two deployments made after the move keeps them on. The workflow does that reading after a rollback it makes: it compares `/health`'s `backgroundJobs` with `BACKGROUND_JOBS` and says in the issue when they differ.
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

The file declares no domain, and a Railway service has no public address until it is given one. For the trial, generate one after the first apply: the service's Settings, Networking, Generate Domain.

Read the plan before applying, every time. Two things in particular are not covered by Railway's documentation and the plan is the only place to see them: whether a variable set in the dashboard but not named in the file is removed, and what `preserve()` does for a variable that has not been set yet. If the plan lists a variable for removal that should stay, add its name to `SET_IN_RAILWAY` in the file.

## Variables

Set these on the service in the Railway dashboard. The file lists them with `preserve()`, which keeps whatever value Railway holds, so no secret is ever written in the repo.

| Variable | Notes |
|----------|-------|
| `CLERK_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `APIFY_TOKEN` | Copy from the droplet's `~/.env`, the only copy of the server secrets. `SUPABASE_URL` is not needed: the server falls back to `VITE_SUPABASE_URL` |
| `GOOGLE_MAPS_API_KEY` | Not the droplet's key: that one is IP-restricted to the droplet and stays as it is for rollback. Railway gets a key of its own, restricted by API with quota caps and no IP restriction |
| `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PROXY_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`, `VITE_GOOGLE_PLACES_API_KEY`, `VITE_GOOGLE_MAP_TILES_API_KEY`, `VITE_ENABLE_SERVICE_WORKER` | Build-time, from the `FRONTEND_ENV` GitHub secret and the `VITE_*` repository secret and variables. Changing one needs a redeploy, since it is baked into the bundle |
| `JEV_API_KEY`, `CEREBRAS_API_KEY`, `DEEPSEEK_API_KEY`, `DEEPSEEK_API_BASE_URL`, `KLUSTER_API_KEY`, `KLUSTER_API_BASE_URL`, `KAKAO_REST_API_KEY`, `BRIGHT_DATA_API_KEY` | Optional keys from `~/.env`, listed in the file |
| `METRICS_TOKEN`, the agent sign-in variables | Not listed in the file. Add a name to `SET_IN_RAILWAY` before setting it, or the plan may remove it |
| `YT_DLP_COOKIES_B64` | Replaces the droplet's `/etc/yt-dlp/instagram.cookies`: `base64 < instagram.cookies \| tr -d '\n'`. The entrypoint decodes it to a file and sets `YT_DLP_COOKIES_FILE` |

Never set `IG_DEV_BEARER` or `VITE_DEV_BEARER` there; the server ignores them in any Railway environment, whatever `NODE_ENV` says. `PORT` is Railway's to set.

## Background jobs

`BACKGROUND_JOBS` at the top of `.railway/railway.ts` sets `IG_WORKER_ENABLED` and `TRIPS_REVIEW_WORKER` together. It is `true`: Railway runs the Instagram import worker and the AI review sweep. Only one of Railway and the droplet may run them, because both claim rows from the same Supabase database, so while the droplet is kept as a fallback its own two flags stay `false` in its `~/.env`. To move the jobs back, turn the droplet's flags on and this off (then `railway config apply`) in the same step. With the jobs off, a server still serves the site and the whole API; an import or review requested through it is queued in the database and the other server's workers pick it up within a minute, and a review asked for through `/enhance` still starts in the process that received it.

At cutover, set it to `true` and apply in the same step that stops the droplet's jobs.

## What differs from the droplet

- **Sign-in on the trial address.** The frontend is built with the production Clerk key, which only works on `anthonyl.im`. On a `*.up.railway.app` address the public apps work (Lim, the lab page, BreathFlow, the static pages) but Trips cannot sign in. Checking Trips before cutover needs a hostname under `anthonyl.im` pointed at Railway.
- **Who the caller is.** The service also answers on its own `*.up.railway.app` address, without Cloudflare. Railway's edge writes `X-Forwarded-For` itself, with the peer that connected to it first, so `CF-Connecting-IP` is believed only when that peer is a Cloudflare address (`server/src/clientAddress.ts`); a direct caller who types the header is counted by their real address. If Cloudflare adds ranges, add them to that file's list: a missing range makes its visitors share one rate-limit bucket per Cloudflare address.
- **Old bundles.** An image holds one build, so the production build fetches the earlier builds' hashed chunks from the live site and keeps them for 14 days (`server/src/carryAssets.ts`, run by the Dockerfile after the frontend build; the droplet deploy hard-links them instead). Each image serves `/asset-manifest.json`, the list the next build reads: the files it built and the older ones it carries, with the time each stopped being current. Only Railway's production build downloads (`RAILWAY_ENVIRONMENT_NAME` is `production`); a preview or CI build writes the manifest alone. It never fails a build: if the site cannot be read the build log says `[carry-assets] ... no manifest` and a tab open across that deploy gets a 404 on an old chunk and reloads once (`lazyRetry`, `RouteErrorBoundary`). One build carries at most 3000 files or 300 MB.
- **PR previews.** Each pull request gets a Railway PR environment of its own, forked from the `preview` environment, in place of the droplet's `/preview/pr/<n>/` trees: [`pr-previews.md`](pr-previews.md). Any environment not named `production` runs with the background jobs off and refuses a production Clerk key.
- **No restart bridge, watchdog or nginx.** Railway's healthcheck and deployment overlap replace `deploy/restart.sh`; its restart policy replaces systemd and the watchdog. `REUSE_PORT` stays unset.
- **A hung server.** The droplet's watchdog timer restarts a server that stops answering. Here the server watches itself: a worker thread asks its own `/health` every minute and, after three failures in a row, kills the process, which Railway then restarts (`server/src/watchdog.ts`; on by default on Railway only, `WATCHDOG=0` turns it off).
- **Memory.** The systemd unit caps the server and its children at 700 MB. Here the ceiling is 2 GB (`limitOverride` in `.railway/railway.ts`; the plan's own limit is 8 GB). A container that passes it is killed and restarted.
- **Healthcheck.** Railway asks `/health` only while deploying, not afterwards. `.github/workflows/uptime.yml` still probes whatever `anthonyl.im` points at.
