# Claude Code cloud kit

Wrappers around `.codex/`, plus Playwright for end-to-end tests. Each script's header says what it runs.

## Ordering invariant

Run setup before any build or verify command. Skipping it shows up as:

- `error TS2307: Cannot find module 'vite'`
- `error TS2307: Cannot find module '@vitejs/plugin-react'`

## Why mirror, not fork

`.codex/lib.sh` holds the logic both kits share. If you find yourself copying logic between `.codex/` and `.claude/cloud/`, push it down into `lib.sh` instead.

## Configuring the Claude Code cloud environment

Point the environment's:
- **Setup command** → `bash .claude/cloud/setup.sh`
- **Verify/lint command** → `bash .claude/cloud/verify.sh`

E2E (`e2e.sh`) is opt-in: heavyweight, downloads a browser, runs a live stack. Not part of every loop.

## What the gate catches (and what it misses)

`verify.sh` misses:

- Frontend lint and unit tests (`bun run lint`, `bun run test:run`). `pr-gate` runs them, but they stay out of the cloud loop for speed: run them locally before merging frontend changes.
- Runtime errors visible only in the browser: use `e2e.sh`.

Full CI/CD agent memory: [`docs/ci-cd.md`](../../docs/ci-cd.md).

**Before merging from the cloud sandbox, re-run `verify.sh` after every non-trivial edit.** A red gate means the PR is not safe to merge. PR #396 added required fields to a shared type without updating a test fixture, merged anyway, and broke main's typecheck.
