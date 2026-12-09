#!/usr/bin/env bash
# Bootstraps a fresh container: Node (from .nvmrc, when nvm is there), Bun,
# the stub env files, and both dependency trees. Idempotent. Codex's setup
# script, and the first half of .claude/cloud/setup.sh.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASHRC="$HOME/.bashrc"

# shellcheck source=.codex/lib.sh
source "$ROOT_DIR/.codex/lib.sh"
BUN_BIN="$BUN_INSTALL/bin/bun"

append_once() {
  local line="$1"
  local file="$2"

  touch "$file"
  if ! grep -qxF "$line" "$file"; then
    printf '\n%s\n' "$line" >> "$file"
  fi
}

use_node_from_nvmrc() {
  if [ ! -f "$ROOT_DIR/.nvmrc" ]; then
    return 0
  fi

  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    append_once 'export NVM_DIR="$HOME/.nvm"' "$BASHRC"
    append_once '[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"' "$BASHRC"
    append_once 'if [ -f .nvmrc ] && command -v nvm >/dev/null 2>&1; then nvm use --silent >/dev/null 2>&1 || true; fi' "$BASHRC"
    use_pinned_node install
  else
    echo "[codex-setup] nvm not found; use the environment's settings to pin Node $(tr -d '[:space:]' < "$ROOT_DIR/.nvmrc")."
  fi
}

install_bun_if_needed() {
  append_once 'export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"' "$BASHRC"
  append_once 'export PATH="$BUN_INSTALL/bin:$PATH"' "$BASHRC"

  if command -v bun >/dev/null 2>&1; then
    echo "[codex-setup] bun $(bun --version) already available at $(command -v bun)"
    return 0
  fi

  echo "[codex-setup] installing Bun"
  curl -fsSL https://bun.sh/install | bash

  if [ ! -x "$BUN_BIN" ]; then
    echo "[codex-setup] ERROR: Bun install did not create $BUN_BIN" >&2
    exit 1
  fi

  echo "[codex-setup] bun $("$BUN_BIN" --version) installed"
}

print_summary() {
  echo "[codex-setup] -------- summary --------"
  echo "[codex-setup] repo root: $ROOT_DIR"
  echo "[codex-setup] bun: $(command -v bun) ($(bun --version))"
  if command -v node >/dev/null 2>&1; then
    echo "[codex-setup] node: $(command -v node) ($(node --version))"
  fi
  verify_frontend_typescript || true
  echo "[codex-setup] env stubs: .env, frontend/.env.local"
  echo "[codex-setup] next steps:"
  echo "[codex-setup]   verify:  bash .codex/check.sh"
  echo "[codex-setup]   dev:     bash .codex/dev.sh"
  echo "[codex-setup] ------------------------"
}

echo "[codex-setup] preparing $ROOT_DIR"
use_node_from_nvmrc
node --version || true
install_bun_if_needed
seed_env_files
# `bun install --frozen-lockfile` is a fast no-op when a tree already matches
# its lockfile, so a re-run stays cheap and still repairs a partial install.
install_dependency_roots
print_summary
echo "[codex-setup] ready"
