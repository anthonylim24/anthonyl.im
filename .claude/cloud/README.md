# Claude Code cloud kit

Mirror of `.codex/` for the Claude Code cloud environment. Everything here is
a thin shell on top of `.codex/lib.sh` plus the one thing Codex doesn't
need: Playwright + Chromium so end-to-end tests can run.

## Scripts

| Script | Purpose |
|---|---|
| `setup.sh` | One-shot bootstrap. Runs `.codex/setup.sh` (Bun, Node, deps in **both** root AND `frontend/`, env stubs) then installs Playwright Chromium. Idempotent — safe to re-run. |
| `verify.sh` | Exec wrapper around `.codex/check.sh` — TS pre-flight + server tests (including the `appLoad` module-load smoke) + frontend typecheck. Matches the **local/cloud** verify gate. GitHub `pr-gate` is stricter (also frontend build, vitest, and this cloud-setup job). Lint is intentionally NOT in either gate (pre-existing debt); run it separately when fixing that. |
| `dev.sh` | Boots Hono :3000 and Vite :5173. Exec wrapper around `.codex/dev.sh`. |
| `e2e.sh` | Runs Playwright against a live full stack. Playwright's `webServer` config owns the lifecycle — no manual server orchestration. |
| `cloud-setup.test.sh` | Invariant lint for the scripts above. |

## Ordering invariant

**Setup must complete before any build/verify command.** The recent cloud
failure was a `bun run build` invocation that ran before frontend deps were
installed; `tsc -b` then resolved an older TypeScript from the root tree.

If you see any of these symptoms, run `bash .claude/cloud/setup.sh` first:

- `error TS2307: Cannot find module 'vite'`
- `error TS2307: Cannot find module '@vitejs/plugin-react'`
- `[codex-deps] missing frontend dependency: …`
- `[codex-deps] ERROR: frontend TypeScript reports "Version 5.x" but ~7.0.2 (>=7.0.2 <7.1.0) is expected`

## Why mirror, not fork

`.codex/lib.sh` is the single source of truth for the registry/install/verify
dance. Both `.codex/*` and `.claude/cloud/*` source it. If you find yourself
copying logic between the two trees, push it down into `lib.sh` instead.

## Configuring the Claude Code cloud environment

Point the environment's:
- **Setup command** → `bash .claude/cloud/setup.sh`
- **Verify/lint command** → `bash .claude/cloud/verify.sh`

E2E (`e2e.sh`) is opt-in — heavyweight, downloads a browser, runs a live
stack. Not part of every loop.

## What the gate catches (and what it misses)

`verify.sh` runs (in order):

1. **Dependency auto-repair** — if `frontend/node_modules` is missing or
   partial, `ensure_dependencies` re-runs `bun install` in both roots and
   exits with an actionable error if that still doesn't recover.
2. **Frontend TypeScript pre-flight** — `frontend/node_modules/typescript7/bin/tsc --version`
   must report `Version 7.0.x` with `x >= 2` (`~7.0.2`, i.e. `>=7.0.2 <7.1.0`)
   so `tsc -b` matches the build's expectations. The `typescript` package
   stays on 6.0.x for `typescript-eslint` until that stack supports TS 7.1.
3. **Server tests** (`bun test --parallel --bail server/src`) — includes
   `appLoad.test.ts`, a module-load smoke test that imports `server/app.ts`
   and evaluates the full route/worker dependency graph. This catches
   missing/renamed-export regressions that every other test mocks past
   (root cause of the May 2026 PM2 startup crash).
4. **Frontend typecheck** (`tsc -b --noEmit`) — same as the GitHub Actions
   deploy job.

It will catch:

- TypeScript errors anywhere in `frontend/` or `server/` (including type
  drift in test fixtures — see "Type-fixture invariant" in `AGENTS.md`).
- Server logic regressions covered by the mocked test suite.
- Missing-export regressions that previously only surfaced at PM2 start-up.
- Frontend dep-tree drift that previously only surfaced as a `tsc` build
  failure on the cloud agent's first build.

It will **not** catch:

- ESLint violations (`bun run lint`) — pre-existing failures on main.
- Frontend unit test regressions (`bun run test:run`) — those run in GitHub
  `pr-frontend-tests-1` and `-2` (part of `pr-gate`) but are kept out of the cloud
  verify loop for speed. Run them locally before merging frontend changes.
- Runtime errors visible only in the browser (use `e2e.sh` for those).

See [`docs/ci-cd.md`](../../docs/ci-cd.md) for the full CI/CD agent memory.

**Before merging from the cloud sandbox: re-run `verify.sh` after every
non-trivial edit.** A red gate means the PR is not safe to merge — do not
push past it. Recent example: PR #396 added new required fields to a
shared type without updating a test fixture; the cloud agent merged
anyway and broke main's typecheck.
