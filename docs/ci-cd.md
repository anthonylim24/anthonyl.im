# CI/CD system (agent memory)

> Canonical reference for future agents touching workflows, gates, deploy, or Dependabot.

## Architecture (one glance)

What each workflow runs, and why, is in its header: `.github/workflows/pr.yml` (`pr-gate`, the one check branch protection requires: `.github/branch-protection.json`), `.github/workflows/preview.yml`, `.github/workflows/deploy.yml`, `.github/workflows/railway-verify.yml`, `.github/workflows/dependabot-auto-merge.yml`.

Railway deploys `main` by itself (no workflow pushes to it) and builds every PR preview; its gates, check and rollback are in [`railway.md`](railway.md#deploys). The droplet deploy below still runs as the fallback during the cutover.

## Workflow hygiene

- **Pin every `uses:` to a full commit SHA**, release as a trailing comment (`actions/checkout@<sha> # v7.0.1`). The appleboy SSH/SCP actions receive the droplet key, so a moved tag must not change what runs. Pin a new action the same way: `gh api repos/<owner>/<repo>/git/ref/tags/<tag>`, then `git/tags/<sha>` for an annotated tag.
- **No `${{ secrets.* }}` / `${{ vars.* }}` inside `run:` text.** Pass them through the step's `env:` and quote the shell variable.
- **`--frozen-lockfile` on every `bun install`**, on the runner and on the droplet.
- **Keep `.github/workflows/preview.yml` out of `pr-gate`.** It only checks the preview Railway built.
- **"Wait for CI" stays off on Railway's `preview` environment**: Railway would wait for the preview check while the check waits for Railway, and no preview would ever build.
- A Dependabot merge deploys through `workflow_dispatch`, which ignores `paths-ignore`: a bot merge that changes only workflow files still restarts production once.

## Local / cloud verify gate

`.codex/check.sh` (wrapped by `.claude/cloud/verify.sh`) is the minimum to pass before merging. After frontend edits also run:

```bash
cd frontend && bun run lint && bun run build && bun run test:run
```

ESLint stays out of `check.sh` for speed; `pr-gate` still blocks on it. A one-off lint exception is a single-line `// eslint-disable-next-line <rule> -- <reason>`, never a file- or config-wide disable.

Bun runs TypeScript without checking it: before `bun run typecheck:server`, a call to a removed variable shipped (`dayPlacesCache` in `igPlaces/wire.ts`).

## Deploy invariants (do not break)

- The `.env` is loaded by Bun from the release; never switch the unit to `EnvironmentFile=` (`deploy/systemd/anthonyl.im.service` says why).
- Do not assume `apt` works on the droplet: tool installs stay non-fatal, with static-binary fallbacks.
- When the stage step's disk preflight fails, clear old PM2 logs (`~/.pm2/logs`, unused since the move to systemd) or worker files by hand; the deploy never deletes logs or live data. journald caps itself at 100 MB (`/etc/systemd/journald.conf.d/size.conf`, on the droplet only).

Restart, rollback and the droplet runbook: [`deploy/README.md`](../deploy/README.md#rollback).

## Editing checklist

1. Update this file, [`deploy/README.md`](../deploy/README.md) and any CI/CD summary in `AGENTS.md`.
2. Prefer extending `.github/actions/setup-ci` over copying cache or install steps.
3. Update [`docs/pr-previews.md`](pr-previews.md) when changing preview URLs or trust rules.
