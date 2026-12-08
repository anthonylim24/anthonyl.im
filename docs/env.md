# Environment variables

Source of truth: `server/src/config.ts` (server) and `frontend/.env.example` (frontend). Read outside `config.ts`: `JEV_API_KEY` (`server/src/lim/jev.ts`), `GEMINI_MODEL` and `IG_GEMINI_MODEL` (`server/src/igPlaces/gemini.ts`; the Instagram import's model, default `gemini-4-hydrogen`, steps back to `GEMINI_MODEL` on a refused request), `REUSE_PORT` (`index.ts`), `RATE_LIMITS` (`server/src/middleware/rateLimit.ts`), `CLERK_AGENT_USER_ID` / `CLERK_AGENT_USER_EMAIL` (`server/src/agentTasks.ts`). `RAILWAY_*` are set by Railway, never by hand; any environment name other than `production` marks a preview (`server/src/railwayEnv.ts`). Railway's variables: [`railway.md`](railway.md#variables). What the droplet's `~/.env` and the `FRONTEND_ENV` secret hold: [`deploy/README.md`](../deploy/README.md).

`CLERK_SECRET_KEY` also needs the production Clerk instance set up to match:
- The instance's domain must have the same proxy URL as `CLERK_PROXY_URL`.
- `paths.sign_in` / `paths.sign_up` must stay `/sign-in` / `/sign-up`. Google sign-in finishes at `/sign-in#/sso-callback`, and the sign-in modal takes that base from the instance's display config, not from `ClerkProvider`'s `signInUrl`; any other path falls back to the `accounts.` Account Portal, which some networks block.
