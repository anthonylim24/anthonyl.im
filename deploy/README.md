# Deploy

`anthonyl.im` runs on Railway, which builds the `Dockerfile` on every push to `main`. Gates, the check after each deploy, rollback and the variables to set: [`docs/railway.md`](../docs/railway.md). PR previews: [`docs/pr-previews.md`](../docs/pr-previews.md).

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

## Monitoring

- `.github/workflows/uptime.yml` asks for a run every 15 minutes, but from 2026-11-14 to 2026-12-05 GitHub ran it 58 times (median gap 7.9 hours, longest 25.4 hours) instead of 96 a day. Treat it as a slow backstop, not an alert.
- Browser-side failures: filter the service's deploy log in Railway for `[client]`.

## Database migrations

SQL under `supabase/migrations/` is applied by hand (Supabase SQL editor or MCP `apply_migration`); `supabase/schema.sql` remains the full schema, the older one-time SQL included (the `comment` signal source, `skip_video`, IG place day assignments, the `SECURITY DEFINER` function lock-down). A new database needs only `supabase/schema.sql`; an existing one gets each migration it lacks. Apply a migration **before** the code that needs it deploys, PR previews included: they share the database. Every migration that adds or changes SQL is mirrored into `supabase/schema.sql`, its revokes and grants included: `server/src/supabaseSchema.test.ts` fails when a `SECURITY DEFINER` function there is still executable by `anon` or `authenticated`. To check a live database, every row of this should be `false`:

```sql
select p.oid::regprocedure, has_function_privilege('anon', p.oid, 'execute')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef;
```

New objects in `public` created by `postgres` do not inherit table, sequence, or function grants for `anon` or `authenticated`. New `postgres` functions also do not inherit PostgreSQL's built-in `PUBLIC` execute grant. Add explicit grants alongside RLS policies for any new browser-facing object. BreathFlow's direct client is the only current browser consumer and has grants on `profiles`, `sessions`, and `user_state` only.
