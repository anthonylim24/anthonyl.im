#!/usr/bin/env bash
# Run Playwright E2E against a live full stack.
#
# Playwright's `webServer` config owns the lifecycle of both the Hono
# backend and the Vite frontend — see frontend/playwright.config.ts.
# That keeps the run hermetic: no orphaned dev servers, no port leaks,
# and Playwright knows to wait until the URLs are healthy before
# starting the suite.
#
# Args are forwarded to `playwright test`, so:
#   bash .claude/cloud/e2e.sh                  # full suite
#   bash .claude/cloud/e2e.sh --ui             # local debug UI
#   bash .claude/cloud/e2e.sh smoke.spec.ts    # one file

set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../../.codex/lib.sh
source "$ROOT_DIR/.codex/lib.sh"

# The same stub env as .codex/dev.sh, so the spawned backend doesn't trip on
# missing variables.
export_dev_env
require_bun
ensure_dependencies

cd "$ROOT_DIR/frontend"

if ! bunx playwright --version >/dev/null 2>&1; then
  echo "[claude-e2e] ERROR: Playwright is not installed. Run .claude/cloud/setup.sh first." >&2
  exit 1
fi

# `bunx playwright install --dry-run` exits 0 only when browsers are present.
if ! bunx playwright install chromium --dry-run >/dev/null 2>&1; then
  echo "[claude-e2e] Chromium not downloaded — running install"
  bunx playwright install chromium
fi

echo "[claude-e2e] running Playwright suite"
bunx playwright test "$@"
