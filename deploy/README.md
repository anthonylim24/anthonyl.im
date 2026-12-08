# Deploy

How `anthonyl.im` ships from this repo to the DigitalOcean droplet. The pipeline and its invariants: `.github/workflows/deploy.yml`. Agent-oriented CI/CD memory: [`docs/ci-cd.md`](../docs/ci-cd.md). PR previews: [`docs/pr-previews.md`](../docs/pr-previews.md).

## GitHub Secrets

Set these under **repo → Settings → Secrets and variables → Actions**:

| Secret | What it contains |
|---|---|
| `SSH_HOST` | droplet's public IP or `anthonyl.im` |
| `SSH_USERNAME` | `root` (the unit and the deploy assume it) |
| `SSH_KEY` | passphrase-free private SSH key authorized on the droplet |
| `FRONTEND_ENV` | the whole body of `frontend/.env`: every build-time `VITE_*` variable, one per line |
| `VITE_CLERK_PUBLISHABLE_KEY` | the production Clerk key (`pk_live_…`); it replaces any copy in `FRONTEND_ENV` |

Also set the **variables** `VITE_CLERK_PROXY_URL` and `VITE_SUPABASE_ANON_KEY` on the same page; they replace those lines of `FRONTEND_ENV` (`deploy/write-frontend-env.sh`).

### What `FRONTEND_ENV` must include

Publishable keys baked into the bundle: restrict them by HTTP referrer or IP in their dashboards, not by file secrecy.

```
VITE_SUPABASE_URL=https://....supabase.co
VITE_SUPABASE_ANON_KEY=eyJh...
VITE_POSTHOG_KEY=phc_...
VITE_POSTHOG_HOST=https://us.i.posthog.com
VITE_GOOGLE_PLACES_API_KEY=...                # referrer-restricted to *.anthonyl.im
VITE_GOOGLE_MAP_TILES_API_KEY=...             # referrer-restricted to *.anthonyl.im
VITE_ENABLE_SERVICE_WORKER=true
```

## On the droplet — one-time setup

Things the workflow doesn't provision:

### 1. The runtime `.env`

`~/.env` holds server-side secrets only; publishable keys are build-time. An edit takes effect on the next deploy, or copy it to `~/anthonyl.im/.env` and restart.

```
# server runtime — required
CLERK_SECRET_KEY=sk_live_...
GROQ_API_KEY=gsk_...
APIFY_TOKEN=apify_api_...
GOOGLE_MAPS_API_KEY=...                # IP-restricted to the droplet IP (NOT referrer-restricted)
SUPABASE_URL=https://....supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJh...

# server runtime — optional
BRIGHT_DATA_API_KEY=...
KAKAO_REST_API_KEY=KakaoAK ...
CEREBRAS_API_KEY=csk_...
CLERK_AGENT_USER_ID=user_...           # see "Agent sign-in" below
AGENT_LOGIN_SECRET=...
AGENT_GITHUB_REPO=anthonylim24/anthonyl.im
GEMINI_API_KEY=AIza...
# A GEMINI_MODEL line here overrides the default and survives deploys; remove it to use the default.
JEV_API_KEY=...
```

Permissions: `chmod 600 ~/.env`.

### 2. SSH access

Add the public half of `SSH_KEY` to root's `~/.ssh/authorized_keys` on the droplet.

### 3. bun and the server unit

Nothing to pre-install beyond root SSH.

### 4. yt-dlp + ffmpeg + dev-browser

If `apt-get` fails with `The repository 'http://ubuntu.com plucky Release' does not have a Release file`, `/etc/apt/sources.list` points at `ubuntu.com`, a website rather than an APT mirror:

```bash
# DigitalOcean's mirror (faster), or http://archive.ubuntu.com/ubuntu
sudo sed -i 's|http://ubuntu.com|http://mirrors.digitalocean.com/ubuntu|g' /etc/apt/sources.list
sudo apt-get update
```

On Ubuntu 24.04+ the sources may live in `/etc/apt/sources.list.d/ubuntu.sources`; make the same edit there.

### Optional: yt-dlp cookies for higher VPS reliability

yt-dlp is rate-limited hard from DigitalOcean's IPs. A session cookie from a desktop Instagram login lifts its success rate from about 40 % to about 85 %:

```bash
# 1. On the desktop, signed in to instagram.com, export cookies.txt with an
#    extension such as "Get cookies.txt LOCALLY".
# 2. Copy it to the droplet:
scp ~/Downloads/instagram.cookies.txt root@droplet:/etc/yt-dlp/instagram.cookies
sudo chmod 600 /etc/yt-dlp/instagram.cookies   # on the droplet
# 3. Add to ~/.env:
YT_DLP_COOKIES_FILE=/etc/yt-dlp/instagram.cookies
```

This is against Instagram's terms (§3, no automated access). At 1–50 fetches a day it stays below enforcement, but expect a checkpoint or 2FA challenge eventually: re-export the cookies then. Use a personal, aged account rather than a burner.

## Local dev / automated testing without Clerk

1. Repo-root `.env`: `IG_DEV_BEARER=<random-48-char-token>` (`IG_DEV_USER_ID` optional).
2. Shell or `frontend/.env.local`: `VITE_DEV_BEARER=<same value as IG_DEV_BEARER>`. Leave `VITE_CLERK_PUBLISHABLE_KEY` untouched.
3. Build the frontend and run the server:
   ```bash
   cd frontend && VITE_DEV_BEARER=$IG_DEV_BEARER bun run build
   cd .. && bun run server/app.ts
   # Open http://localhost:3000/trips — no sign-in required
   ```

## Agent sign-in (Clerk Agent Tasks)

A PR preview needs only the development Clerk instance's key ([`docs/pr-previews.md`](../docs/pr-previews.md)). For production's `POST /api/agent/session`, enable Agent Tasks (Beta) on the Clerk instance, then set on the server:

```dotenv
CLERK_AGENT_USER_ID=user_...          # or CLERK_AGENT_USER_EMAIL=you@example.com
AGENT_LOGIN_SECRET=<random-48-char>   # optional
```

The agent user must be a **dedicated screenshot user**, never a personal production login, and nobody mints a session for production `/trips`. The agent workflow: [`docs/pr-previews.md`](../docs/pr-previews.md).

## Verify a deploy

```bash
# Health
curl -s https://anthonyl.im/health | head -c 200

# IG places route mounted (no Clerk JWT → 401 application/json, not HTML)
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" https://anthonyl.im/api/instagram/jobs

# Clerk publishable key baked into the entry chunk (expect 1)
curl -s https://anthonyl.im/ -o /tmp/i.html
grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' /tmp/i.html | head -1 \
  | xargs -I {} sh -c 'curl -s https://anthonyl.im{} | grep -c "pk_live_"'
```

## The server process

The unit, the restart that drops nothing, the memory ceiling and the way back to PM2: the headers of `deploy/systemd/anthonyl.im.service`, `deploy/restart.sh` and `deploy/install-service.sh`. systemd replaced PM2 in November 2026.

- A restart through `deploy/restart.sh` adds about 60 MB (the bridge) for a couple of seconds.
- journald is capped at 100 MB and a month for the whole droplet (`/etc/systemd/journald.conf.d/size.conf`). The old PM2 logs in `~/.pm2/logs` are no longer written.

## Rollback

Automatic and manual rollback: `.github/workflows/deploy.yml` (a failed public smoke prints the command to run on the droplet). To roll back a bad *merged* commit, revert it on `main` and push; the deploy takes a few minutes.

## Droplet setup outside the app

`deploy/install-droplet.sh` installs the nginx site, the outage page and, through `deploy/install-service.sh`, the unit, watchdog and sysctl. The deploy does not run it: run it by hand, as root on the droplet from a checkout, after changing the nginx files.

## Monitoring

- `.github/workflows/uptime.yml` asks for a run every 15 minutes, but from 2026-11-14 to 2026-12-05 GitHub ran it 58 times (median gap 7.9 hours, longest 25.4 hours) instead of 96 a day. Treat it as a slow backstop, not an alert.
- Browser-side failures: `journalctl -u anthonyl.im --since today | grep '\[client\]'`.

## Database migrations

SQL under `supabase/migrations/` is applied by hand (Supabase SQL editor or MCP `apply_migration`); `supabase/schema.sql` remains the full schema, the older one-time SQL included (the `comment` signal source, `skip_video`, IG place day assignments). Apply a migration **before** the code that needs it deploys, PR previews included: they share the database.
