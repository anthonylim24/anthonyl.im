# PR previews

Every same-repo pull request gets a **preview of the whole app** (site and API) so a phone, a browser or a cloud agent can review it without merging and without a laptop dev server. Railway builds it: a temporary [PR environment](https://docs.railway.com/environments#pr-environments) running the pull request's image on an address of its own.

```
https://anthonylim-anthonylim-pr-<n>.up.railway.app
```

Railway names the environment `anthonyl.im-pr-<n>` and builds the host from the service and environment names (`previewHostForPr`, `server/src/railwayPreview.ts`; renaming the Railway service changes it). Railway also puts the address in its comment on the pull request (the "Web" link), and records a GitHub deployment for that environment on the head commit, whose links go to Railway's dashboard, not to the app. `scripts/wait-for-preview.ts` waits for that deployment, then for `/health` at the address to say it is a preview serving the commit. Get the address from the script, not by typing it.

| App | Path |
| --- | --- |
| Lim | `/` |
| Lab | `/lab` |
| BreathFlow | `/breathwork` |
| Trips | `/trips` |

Paths are the production paths. The preview is the app at the root of its own origin, built by the same `Dockerfile` as production.

## What it is (and is not)

- **Is** the pull request's own image: its frontend, its server, its dependencies. A PR that adds a server package previews with it.
- **Is** on its own origin. No production cookie exists there, so code from a pull request cannot read a real session.
- **Signs in with the development Clerk instance** (`pk_test_…` / `sk_test_…`). A production Clerk key only works on `anthonyl.im`; a development key works on any host. Reviewers sign in with a development-instance account, not their production one.
- **Never runs the background jobs.** In any Railway environment not named `production`, `server/src/config.ts` turns the Instagram worker and the review sweep off whatever the variables say (`isPreviewEnvironment`, `server/src/railwayEnv.ts`). A preview's code must not claim rows from the shared queues.
- **Never verifies production sign-ins.** The same check drops a production `CLERK_SECRET_KEY` (`clerkSecretFor`): Clerk-gated routes then answer 401 until the environment has the development key. `/health` there reports `"preview": true` and `"clerk": "development" | "off"`.
- **Is not isolated from production data.** It talks to the production Supabase project, as a development-instance user. Those user ids differ from production's, so a preview user sees none of the real trips, but what it writes lands in the production database. BreathFlow cloud sync does not work in a preview unless the development Clerk instance is added to Supabase's third-party auth.
- **Is not a merge gate.** `.github/workflows/preview.yml` is independent of `pr-gate`.
- **Is not indexed.** Every response carries `X-Robots-Tag: noindex, nofollow`.
- **Forks and Dependabot get none.** Railway deploys only pull requests from project members, and "Bot PR Environments" stays off.

## Agent workflow (screenshots)

1. After opening or pushing the PR, wait for the preview and read its address:

   ```bash
   bun scripts/wait-for-preview.ts --pr <n> --sha <head-sha>
   ```

   It prints `{ "pr", "url", "commit", "clerk" }` once `GET <url>/health` reports the head commit. The default timeout is **15 minutes**: each push builds the whole image. It reads GitHub, so a `GH_TOKEN` or a signed-in `gh` avoids the anonymous rate limit.

2. Public routes (`/`, `/lab`, `/breathwork`) need nothing more. Screenshot `<url><path>`.

3. For Clerk-gated routes (`/trips` and every trip under it), apply a screenshot-user session **before** screenshotting:

   ```bash
   CLERK_SECRET_KEY=<development instance key> bun scripts/clerk-agent-login.ts --pr <n> --path /trips
   ```

   The helper finds the preview the same way, mints a Clerk Agent Task and a Testing Token on the development instance, and applies them in the running Chrome. **Do not paste a ticket URL** into Chrome MCP or Playwright: one-time JWTs get corrupted when retyped, and a browser without `__clerk_testing_token` hits Clerk bot detection.

   - The key must be the development instance's (`sk_test_…`). The screenshot user defaults to that instance's dedicated user (`DEV_CLERK_AGENT_USER_ID`); `CLERK_AGENT_USER_ID` / `_EMAIL` override it.
   - It is the only way in. The helper never sends `AGENT_LOGIN_SECRET` or a GitHub token to a preview, because a preview runs a pull request's code.
   - It re-execs from a fetched `origin/main` worktree before reading any credential. Do not skip that (no `--skip-main-check`) on a PR worktree.
   - A session belongs to one preview's host. Another PR needs its own login.

4. Upload images via `gh api` and link them from the PR body. Local file paths do not render in GitHub.

5. If there is no preview (a fork or Dependabot PR, Railway down, a failed build), fall back to a local `cd frontend && bun run dev` with `VITE_DEV_BEARER` (see `deploy/README.md`) and note that in the PR.

`clerk-agent-login.ts --redirect <url>` still signs in to production or localhost with the production instance (`CLERK_SECRET_KEY`, `AGENT_LOGIN_SECRET` or a `gh` token, as before). Do not sign the screenshot user in to production `/trips` for screenshots.

## How it is built

```
PR opened / pushed (same repo, a project member)
  → Railway forks a temporary environment from `preview`
      ├─ docker build of the PR's commit (Dockerfile; VITE_* from the environment's variables)
      ├─ deploy, healthcheck on /health
      ├─ generated *.up.railway.app domain
      └─ comment on the PR with the address + GitHub deployment `positive-expression / anthonyl.im-pr-<n>`
  → .github/workflows/preview.yml (a check, not a deploy)
      ├─ bun scripts/wait-for-preview.ts (the base branch's copy)
      └─ fails if the preview reports a production Clerk key, a page shell is not 200, or noindex is missing
PR merged / closed
  → Railway deletes the environment
```

`preview` is a persistent Railway environment that exists only to be forked. It holds what makes a preview different from production:

| Variable in `preview` | Value |
| --- | --- |
| `CLERK_SECRET_KEY` | The development instance's secret key |
| `VITE_CLERK_PUBLISHABLE_KEY` | The development instance's publishable key |
| `VITE_CLERK_PROXY_URL` | Unset. The `/__clerk` proxy is production's |
| `VITE_ENABLE_SERVICE_WORKER` | `false`, so a reviewer always sees the latest push |
| `IG_WORKER_ENABLED`, `TRIPS_REVIEW_WORKER` | `false` (the server forces this too) |
| Everything else | Copied from production |

Its service has a Railway-provided domain (PR environments only get one when their base does) and app sleeping on, so an idle preview costs close to nothing.

Project settings (Settings, Environments): **PR Environments on**, base environment **`preview`**, **Bot PR Environments off**. "Wait for CI" must stay off for `preview`: the workflow above waits for the deployment, so each would wait for the other.

## Security / trust

- Previews are off the production origin and on another Clerk instance. Nothing a pull request's code can reach in a browser belongs to a real user.
- The server side is not sandboxed: a preview holds the `preview` environment's variables, which include the production Supabase service key and the AI provider keys. That is why previews are for project members' same-repo pull requests only. Do not enable Bot PR Environments or add fork previews without giving `preview` credentials of its own.
- No `VITE_DEV_BEARER` / `IG_DEV_BEARER` in any Railway environment.
- The login helper reads credentials only from an `origin/main` checkout and sends the development Clerk key only to Clerk.
- `preview.yml` runs the base branch's copy of the wait script, never the pull request's, since the job holds a GitHub token.

## Files

| Path | Role |
| --- | --- |
| `.github/workflows/preview.yml` | Checks Railway's deployment of the PR; not a gate |
| `server/src/railwayEnv.ts` | `isPreviewEnvironment`, `clerkSecretFor`, the host Railway reports |
| `server/src/railwayPreview.ts` | Finds a PR's preview address through GitHub and waits for a commit |
| `scripts/wait-for-preview.ts` | CLI over it |
| `scripts/clerk-agent-login.ts` | Applies a Clerk screenshot-user session (do not paste tickets) |
| `server/src/agentTasks.ts`, `agentLogin.ts` | Agent Task minting, redirect allowlist, cookie checks |
| `server/src/routes/agentSession.ts` | `POST /api/agent/session` (production; secret, collaborator push/admin, or installation token) |
| `Dockerfile`, `.railway/railway.ts`, [`railway.md`](railway.md) | The image and the production service |

`frontend/src/lib/apiBase.ts` and `routerBasename.ts` still honour `VITE_API_BASE` / `VITE_BASE`, which nothing sets any more; the production service worker still bypasses `/preview/`. Both are left over from the droplet previews (`anthonyl.im/preview/pr/<n>/`, retired December 2026) and can go in a later cleanup.
