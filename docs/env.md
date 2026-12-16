# Environment variables

Source of truth: `server/src/config.ts` (server) and `frontend/.env.example` (frontend). Read outside `config.ts`: `GEMINI_MODEL` and `IG_GEMINI_MODEL` (`server/src/igPlaces/gemini.ts`; the Instagram import's model, default `gemini-4-hydrogen`, steps back to `GEMINI_MODEL` on a refused request), `RATE_LIMITS` (`server/src/middleware/rateLimit.ts`), `CLOUDFLARE_ORIGIN_SECRET` (`server/src/clientAddress.ts`; [`railway.md`](railway.md#variables)), `CLERK_AGENT_USER_ID` / `CLERK_AGENT_USER_EMAIL` (`server/src/agentTasks.ts`). `SENTRY_DSN` (`server/src/sentry.ts`) and the build-time `VITE_SENTRY_DSN` (`frontend/src/lib/sentry.ts`) turn Sentry on, each for its own half; unset, that half's SDK is never loaded; the build-time `SENTRY_AUTH_TOKEN` (`frontend/vite.config.ts`) uploads source maps, and the build names its Sentry release from `RAILWAY_GIT_COMMIT_SHA` or `GITHUB_SHA`, whichever the builder set ([`observability.md`](observability.md#sentry)). `VITE_POSTHOG_KEY` turns PostHog on in the browser (`frontend/src/lib/analytics.ts`) and, read at runtime, Lim's LLM analytics on the server (`server/src/posthogCapture.ts`) ([`observability.md`](observability.md#posthog)). `RAILWAY_*` are set by Railway, never by hand; any environment name other than `production` marks a preview (`server/src/railwayEnv.ts`). Railway's variables: [`railway.md`](railway.md#variables).

`CLERK_SECRET_KEY` also needs the production Clerk instance set up to match:
- The instance's domain must have the same proxy URL as `CLERK_PROXY_URL`.
- `paths.sign_in` / `paths.sign_up` must stay `/sign-in` / `/sign-up`. Google sign-in finishes at `/sign-in#/sso-callback`, and the sign-in modal takes that base from the instance's display config, not from `ClerkProvider`'s `signInUrl`; any other path falls back to the `accounts.` Account Portal, which some networks block.

### Trips AI

The server uses `GEMINI_API_KEY` for Gemini Decision 2 in Lim, wishlist day suggestions and Instagram place categorization. The Decisions API uses the pinned `gemini-decision-2` model independently of `GEMINI_MODEL`. The day picker ranks up to 21 eligible days in one request, pairs up to three picks with local reasons and distances, and uses nearby days if the request fails. Run `bun scripts/eval-trip-decisions.ts` for a live comparison against labeled synthetic examples.

With `GEMINI_API_KEY`, eligible single-day drafts first try Maps grounding with `gemini-4-hydrogen` at low effort. An unusable result falls back to the normal planner within the request budget. Setting `GEMINI_MODEL` or passing an explicit planner model disables that first attempt. The opt-in photo landmark lookup also requires `GEMINI_API_KEY`.

### Orbit travel tools

`GOOGLE_MAPS_API_KEY` with Routes enabled powers optional route checks. Regular opening hours use the existing place details service. When a provider is unavailable, Orbit labels estimates and links out for directions. Durable Together votes, travel style and private journal copies use the Trips Supabase connection. Local memory mode lasts only for the server process.

Run `bun scripts/verify-trip-routes.ts --live` from the root to make two billable Google Routes requests for Grand Central to Union Square. It uses the same walking and transit adapters as Trips and fails if either response is unusable.

For optional Gmail sync, enable Gmail API in a dedicated Google Cloud project. Configure the OAuth consent screen and create a Web client. Register each exact JavaScript origin, including scheme and any port, without a path. Use test users on previews. Put the **public client ID only** in `VITE_GOOGLE_INBOX_CLIENT_ID` and rebuild. Complete Google's [restricted scope verification](https://developers.google.com/workspace/gmail/api/auth/scopes) and any required assessment before public rollout. Keep this project separate from Clerk because revocation can affect other grants in the same project. No client secret or offline refresh token is used. Without the ID the Gmail control stays hidden and local imports still work.

Set `AVIATIONSTACK_API_KEY` only in the server environment with access to the [real-time flights endpoint](https://aviationstack.com/documentation). Budget one upstream lookup per visible tracked flight every two minutes. Identical lookups share a 90-second cache. Without the key, Wallet still offers a flight status search. GPS history needs HTTPS or localhost, geolocation permission and IndexedDB, with no external provider key.
