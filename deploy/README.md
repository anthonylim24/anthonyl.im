# Deploy

`anthonyl.im` runs on Railway. Railway builds the `Dockerfile` on every push to `main` and puts it live once `/health` answers; the gates, the check after each deploy and the rollback are in [`docs/railway.md`](../docs/railway.md#deploys). The workflows are in [`docs/ci-cd.md`](../docs/ci-cd.md). Variables (server and `VITE_*` build values) are set in Railway: [`docs/railway.md`](../docs/railway.md#variables).

## PR previews

Same-repo PRs get a preview of the whole app as a Railway PR environment, on a generated `*.up.railway.app` address, so a phone or a cloud agent can review a change without a laptop. Railway builds and removes them; `.github/workflows/preview.yml` only checks the result (not a merge gate). Guide: [`docs/pr-previews.md`](../docs/pr-previews.md).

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

**Production safety:** never set `VITE_DEV_BEARER` or `IG_DEV_BEARER` on the Railway service. The server ignores `IG_DEV_BEARER` under `NODE_ENV=production`, which the image sets. Playwright's hermetic e2e stack sets `VITE_DEV_BEARER=codex-dev-bearer` on the Vite server to match `IG_DEV_BEARER`.

## Agent sign-in (Clerk Agent Tasks)

Do **not** bake `VITE_DEV_BEARER` into a preview. Apply a [Clerk Agent Task](https://clerk.com/docs/guides/development/testing/agent-tasks) from a trusted `origin/main` checkout (the helper reads secrets). **Do not paste the ticket URL.**

```bash
# A PR preview: the development Clerk instance, and only its key
CLERK_SECRET_KEY=sk_test_... bun scripts/clerk-agent-login.ts --pr <n> --path /trips
```

`CLERK_AGENT_USER_ID` / `CLERK_AGENT_USER_EMAIL` must be a **dedicated screenshot user**, not a personal login. That user owns only the trips it creates. Do not mint a session for production `/trips`.

The login helper defaults to this repo's screenshot user on the key's instance when the id is unset, and re-execs from `origin/main` before reading credentials. For a preview it uses the development key and nothing else ([`docs/pr-previews.md`](../docs/pr-previews.md)). The endpoint below is production's: Cursor cloud `gh` tokens have no `permissions.push`; production accepts them when the GitHub App installation includes `AGENT_GITHUB_REPO`.

Enable Agent Tasks (Beta) on the Clerk instance, then set on the Railway service:

```dotenv
CLERK_AGENT_USER_ID=user_...          # or CLERK_AGENT_USER_EMAIL=you@example.com
AGENT_LOGIN_SECRET=<random-48-char>   # optional; `gh auth token` works with push/admin or an installation on AGENT_GITHUB_REPO (default anthonylim24/anthonyl.im)
```

`POST /api/agent/session` is 404 until `CLERK_SECRET_KEY` and the agent user (`CLERK_AGENT_USER_ID` or `CLERK_AGENT_USER_EMAIL`) are set. Redirects are allowlisted to `anthonyl.im` and localhost (a preview adds its own host). Direct helper mints last 4 hours; the HTTP endpoint still returns `expiresInSeconds: 1800`.

## Verify a deploy

After Railway reports the deployment live (`railway-verify.yml` runs `deploy/smoke.sh` by itself):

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

## Monitoring

- `.github/workflows/uptime.yml` probes `/health`, `/health/ready`, `/`, `/trips` and the sign-in API from GitHub. Its cron asks for every 15 minutes, but GitHub runs scheduled workflows when it has capacity: from 2026-11-14 to 2026-12-05 it ran 58 times (median gap 7.9 hours, longest 25.4 hours) instead of 96 a day. Treat it as a slow backstop, not an alert. A failure opens one issue labelled `uptime` (later failures comment on it); the next healthy run closes it.
- `/health/ready` and `/health/metrics` are described in `docs/observability.md`.
- Browser-side failures appear in the server log as `[client] <kind> …` lines: filter the service's deploy log in Railway for `[client]`.

## Database migrations

SQL under `supabase/migrations/` is applied by hand (Supabase SQL editor or MCP `apply_migration`); `supabase/schema.sql` remains the full schema.

Apply a migration **before** the code that needs it deploys. `20261121_trip_review_queue.sql` (the durable AI review queue) is additive and safe under the older server; without it the new server answers `503 trips_not_provisioned` on `/enhance`.

`20261206_session_xp.sql` (BreathFlow's per-session XP on `sessions.xp`) is additive, and older clients never send the column, so it is safe under every earlier build. Apply it before any build that writes the column deploys, PR previews included, since they share the database. Without it a signed-in BreathFlow push of a session with XP is refused: the app shows its sync as offline and keeps retrying, and nothing local is lost.

`20261206_user_state_version.sql` (a `version` on BreathFlow's `user_state`, which the client writes by compare-and-set) is additive with a default, and older builds never send the column, so it is safe under every earlier build. Apply it before any build that reads it deploys, PR previews included. Without it every signed-in BreathFlow push is refused (PostgREST cannot find the column), so sync shows offline and keeps retrying; nothing local is lost.

