# Deploy

How `anthonyl.im` ships from this repo to the DigitalOcean droplet.

> Agent-oriented CI/CD memory (gates, lockfiles, failure modes): [`docs/ci-cd.md`](../docs/ci-cd.md).

## Architecture

```
git push → GitHub Actions (.github/workflows/deploy.yml)
              ├─ bun test server/src         # red tests block the deploy
              ├─ frontend build              # uses FRONTEND_ENV GH secret
              │  → frontend/dist             # CI-built artifact
              ├─ SSH to droplet (stages the run's commit, github.sha, never main's tip):
              │  ├─ fetch the run's commit → ~/anthonyl.im.next
              │  ├─ copy ~/.env  →  staged root
              │  ├─ bun install --frozen-lockfile
              │  └─ apt/curl ↓ yt-dlp + ffmpeg + dev-browser (idempotent, non-fatal)
              ├─ scp frontend/dist → ~/anthonyl.im.next/frontend/dist
              ├─ atomic swap next → live (prev kept for rollback)
              ├─ deploy/install-service.sh (unit + watchdog + sysctl from the release)
              ├─ deploy/restart.sh (bridge on :3000, restart the unit), wait for loopback /health
              └─ smoke: /health + SPA shells
```

CI builds the frontend on a GH Actions runner (zero OOM risk vs. building on the 1 GB droplet) and ships the pre-built `dist` directory. The droplet never runs `vite build`. Concurrent deploys queue (`concurrency: deploy-production`); in-flight deploys are never cancelled mid-flight.

## PR previews

Same-repo PRs also get a remote frontend preview at `https://anthonyl.im/preview/pr/<n>/` so a phone or a cloud agent can review UI without a laptop. That pipeline is `.github/workflows/preview.yml` (not a merge gate). Agent guide: [`docs/pr-previews.md`](../docs/pr-previews.md).

Preview builds call `/preview/pr/<n>/api/*` only. Production Hono proxies
that mount to a loopback `bun --smol` sidecar of the PR's server (IG
worker off, cap 1). They must not fall back to production `/api` (would
send same-origin Clerk cookies to live data). See
`frontend/src/lib/apiBase.ts` and [`docs/pr-previews.md`](../docs/pr-previews.md).

Optional droplet env (defaults are fine):

```
PREVIEW_ROOT=/root/previews    # where published trees live; default ~/previews
SITE_URL=https://anthonyl.im   # used for preview index links
PREVIEW_API_MAX=1              # live preview API processes (1 GB RAM)
```

## GitHub Secrets

Set these under **repo → Settings → Secrets and variables → Actions**:

| Secret | What it contains |
|---|---|
| `SSH_HOST` | droplet's public IP or `anthonyl.im` |
| `SSH_USERNAME` | linux user the bun process runs as (e.g. `root`) |
| `SSH_KEY` | passphrase-free private SSH key authorized on the droplet |
| `FRONTEND_ENV` | the entire body of what Vite expects in `frontend/.env`. **All build-time `VITE_*` vars live here**, one per line. The workflow passes it to the build step as an environment variable and `deploy/write-frontend-env.sh` writes it to `frontend/.env` (`printf '%s\n' "$FRONTEND_ENV"`, so `$`, quotes and backticks in values are kept literally), swapping in the `VITE_CLERK_PUBLISHABLE_KEY` secret and the `VITE_CLERK_PROXY_URL` / `VITE_SUPABASE_ANON_KEY` variables and dropping `VITE_DEV_BEARER`. PR previews use the same script. |

### What `FRONTEND_ENV` must include

These are all "publishable" / public-facing keys baked into the JS bundle. Apply HTTP-referrer / IP restrictions in their respective dashboards as the security boundary, not file-level secrecy.

```
VITE_CLERK_PUBLISHABLE_KEY=pk_live_...
VITE_SUPABASE_URL=https://....supabase.co
VITE_SUPABASE_ANON_KEY=eyJh...
VITE_POSTHOG_KEY=phc_...
VITE_POSTHOG_HOST=https://us.i.posthog.com
VITE_GOOGLE_PLACES_API_KEY=...                # referrer-restricted to *.anthonyl.im
VITE_GOOGLE_MAP_TILES_API_KEY=...             # referrer-restricted to *.anthonyl.im
VITE_ENABLE_SERVICE_WORKER=true
```

If `VITE_CLERK_PUBLISHABLE_KEY` isn't in `FRONTEND_ENV`, the Trips sign-in gate will show the **"Frontend build is missing Clerk configuration"** banner and polling won't work. (Verified by `grep -c 'pk_live_' frontend/dist/assets/*.js` — expect ≥1 after a good build.)

## On the droplet — one-time setup

Things the workflow doesn't provision (it assumes they're already there):

### 1. The runtime `.env`

Lives at `~/.env` on the droplet. The workflow copies it to the release's root on every deploy (not to `frontend/`: the droplet never builds the frontend, and the server reads `frontend/.env` only outside production). **Server-side secrets only** — Clerk publishable key etc. don't belong here (they're build-time, not runtime).

```
# server runtime — required
CLERK_SECRET_KEY=sk_live_...
GROQ_API_KEY=gsk_...
APIFY_TOKEN=apify_api_...              # IG post fetch via Apify's Instagram scraper (first choice; free plan covers personal use)
BRIGHT_DATA_API_KEY=...                # optional paid fallback for IG post metadata + comments
GOOGLE_MAPS_API_KEY=...                # IP-restricted to the droplet IP (NOT referrer-restricted)
SUPABASE_URL=https://....supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJh...

# server runtime — optional
KAKAO_REST_API_KEY=KakaoAK ...
CEREBRAS_API_KEY=csk_...
CLERK_AGENT_USER_ID=user_...           # Clerk Agent Tasks: who agents sign in as
AGENT_LOGIN_SECRET=...                 # optional mint secret for POST /api/agent/session
AGENT_GITHUB_REPO=anthonylim24/anthonyl.im

# Gemini API key. One key powers four surfaces:
#   1. Primary video analyzer (transcript + OCR + places in one call)
#   2. Skip-video text extractor (caption-only primary)
#   3. Groq Whisper 429 fallback (video transcription)
#   4. Last-resort text extractor when the primary chain yields 0 places
# Model is set app-wide in `server/src/igPlaces/gemini.ts` → GEMINI_MODEL.
# Default: gemini-4-neon everywhere but Lim's chat; gemini-3.8-flash as the
# automatic fallback. A GEMINI_MODEL line in this file overrides the default
# and survives deploys (the deploy copies ~/.env). Remove it to use the default.
GEMINI_API_KEY=AIza...
# TypeSafe key for Jev, which routes each Lim chat message: regular chat to
# Gemini 4 Hydrogen, playing with the jelly to Gemini 4 Neon
# (server/src/lim/jev.ts). Optional; without it Lim uses Hydrogen.
JEV_API_KEY=...
IG_DEV_BEARER=...                       # alt auth path for curl testing
```

Permissions: `chmod 600 ~/.env`.

### 2. SSH access

```bash
# from the droplet's authorized_keys, allow the GH Actions deploy key
ssh-copy-id <your-gh-actions-key>@<droplet>

# verify the workflow user can run sudo without password for apt-get + curl
# (or run the workflow as root if that matches your setup)
```

### 3. bun and the server unit

The deploy installs the Bun version in `.bun-version` when the droplet's differs, and installs or refreshes the server's systemd unit on every run (`deploy/install-service.sh`). Nothing to pre-install beyond root SSH; see [The server process](#the-server-process).

### 4. yt-dlp + ffmpeg + dev-browser

Auto-installed by the deploy step. Each installer is idempotent + **non-fatal** — if apt sources are broken or a mirror is down, the workflow falls back to a static binary, and if everything fails it logs a WARN but continues so the site still goes live (the worker degrades to caption-only extraction).

The IG video download chain is **three-tier**:

1. **yt-dlp** (primary, ~3-5s when working) — `--socket-timeout 30 --extractor-retries 5 --retry-sleep extractor:exp=1:16:2 --sleep-requests 1 --throttled-rate 50K`. Optional Netscape-format cookies file (single biggest reliability bump for VPS IPs) via `YT_DLP_COOKIES_FILE` env var.
2. **Direct CDN fetch** (~2-5s) — uses the videoUrl returned by the initial Bright Data metadata call. Works while the signed URL is fresh (~10-30 min).
3. **Headless dev-browser** (~10-30s) — drives Chromium at `https://www.instagram.com/p/SHORTCODE/embed/` and extracts the `<video src>`. Bypasses datacenter-IP login walls.

After all three fail the bundle degrades to caption-only (`renderBundle` still produces a useful prompt).

### Optional: yt-dlp cookies for higher VPS reliability

yt-dlp gets aggressively rate-limited from datacenter IPs (DigitalOcean's ASN). The single biggest reliability bump (~40% → ~85% success rate) is supplying a session cookie from a desktop IG login:

```bash
# 1. On your desktop, install a Chrome/Firefox extension like
#    "Get cookies.txt LOCALLY", visit instagram.com (logged in),
#    and export cookies.txt.
# 2. SCP to the droplet:
scp ~/Downloads/instagram.cookies.txt root@droplet:/etc/yt-dlp/instagram.cookies
sudo chmod 600 /etc/yt-dlp/instagram.cookies

# 3. Add to ~/.env:
YT_DLP_COOKIES_FILE=/etc/yt-dlp/instagram.cookies
```

Trade-off: technically against IG ToS (§3, no automated access). At our 1-50 fetches/day this is below the threshold that triggers enforcement, but accept that the account may get a checkpoint/2FA challenge eventually — when that happens, re-export the cookies. Use a personal account (aged accounts are less suspicious than burners).

If you want to pre-install or repair manually:

```bash
sudo apt-get install -y ffmpeg
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp
```

If `apt-get` itself is broken with messages like `The repository 'http://ubuntu.com plucky Release' does not have a Release file`, your `/etc/apt/sources.list` is pointing at a non-existent mirror (the hostname `ubuntu.com` is a website, not an APT mirror). Fix:

```bash
# Inspect what's there
cat /etc/apt/sources.list

# Replace ubuntu.com with the canonical archive mirror
sudo sed -i 's|http://ubuntu.com|http://archive.ubuntu.com/ubuntu|g' /etc/apt/sources.list

# Or use the DigitalOcean mirror (faster):
sudo sed -i 's|http://ubuntu.com|http://mirrors.digitalocean.com/ubuntu|g' /etc/apt/sources.list

# Then refresh
sudo apt-get update
```

For Ubuntu 24.04+ the apt sources may live in `/etc/apt/sources.list.d/ubuntu.sources` instead. Use the equivalent edit there.

### 5. Reverse proxy / TLS

Out of scope for this README — the droplet should already have nginx or caddy fronting `https://anthonyl.im` and forwarding to `localhost:3000` where the bun server listens.

## Local dev / automated testing without Clerk

The IG-places routes and the Trips auth gate normally require a Clerk session. For local development + browser automation, set a matching pair of dev bearers and the entire Clerk path is bypassed:

1. **Server side** — already supported by `server/src/middleware/clerkAuth.ts`. Set in repo-root `.env`:
   ```
   IG_DEV_BEARER=<random-48-char-token>
   IG_DEV_USER_ID=dev-user        # optional; defaults to "dev-user"
   ```
   Requests bearing `Authorization: Bearer <IG_DEV_BEARER>` are accepted as if they were authed with `userId = IG_DEV_USER_ID`.

2. **Frontend side** — set at build time (shell env or `frontend/.env.local`):
   ```
   VITE_DEV_BEARER=<same value as IG_DEV_BEARER>
   ```
   When set, `useGetToken()` returns the dev bearer and `TripsAuthGate` (`pages/Trips/TripsLayout.tsx`) is a pass-through. Dev bearer takes precedence over Clerk — leave `VITE_CLERK_PUBLISHABLE_KEY` untouched.

3. Build the frontend and run the server:
   ```bash
   cd frontend && VITE_DEV_BEARER=$IG_DEV_BEARER bun run build
   cd .. && bun run server/app.ts
   # Open http://localhost:3000/trips — no sign-in required
   ```

**Production safety:** the deploy workflow's `FRONTEND_ENV` secret must NOT include `VITE_DEV_BEARER`. The droplet's `.env` SHOULD NOT include `IG_DEV_BEARER` in production deploys — or if it does, the value must be cryptographically random and treated as a master credential. Playwright's hermetic e2e stack sets `VITE_DEV_BEARER=codex-dev-bearer` on the Vite server to match `IG_DEV_BEARER`.

## Agent sign-in for PR previews (Clerk Agent Tasks)

Do **not** bake `VITE_DEV_BEARER` into a preview. Apply a [Clerk Agent Task](https://clerk.com/docs/guides/development/testing/agent-tasks) from a trusted `origin/main` checkout (the helper can send secrets). One command covers `/trips` and `/trips/korea-2026`. **Do not paste the ticket URL.**

```bash
bun scripts/clerk-agent-login.ts --pr <n> --path /trips
```

`CLERK_AGENT_USER_ID` / `CLERK_AGENT_USER_EMAIL` must be a **dedicated screenshot user**, not a personal production login. That user owns only the trips it creates. Do not mint a session for production `/trips`.

The login helper defaults to this repo's screenshot user when the id is unset, then re-execs from `origin/main` before sending credentials. Cursor cloud `gh` tokens have no `permissions.push`; production accepts them when the GitHub App installation includes `AGENT_GITHUB_REPO`.

Enable Agent Tasks (Beta) on the Clerk instance, then set on the droplet (`~/.env`):

```dotenv
CLERK_AGENT_USER_ID=user_...          # or CLERK_AGENT_USER_EMAIL=you@example.com
AGENT_LOGIN_SECRET=<random-48-char>   # optional; `gh auth token` works with push/admin or an installation on AGENT_GITHUB_REPO (default anthonylim24/anthonyl.im)
```

`POST /api/agent/session` is 404 until `CLERK_SECRET_KEY` and the agent user (`CLERK_AGENT_USER_ID` or `CLERK_AGENT_USER_EMAIL`) are set. Redirects are allowlisted to `anthonyl.im` and localhost. Direct helper mints last 4 hours; the HTTP endpoint still returns `expiresInSeconds: 1800`.

## Verify a deploy

After a successful workflow run:

```bash
# Health
curl -s https://anthonyl.im/health | head -c 200

# IG places route mounted (no Clerk JWT → 401, NOT HTML — the route exists)
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" \
  https://anthonyl.im/api/instagram/jobs
# Expect: 401 application/json

# Clerk pub-key baked into the frontend (≥1 hit after a good build)
curl -s https://anthonyl.im/ -o /tmp/i.html
grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' /tmp/i.html | head -1 \
  | xargs -I {} sh -c 'curl -s https://anthonyl.im{} | grep -c "pk_live_"'
# Expect: 1
```

## One-time SQL: enable 'comment' signal source

Run in the Supabase SQL editor BEFORE deploying the matching code:

```sql
alter type ig_signal_source add value if not exists 'comment';
```

This cannot be wrapped in a transaction alongside data DML, which is why
it lives outside the regular schema.sql append. Safe to re-apply.

## One-time SQL: skip_video column + updated ig_enqueue_job

Run in the Supabase SQL editor after deploying the matching server code
(the `ALTER TABLE … IF NOT EXISTS` and `CREATE OR REPLACE FUNCTION` are
both idempotent — safe to re-apply):

```sql
-- Add the skip_video flag to instagram_jobs.
alter table public.instagram_jobs
  add column if not exists skip_video boolean not null default false;

-- Replace ig_enqueue_job to accept the new p_skip_video parameter.
create or replace function public.ig_enqueue_job(
  p_user_id text, p_url text, p_dedupe_key text, p_skip_video boolean default false
) returns table (id bigint, status ig_job_status, inserted boolean)
language sql security definer as $$
  insert into public.instagram_jobs (user_id, url, dedupe_key, skip_video)
  values (p_user_id, p_url, p_dedupe_key, p_skip_video)
  on conflict (user_id, dedupe_key) do update set
    updated_at = now(),
    skip_video = excluded.skip_video
  returning instagram_jobs.id, instagram_jobs.status, (xmax = 0) as inserted;
$$;
```

Effect: when a user submits a URL with "Skip video download" checked, the
worker skips the entire download → transcribe → frame extraction → OCR
pipeline. Job runtime drops from ~90 s to ~10 s. Only caption, location tag,
and comments are available as extraction signals. Existing jobs with no
`skip_video` column get `false` via the column default.

## One-time SQL: IG place day assignment

Run in the Supabase SQL editor after deploying the matching server code
(all statements use `IF NOT EXISTS` / `CREATE OR REPLACE` — safe to re-apply):

```sql
create table if not exists public.instagram_place_day_assignments (
  id          bigserial primary key,
  place_id    bigint not null references public.instagram_places(id) on delete cascade,
  user_id     text   not null,
  day_n       smallint not null check (day_n between 1 and 12),
  created_at  timestamptz not null default now()
);

create unique index if not exists instagram_place_day_assignments_uq
  on public.instagram_place_day_assignments (place_id, user_id, day_n);

create index if not exists instagram_place_day_assignments_user_day_idx
  on public.instagram_place_day_assignments (user_id, day_n);

alter table public.instagram_place_day_assignments enable row level security;

create policy "Users read own ig day assignments"
  on public.instagram_place_day_assignments for select to authenticated
  using ((select auth.jwt()->>'sub') = user_id);

create or replace function public.ig_set_place_days(
  p_user_id text, p_place_id bigint, p_days smallint[]
) returns void language plpgsql security definer as $$
begin
  if not exists (
    select 1 from public.instagram_places
     where id = p_place_id and user_id = p_user_id
  ) then
    raise exception 'place not found or not owned by user';
  end if;
  delete from public.instagram_place_day_assignments
   where user_id = p_user_id and place_id = p_place_id;
  if array_length(p_days, 1) is not null then
    insert into public.instagram_place_day_assignments (place_id, user_id, day_n)
    select p_place_id, p_user_id, unnest(p_days);
  end if;
end $$;
```

Effect: users can pin their IG-extracted places to specific trip days.
Assigned places appear in the day page's "From your Instagram saves" section
and in Map Mode as `priority: 'scheduled'` markers.

## The server process

systemd runs the server as `anthonyl.im.service` (`deploy/systemd/anthonyl.im.service`, installed to `/etc/systemd/system/`). It replaced PM2 in November 2026: systemd is already PID 1, so the supervisor costs no memory of its own, where PM2's Node daemon held about 36 MB.

```bash
systemctl status anthonyl.im                  # state, memory, last lines
journalctl -u anthonyl.im -f                  # follow the log
journalctl -u anthonyl.im --since "1 hour ago" | grep '\[client\]'
bash ~/anthonyl.im/deploy/restart.sh          # restart, dropping nothing (what the deploy does)
systemctl restart anthonyl.im                 # plain restart (what the watchdog does)
```

- **Working directory and env.** `/root/anthonyl.im`, the live release. Bun loads that release's `.env` (the deploy's copy of `~/.env`). The unit sets `NODE_ENV=production`, `HOME`, `LANG` and the `PATH` that finds yt-dlp and ffmpeg in `/usr/local/bin`. An edit to `~/.env` takes effect on the next deploy, or copy it to `~/anthonyl.im/.env` and restart.
- **Restarts.** `Restart=always` (one second apart, never giving up), so any exit brings it back. A stop sends SIGTERM: the server stops listening at once, finishes the requests it has (up to 8 s; a chat stream still open then is cut) and drains the workers (`server/src/shutdown.ts`); anything still running after 10 s is killed.
- **Restarts that drop nothing.** A plain `systemctl restart` leaves :3000 closed from SIGTERM until the new process listens, and nginx answers 502 to whatever arrives then: about a second, or up to 10 s while an Instagram import or a request finishes. The deploy runs `deploy/restart.sh` instead:
  1. It points new connections at the newest listener on the port (`deploy/reuseport-newest.ts`, a one-instruction BPF program on the SO_REUSEPORT group).
  2. It starts a **bridge**, a second copy of the live release in the transient unit `anthonyl.im-bridge`, with the unit's directory and environment and the background workers off (`IG_WORKER_ENABLED=false`, `TRIPS_REVIEW_WORKER=false`). The unit sets `REUSE_PORT=1`, so both can listen on :3000, and from the moment the bridge listens it takes every new connection.
  3. It restarts the unit and waits until the new process listens, which takes the new connections from then on.
  4. It stops the bridge, which finishes what it has.

  Each listener closes only after traffic has moved off it, and `net.ipv4.tcp_migrate_req=1` (`deploy/sysctl/90-anthonyl.im.conf`) hands anything still queued on a closing listener to the other one. The bridge adds about 60 MB for a couple of seconds. Each step falls back: without the steering, the two listeners share connections; without a bridge (the running server predates `REUSE_PORT`, or the bridge fails to start), it is a plain restart. One run at a time (`flock` on `/run/anthonyl.im-restart.lock`): a manual restart during a deploy waits for the deploy's instead of stopping its bridge. The bridge has `RuntimeMaxSec=120`, so one left by an interrupted run stops by itself, and the next run stops any it finds. Logs: `journalctl -u anthonyl.im-bridge`.
- **Memory ceiling.** `MemoryMax=700M`, the number PM2's `--max-memory-restart` used. It covers the whole unit (server, yt-dlp, ffmpeg, page cache), not the server's RSS alone; page cache is dropped first. Past the limit the kernel kills the largest process: a child alone leaves the server running (`OOMPolicy=continue`), the server itself is restarted. `MemorySwapMax=100M` keeps a runaway from living in swap instead.
- **Logs.** journald, capped at 100 MB and a month for the whole droplet (`/etc/systemd/journald.conf.d/size.conf`). The old PM2 logs in `~/.pm2/logs` are no longer written.
- **Back to PM2, if ever needed.** The hand-over left PM2 installed and its saved process list in place: `systemctl disable --now anthonyl.im anthonyl-watchdog.timer && systemctl enable --now pm2-root`. The watchdog goes off too, or three failed checks would start this unit again beside PM2. The next deploy hands the server back to systemd and turns the watchdog back on.

PR preview sidecars (`server/src/previewApi.ts`) are not part of this unit and never were under PM2: `publish-preview.sh` starts each one with `nohup` from the preview workflow's SSH session and tracks it by `api.pid`.

## Rollback

Deploy keeps the previous tree at `~/anthonyl.im.prev` until the next deploy replaces it (or, when the droplet is under 800 MB free, until the next deploy's disk preflight clears it).

- **Loopback `/health` fails after the restart.** The workflow moves `prev` back to `~/anthonyl.im`, reinstalls that release's unit (when it has one) and restarts it (through that release's `deploy/restart.sh` when it has one), then checks that `/health` answers again.
- **Only the public smoke fails** (`https://anthonyl.im/health` or a page, through Cloudflare and nginx). Nothing rolls back by itself, since the cause may not be the release. The failed run's annotations print the command that does, to run on the droplet as the deploy user:

  ```bash
  test -f ~/anthonyl.im.prev/frontend/dist/index.html && rm -rf ~/anthonyl.im && mv ~/anthonyl.im.prev ~/anthonyl.im && bash ~/anthonyl.im/deploy/install-service.sh && bash ~/anthonyl.im/deploy/restart.sh && curl -fsS --max-time 5 http://127.0.0.1:3000/health
  ```

  It stops before touching the live tree when there is no complete previous release, deletes the failed one, and ends with the loopback `/health` answer.

To roll back a bad *merged* commit: revert on `main`, push, and the workflow re-runs. End-to-end takes a few minutes from `git push`.

## Droplet setup outside the app

`bash deploy/install-droplet.sh` (as root on the droplet, from a checkout; safe to run again) installs:

- **nginx site** (`deploy/nginx/anthonyl.im.conf` → `/etc/nginx/sites-available/anthonyl.im`). Large proxy buffers for Clerk's cookies, a 5 s connect timeout, 300 s read timeout for streams, and `X-Forwarded-For` / `X-Real-IP` on every proxied request (the `/health/metrics` loopback gate and the rate limiter's fallback key depend on them). The previous file is copied to `/root/nginx-anthonyl.im.bak-<time>` and restored if `nginx -t` rejects the new one.
- **Outage page** (`deploy/nginx/unavailable.html` → `/var/www/anthonyl.im/__unavailable.html`). nginx serves it for 502 / 503 / 504, so a restart shows "Back in a moment" and the page reloads itself once `/health` answers.
- **Server unit, watchdog and sysctl**, through `deploy/install-service.sh`, which every deploy also runs: `anthonyl.im.service` (see [The server process](#the-server-process)), `net.ipv4.tcp_migrate_req=1` (`deploy/sysctl/90-anthonyl.im.conf` → `/etc/sysctl.d/`, for `deploy/restart.sh`) and `anthonyl-watchdog.timer` (`deploy/watchdog/*`). Every minute the watchdog asks `http://127.0.0.1:3000/health`; three failures in a row run a plain `systemctl restart anthonyl.im` (the server is not answering anyway). It covers a process that is up but hung; systemd already restarts one that exits. It stands down while `~/anthonyl.im.next` is fresh (a deploy in progress). Logs: `journalctl -u anthonyl-watchdog`. On a droplet still running PM2, the script stops and disables `pm2-root` (and stops a PM2 daemon running outside it) before the unit takes over :3000. The deploy then refuses to start the unit while anything other than the unit or its restart bridge listens on :3000.

The deploy workflow does not run `install-droplet.sh`; run it by hand after changing the nginx files. Unit and watchdog changes ship with the next deploy.

## Monitoring

- `.github/workflows/uptime.yml` probes `/health`, `/health/ready`, `/`, `/trips` and the sign-in API from GitHub. Its cron asks for every 15 minutes, but GitHub runs scheduled workflows when it has capacity: from 2026-11-14 to 2026-12-05 it ran 58 times (median gap 7.9 hours, longest 25.4 hours) instead of 96 a day. Treat it as a slow backstop, not an alert. A failure opens one issue labelled `uptime` (later failures comment on it); the next healthy run closes it.
- `/health/ready` and `/health/metrics` are described in `docs/observability.md`.
- Browser-side failures appear in the server log as `[client] <kind> …` lines: `journalctl -u anthonyl.im --since today | grep '\[client\]'`.

## Database migrations

SQL under `supabase/migrations/` is applied by hand (Supabase SQL editor or MCP `apply_migration`); `supabase/schema.sql` remains the full schema.

Apply a migration **before** the code that needs it deploys. `20261121_trip_review_queue.sql` (the durable AI review queue) is additive and safe under the older server; without it the new server answers `503 trips_not_provisioned` on `/enhance`.

`20261206_session_xp.sql` (BreathFlow's per-session XP on `sessions.xp`) is additive, and older clients never send the column, so it is safe under every earlier build. Apply it before any build that writes the column deploys, PR previews included, since they share the database. Without it a signed-in BreathFlow push of a session with XP is refused: the app shows its sync as offline and keeps retrying, and nothing local is lost.

`20261206_user_state_version.sql` (a `version` on BreathFlow's `user_state`, which the client writes by compare-and-set) is additive with a default, and older builds never send the column, so it is safe under every earlier build. Apply it before any build that reads it deploys, PR previews included. Without it every signed-in BreathFlow push is refused (PostgREST cannot find the column), so sync shows offline and keeps retrying; nothing local is lost.

