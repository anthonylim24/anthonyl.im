# Remote PR previews

Each same-repo PR's preview lives at `https://anthonyl.im/preview/pr/<n>/` (index of published previews: `https://anthonyl.im/preview/`).

## Agent workflow (screenshots)

1. Wait for the preview:

   ```bash
   bun scripts/wait-for-preview.ts --pr <n> --sha <head-sha>
   ```

2. For Clerk-gated routes (`/trips` and every page under it), sign the agent Chrome in once. Read the helper's header first: it lists the auth order and what not to do.

   ```bash
   bun scripts/clerk-agent-login.ts --pr <n> --path /trips
   ```

3. Screenshot public routes (`/`, `/breathwork`) with `?hidePreviewChrome=1` so the PR badge is not in the frame.

4. Upload images with `gh api` and link them from the PR body. Local file paths do not render on GitHub.

5. If the preview is not live (serving code not on production, droplet down, a fork or Dependabot PR), fall back to a local `cd frontend && bun run dev` with `VITE_DEV_BEARER` (see [`deploy/README.md`](../deploy/README.md)) and say so in the PR.

The screenshot user is not a personal login. It sees only the trips it owns or joined, so make one in the preview when a screenshot needs a trip page; those trips live in production storage, so do not treat the user as write-isolated. Never sign in to production `/trips` for screenshots.

## How it is published

Build, publish, proxy and pruning: `.github/workflows/preview.yml`, `deploy/publish-preview.sh`, `server/src/preview.ts`. The preview API sidecar runs on production's `node_modules`, so a PR that adds a server package cannot preview that import until the package is on `main`.

## Security / trust

Same-origin preview HTML can read production cookies, and previews share production's Clerk instance, so a personal production session on this origin is live in PR-controlled JS and the sidecar accepts it. That is why previews are same-repo only. Do not add fork-PR previews without moving them off `anthonyl.im`.
