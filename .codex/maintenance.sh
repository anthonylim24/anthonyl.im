#!/usr/bin/env bash
# Codex runs this when it resumes a cached container on a newer branch:
# reinstall both dependency trees from their lockfiles.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=.codex/lib.sh
source "$ROOT_DIR/.codex/lib.sh"

use_pinned_node install

if ! command -v bun >/dev/null 2>&1; then
  echo "[codex-maintenance] Bun is missing; running full setup"
  exec "$ROOT_DIR/.codex/setup.sh"
fi

seed_env_files
install_dependency_roots

echo "[codex-maintenance] ready"
