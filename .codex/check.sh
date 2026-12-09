#!/usr/bin/env bash
# The local and cloud verify gate: server typecheck and tests, then the
# frontend typecheck. GitHub's pr-gate runs more (frontend lint, build, vitest).
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=.codex/lib.sh
source "$ROOT_DIR/.codex/lib.sh"

use_pinned_node
export IG_WORKER_ENABLED="${IG_WORKER_ENABLED:-false}"
require_bun

echo "[codex-check] bun $(bun --version)"
if command -v node >/dev/null 2>&1; then
  echo "[codex-check] node $(node --version)"
fi

ensure_dependencies

# Pre-flight: confirm the frontend's pinned TypeScript is what `tsc -b`
# will actually run. Catches the cloud failure mode where root install
# happened but frontend install didn't, so `tsc` silently fell back to
# an older TypeScript from the root tree.
verify_frontend_typescript

cd "$ROOT_DIR"
echo "[codex-check] running server typecheck (tsconfig.server.json)"
bun run typecheck:server

echo "[codex-check] running server tests (includes appLoad module-load smoke)"
# --parallel (Bun 1.4+) runs test files across worker processes; older Bun
# in a stale cloud image runs them in one process, just slower.
parallel_flag=()
if bun test --help 2>&1 | grep -q -- '--parallel'; then
  parallel_flag=(--parallel)
fi
bun test ${parallel_flag[@]+"${parallel_flag[@]}"} --bail server/src

cd "$ROOT_DIR/frontend"
echo "[codex-check] running frontend typecheck (tsc -b --noEmit)"
bun run typecheck

echo "[codex-check] checks passed"
