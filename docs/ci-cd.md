# CI/CD system (agent memory)

> Canonical reference for future agents touching workflows, gates, deploy, or Dependabot.
> Last upgraded: 2026-08-12 (remote PR previews + pr-gate registers immediately so merge UIs wait).

## Architecture (one glance)

```
PR → .github/workflows/pr.yml
        ├─ pr-server-tests          bun run typecheck:server, then bun test --parallel --bail server/src  (incl. appLoad smoke)
        ├─ pr-frontend-lint         eslint . (zero errors; warnings allowed)
        ├─ pr-frontend-build        tsc -b && vite build (stub .env)
        ├─ pr-frontend-tests-1..4   vitest run --shard=N/4
        ├─ pr-cloud-setup           .codex/setup.sh → check.sh + invariant lints
        └─ pr-gate (aggregate)      ← starts immediately; ONLY required context

PR → Railway PR environment          (Railway builds and deploys it; nothing in Actions does)
        ├─ temporary environment forked from `preview`, the PR's image, development Clerk instance
        ├─ address anthonylim-anthonylim-pr-<n>.up.railway.app; Railway records a GitHub deployment on the head commit
        └─ deleted on merge or close

PR → .github/workflows/preview.yml   (NOT a merge gate; a check, not a deploy)
        ├─ bun scripts/wait-for-preview.ts (the base branch's copy) until /health reports the head commit
        └─ fail if the preview reports a production Clerk key, a page shell is not 200, or noindex is missing

push to main → .github/workflows/main.yml   (server typecheck + tests; the run Railway's Wait for CI holds a deploy for)

merge to main → Railway (no workflow pushes to it; docs/railway.md#deploys)
        ├─ waits for every Actions run on the commit ("Wait for CI"); one failure skips the deployment
        ├─ builds the Dockerfile, only for a push that changes the image's sources (watch patterns)
        ├─ goes live once /health answers; until then the previous deployment serves
        └─ reports a deployment status → .github/workflows/railway-verify.yml
              ├─ deploy/smoke.sh against https://anthonyl.im, once /health reports the deployed commit
              ├─ on failure: deploy/railway-rollback.sh (needs the RAILWAY_TOKEN secret), then the check again
              └─ a `deploy` issue for a failed check or a failed deployment; closed by the next good deploy of main
```


`pr.yml` also triggers on `merge_group` (merge queue).

`pr-cloud-setup` runs both `.codex/cloud-setup.test.sh` and `.claude/cloud/cloud-setup.test.sh`. It restores only the Bun package tarball cache (restore-only, same key `setup-ci` saves); `node_modules` stays uncached so `.codex/setup.sh` still links both trees from scratch. On a PR that changes none of the bootstrap's inputs (`.codex/`, `.claude/`, package manifests and lockfiles, tsconfigs, `.bun-version`, `.nvmrc`, `pr.yml`, `.github/actions/`) it runs only the invariant lints.

Branch protection config: `.github/branch-protection.json` (`contexts` + GitHub Actions `checks`: `pr-gate`, `enforce_admins: true`).

`pr-gate` **must not** use `needs:`. A `needs:` aggregate is not registered as a check-run until every sibling finishes, so Cursor / `gh pr checks` see a green rollup and squash-merge fails with "required status checks have not completed yet". The job polls siblings instead, and also posts a commit status on the PR head SHA so the combined Statuses API is not stuck `pending` with zero contexts.

## Shared setup action

`.github/actions/setup-ci` — Bun install + caches for:

- `~/.bun/install/cache` (package tarballs)
- `node_modules` / `frontend/node_modules` (keyed on the matching `bun.lock`)

Inputs: `install-root`, `install-frontend` (`"true"` / `"false"`).

Always use `--frozen-lockfile` in CI. Never `bun install` without it on the runner.

## Workflow hygiene

- **Every `uses:` is pinned to a full commit SHA** with the release as a trailing comment (`actions/checkout@<sha> # v7.0.1`). A moved tag must not change what runs. Dependabot's `github-actions` entry bumps the SHA and the comment together; pin new actions the same way (`gh api repos/<owner>/<repo>/git/ref/tags/<tag>`, then `git/tags/<sha>` for an annotated tag).
- **No `${{ secrets.* }}` / `${{ vars.* }}` inside `run:` text.** Pass them through the step's `env:` and quote the shell variable.
- **Dependabot auto-merge** keys on the PR author (`pull_request.user.login == 'dependabot[bot]'`) and a same-repo head, not `github.actor`, and only approves when `fetch-metadata` reports a non-empty, non-major `update-type`. It runs on `pull_request`: GitHub blocks `pull_request_target` on public repositories by default since 2026-12-02. A Dependabot-triggered run sees only Dependabot secrets (Settings → Secrets and variables → Dependabot); the workflow needs none.
- **Dependabot merges run main's gate through a dispatch, with no stored token.** Auto-merge merges as `GITHUB_TOKEN`, and a merge made with that token starts no push workflow. `workflow_dispatch` is the one event that token may start, so the `main-gate` job in `dependabot-auto-merge.yml` waits for the bot's merge and dispatches `main.yml` on `main`.

## Lockfiles (critical)

| Format | Status |
|--------|--------|
| `bun.lock` (text) | **Required.** Committed at repo root and `frontend/`. |
| `bun.lockb` (binary) | **Forbidden.** Dependabot cannot update it; caused mass CI reds. |

`bunfig.toml` + `frontend/bunfig.toml` set `install.saveTextLockfile = true` so local installs keep the text format.

Dependabot uses `package-ecosystem: "bun"` (not `npm`) for `/` and `/frontend`.

## Local / cloud verify gate

| Entry | What it runs |
|-------|----------------|
| `.codex/check.sh` / `bun run codex:check` | ensure deps → TS pre-flight → server typecheck → server tests → frontend typecheck |
| `.claude/cloud/verify.sh` | exec wrapper around `.codex/check.sh` |

This is the **minimum** agents must pass before merging. The full GitHub `pr-gate` is stricter (also lint + build + vitest + cloud setup smoke). After frontend edits also run:

```bash
cd frontend && bun run lint && bun run build && bun run test:run
```

**Server typecheck.** `tsconfig.server.json` (root) extends `tsconfig.json`, adds `types: ["bun"]`, includes `server/**/*.ts`, `index.ts` and `deploy/**/*.ts` and excludes tests. Bun runs TypeScript without checking it, so before this a call to a removed variable shipped (`dayPlacesCache` in `igPlaces/wire.ts`). Run it with `bun run typecheck:server`.

**Lint.** `pr-frontend-lint` fails on any ESLint error (warnings pass). Fix the code; where a rule is genuinely wrong for one spot, a single-line `// eslint-disable-next-line <rule> -- <reason>`. No file- or config-wide disables.

## Deploy invariants (do not break)

1. **`main.yml` runs on every push to `main`.** Railway's Wait for CI holds a deployment until the commit's workflows finish; its length is added to every deploy, so keep it short.
2. **PR previews are not a merge gate** — `.github/workflows/preview.yml` must stay out of `pr-gate`. Details: [`pr-previews.md`](pr-previews.md).
3. **No `VITE_DEV_BEARER` or `IG_DEV_BEARER` on Railway** — production must not bypass Clerk.

Everything else about a deploy (gates, smoke, rollback, old bundles): [`railway.md`](railway.md#deploys).

When changing CI/CD:

1. Keep `pr-gate` as the sole required status check name (or update `.github/branch-protection.json` + re-apply via `gh api`). Do not give `pr-gate` a `needs:` list.
2. Update this file + the CI/CD sections in `AGENTS.md` + `deploy/README.md`.
3. Prefer extending `.github/actions/setup-ci` over copy-pasting cache/install steps.
4. Never remove `appLoad.test.ts` or `verify_frontend_typescript` without a replacement.
6. Keep PR previews out of `pr-gate`. Update `docs/pr-previews.md` when changing preview URLs or trust rules.
