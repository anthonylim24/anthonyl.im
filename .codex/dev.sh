#!/usr/bin/env bash
# Boots the API (:3000, `bun dev`) and Vite (:5173) together; stops both when
# either exits.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=.codex/lib.sh
source "$ROOT_DIR/.codex/lib.sh"

use_pinned_node
export_dev_env
require_bun
seed_env_files
ensure_dependencies

pids=()

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do
    if kill -0 "$pid" >/dev/null 2>&1; then
      kill "$pid" >/dev/null 2>&1 || true
    fi
  done
  exit "$exit_code"
}

trap cleanup EXIT INT TERM

echo "[codex-dev] starting root server at http://localhost:${PORT}"
(
  cd "$ROOT_DIR"
  bun dev
) &
pids+=("$!")

echo "[codex-dev] starting frontend Vite server at http://localhost:5173"
(
  cd "$ROOT_DIR/frontend"
  bun run dev -- --host 0.0.0.0
) &
pids+=("$!")

while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" >/dev/null 2>&1; then
      wait "$pid"
      exit "$?"
    fi
  done
  sleep 1
done
