# PR previews

Every same-repo pull request from a project member gets a preview of the whole app (site and API): a temporary Railway PR environment running the pull request's image on a generated `*.up.railway.app` address, at the production paths. Railway builds and deletes it; `.github/workflows/preview.yml` only checks the result and is not a merge gate. The workflow stops waiting when GitHub reports that the PR closed or its head changed. How a preview differs from production in code: `server/src/railwayEnv.ts`. Finding and waiting for one: `server/src/railwayPreview.ts`, which takes the address only from Railway's bot comment on the pull request.

## Choosing the preview

Railway can post two projects on the same pull request. The preview helper reads the PR author's GitHub account type and selects the matching project ID from Railway's comment. The account that pushed the latest commit can differ from the author.

- Human authors use `anthonyl.im` for development Clerk sign-in and the full API. The screenshot login helper reads only this project's address.
- Bot authors use `anthonyl-im-bot-previews`. Sign in with the same development Clerk account. Trips stores data in memory for the life of the preview process. Instagram imports are unavailable.

CI checks both projects for the exact commit, disabled background jobs and development Clerk sign-in. It checks the publishable key in the browser bundle and uses `/health/ready` to confirm the server can fetch and parse Clerk's signing keys. CI skips Dependabot PRs even when Railway builds them.

Both projects require the session's authorized party (`azp`) to match the HTTPS origin of the deployment's `RAILWAY_PUBLIC_DOMAIN`. Sign in separately on each preview. A preview without a public domain reports Clerk as off.

## Agent workflow (screenshots)

1. Wait for the preview and read its address from the script, never by typing it. Each push builds the whole image, so the default timeout is 15 minutes. If GitHub reports that the PR is closed (including after a merge), the script stops with an error rather than waiting for a preview Railway is tearing down.

   ```bash
   bun scripts/wait-for-preview.ts --pr <n> --sha <head-sha>
   ```

2. Public routes (`/`, `/lab`, `/littlebite`, `/breathwork`) need nothing more.

3. For Clerk-gated routes (`/trips` and every trip under it), use the sign-in form on isolated previews. On member previews you can also use the screenshot-user helper.

   ```bash
   CLERK_SECRET_KEY=<development instance key> bun scripts/clerk-agent-login.ts --pr <n> --path /trips
   ```

   Do not paste a ticket URL into a browser tool: one-time JWTs get corrupted when retyped, and a browser without the testing token hits Clerk's bot detection. A session belongs to one preview's host.

   `--pr` refuses to run unless `CLERK_SECRET_KEY` starts with `sk_test_`, and signs in only at the address Railway's bot posted on the pull request, never at a guessed `*.up.railway.app` name another Railway project could hold.

   Never run the helper inside a fork or any other checkout you do not trust, including to screenshot someone else's pull request: `bun` runs that checkout's `bunfig.toml` preload and loads its `.env` before the helper starts. Run it from your own clean `origin/main` checkout (it then re-runs itself from `~/.cache/anthonyl-im-agent-login/main` whenever the checkout is not a clean `origin/main`, before loading any other repository code), or run that pinned copy from its own directory: `cd ~/.cache/anthonyl-im-agent-login/main && bun scripts/clerk-agent-login.ts --pr <n> --path /trips`.

   If the pinned checkout has local edits or extra files, the helper leaves them in place and refuses to refresh it. Move them somewhere safe before retrying.

4. Upload images with `gh api` and link them from the PR body. Local file paths do not render on GitHub.

5. With no usable preview (a fork or a failed build), fall back to a local `cd frontend && bun run dev` with `VITE_DEV_BEARER` ([`deploy/README.md`](../deploy/README.md)) and say so in the PR.

Never sign the screenshot user in to production `/trips` for screenshots.

## Data access in the full preview

- **Not isolated from production data.** It talks to the production Supabase project as a development-instance user. Those user ids differ from production's, so a preview user sees no real trips, but what it writes lands in the production database. BreathFlow cloud sync does not work there unless the development Clerk instance is added to Supabase's third-party auth.
- **Not sandboxed on the server side.** It holds the `preview` environment's variables, which include the production Supabase service key and the AI provider keys. That is why previews are for project members' same-repo pull requests only. Do not turn on Bot PR Environments or add fork previews without giving `preview` credentials of its own.
- **Not signed in with production accounts.** Previews use the development Clerk instance (a production key only works on `anthonyl.im`), so no production cookie or session exists on a preview's origin.

## Railway settings the repo cannot hold

`preview` is a persistent Railway environment that exists only to be forked. It differs from production in: the development instance's `CLERK_SECRET_KEY` and `VITE_CLERK_PUBLISHABLE_KEY`, no `VITE_CLERK_PROXY_URL`, `VITE_ENABLE_SERVICE_WORKER=false`, and both background-job flags `false`. Its service needs a Railway-provided domain (a PR environment gets one only when its base has one) and has app sleeping on.

Both projects use PR Environments with base `preview`, a Railway-provided domain and "Wait for CI" off (the check waits for the deployment). Keep [Bot PR Environments](https://docs.railway.com/environments#bot-pr-environments) off on `anthonyl.im`.

Leave service watch paths empty. CI checks the latest commit of an eligible PR even when its last push touches only documentation. Filtering those pushes leaves the preview serving an older commit.

Enable bot PRs only on `anthonyl-im-bot-previews`. Its `bot-preview` service follows `main` with the repo Dockerfile, health check `/health` and app sleeping enabled. Railway can also build an isolated copy of member PRs here.

Set `VITE_CLERK_PUBLISHABLE_KEY` to the development instance's publishable key and `CLERK_PREVIEW_PUBLIC_VERIFICATION=true` in the isolated base. The API verifies sessions with the [instance's public signing keys](https://clerk.com/docs/guides/sessions/manual-jwt-verification). Leave server secrets and the Clerk proxy URL unset. Set `IG_WORKER_ENABLED`, `TRIPS_REVIEW_WORKER` and `VITE_ENABLE_SERVICE_WORKER` to `false`.
