#!/usr/bin/env bash
# Shared by every .codex/ and .claude/cloud/ script. The caller sets ROOT_DIR
# (the repository root) before sourcing this file.

BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
export BUN_INSTALL
export PATH="$BUN_INSTALL/bin:$PATH"

PUBLIC_NPM_REGISTRY="${PUBLIC_NPM_REGISTRY:-https://registry.npmjs.org/}"
PUBLIC_NPM_REGISTRY_ARG="--registry=${PUBLIC_NPM_REGISTRY}"

export NPM_CONFIG_REGISTRY="$PUBLIC_NPM_REGISTRY"
export npm_config_registry="$PUBLIC_NPM_REGISTRY"

# Frontend-required dev tooling. Keeping this list explicit (rather than
# just trusting `node_modules` existence) catches the recent cloud failure
# mode where root-level `bun install` ran but the frontend tree was empty,
# so `tsc -b` resolved an older TypeScript from the root tree.
FRONTEND_REQUIRED_PACKAGES=(react react-dom vite typescript typescript7 '@vitejs/plugin-react')
ROOT_REQUIRED_PACKAGES=(hono zod groq-sdk)

run_bun_install() {
  local directory="$1"
  local label="$2"

  cd "$directory"
  echo "[codex-deps] installing ${label} dependencies from ${PUBLIC_NPM_REGISTRY}"
  if ! bun install --frozen-lockfile "$PUBLIC_NPM_REGISTRY_ARG"; then
    echo "[codex-deps] ERROR: ${label} bun install failed in ${directory}" >&2
    return 1
  fi
}

preflight_registry() {
  echo "[codex-deps] checking npm registry access: ${PUBLIC_NPM_REGISTRY}"
  if bun pm view react version "$PUBLIC_NPM_REGISTRY_ARG" >/dev/null; then
    return 0
  fi

  cat >&2 <<EOF
[codex-deps] ERROR: cannot reach ${PUBLIC_NPM_REGISTRY}.
[codex-deps] Dependency installation must run during Codex setup/maintenance with internet access.
[codex-deps] If this reports HTTP 403, check that the Codex environment is not inheriting a private npm registry.
EOF
  return 1
}

resolve_package() {
  local directory="$1"
  local package_name="$2"

  (
    cd "$directory"
    bun --print "require.resolve('${package_name}/package.json')" 2>/dev/null
  )
}

# Resolve a package from $directory AND require the resolved path to live
# inside $directory/node_modules. Bun's resolver walks up the tree, so
# resolving a frontend dep from frontend/ can silently fall back to root's
# node_modules — exactly the cloud failure mode we're trying to prevent.
resolve_package_locally() {
  local directory="$1"
  local package_name="$2"

  local resolved
  resolved="$(resolve_package "$directory" "$package_name")"
  if [ -z "$resolved" ]; then
    return 1
  fi
  case "$resolved" in
    "$directory"/node_modules/*) return 0 ;;
    *) return 1 ;;
  esac
}

verify_dependency_roots() {
  local missing=0

  for package_name in "${ROOT_REQUIRED_PACKAGES[@]}"; do
    if ! resolve_package_locally "$ROOT_DIR" "$package_name"; then
      echo "[codex-deps] missing root dependency: ${package_name}" >&2
      missing=1
    fi
  done

  for package_name in "${FRONTEND_REQUIRED_PACKAGES[@]}"; do
    if ! resolve_package_locally "$ROOT_DIR/frontend" "$package_name"; then
      echo "[codex-deps] missing frontend dependency: ${package_name} (not in frontend/node_modules)" >&2
      missing=1
    fi
  done

  return "$missing"
}

install_dependency_roots() {
  preflight_registry
  run_bun_install "$ROOT_DIR" "root"
  run_bun_install "$ROOT_DIR/frontend" "frontend"

  if ! verify_dependency_roots; then
    cat >&2 <<'EOF'
[codex-deps] ERROR: dependency verification failed after install.
[codex-deps] Either the lockfile is out of sync with package.json or the install was incomplete.
[codex-deps] Try: rm -rf node_modules frontend/node_modules && bash .codex/setup.sh
EOF
    return 1
  fi
}

ensure_dependencies() {
  if verify_dependency_roots >/dev/null 2>&1; then
    return 0
  fi

  echo "[codex-deps] dependency roots are incomplete; attempting auto-repair via .codex/maintenance.sh"
  if ! "$ROOT_DIR/.codex/maintenance.sh"; then
    cat >&2 <<'EOF'
[codex-deps] ERROR: maintenance.sh failed.
[codex-deps] Re-run the full Codex setup script with internet access: bash .codex/setup.sh
EOF
    return 1
  fi

  if verify_dependency_roots; then
    return 0
  fi

  cat >&2 <<'EOF'
[codex-deps] ERROR: dependencies are still missing after repair.
[codex-deps] Most common cause: frontend/node_modules is empty (root install ran but frontend didn't).
[codex-deps] Fix: bash .codex/setup.sh
[codex-deps] If that fails, a clean reinstall: rm -rf node_modules frontend/node_modules && bash .codex/setup.sh
EOF
  return 1
}

# Verifies the frontend's TypeScript 7 compiler (`typescript7`) resolves
# to the pinned ~7.0.2 line so `tsc -b` matches what the build expects.
# The `typescript` package stays on 6.0.x for typescript-eslint.
verify_frontend_typescript() {
  local ts_version
  # typescript@6 satisfies typescript-eslint; typescript7 is the ~7.0.2 compiler.
  if ! ts_version="$(cd "$ROOT_DIR/frontend" && ./node_modules/typescript7/bin/tsc --version 2>/dev/null)"; then
    cat >&2 <<'EOF'
[codex-deps] ERROR: could not run `typescript7/bin/tsc --version` in frontend/.
[codex-deps] This usually means frontend/node_modules is missing.
[codex-deps] Run: bash .codex/setup.sh
EOF
    return 1
  fi

  # ~7.0.2 → >=7.0.2 <7.1.0. Reject 7.0.1 (too old) and 7.1.x / 8.x (wrong line).
  if [[ "$ts_version" =~ ^Version[[:space:]]7\.0\.([0-9]+)([[:space:]]|$) ]] && (( BASH_REMATCH[1] >= 2 )); then
    echo "[codex-deps] frontend ${ts_version}"
    return 0
  fi

  cat >&2 <<EOF
[codex-deps] ERROR: frontend TypeScript reports "${ts_version}" but ~7.0.2 (>=7.0.2 <7.1.0) is expected.
[codex-deps] This usually means frontend/node_modules wasn't installed and tsc is
[codex-deps] resolving from the root tree. Fix: bash .codex/setup.sh
EOF
  return 1
}

# Loads nvm and switches to the Node version .nvmrc pins. `install` installs it
# first; without it a missing version is an error. No nvm: nothing to do (the
# environment pins Node itself).
use_pinned_node() {
  if [ ! -f "$ROOT_DIR/.nvmrc" ] || [ ! -s "$HOME/.nvm/nvm.sh" ]; then
    return 0
  fi
  local node_version
  node_version="$(tr -d '[:space:]' < "$ROOT_DIR/.nvmrc")"
  # shellcheck disable=SC1091
  source "$HOME/.nvm/nvm.sh"
  if [ "${1:-}" = "install" ]; then
    nvm install "$node_version" >/dev/null
  fi
  if ! nvm use "$node_version" >/dev/null; then
    echo "[codex] ERROR: Node $node_version is not installed. Run .codex/setup.sh first." >&2
    return 1
  fi
}

require_bun() {
  if ! command -v bun >/dev/null 2>&1; then
    echo "[codex] ERROR: bun is not on PATH. Run .codex/setup.sh first." >&2
    return 1
  fi
}

# Copies the safe stub env files into place when they are missing; never
# overwrites a file that exists.
seed_env_files() {
  local pair example target
  for pair in ".codex/root.env.example:.env" ".codex/frontend.env.local.example:frontend/.env.local"; do
    example="${pair%%:*}"
    target="${pair#*:}"
    if [ ! -f "$ROOT_DIR/$target" ]; then
      cp "$ROOT_DIR/$example" "$ROOT_DIR/$target"
      echo "[codex] wrote $target (safe stub defaults)"
    fi
  done
}

# The environment a local stack runs with (dev.sh, and Playwright's servers in
# .claude/cloud/e2e.sh): background jobs off and the local sign-in bypass on.
export_dev_env() {
  export IG_WORKER_ENABLED="${IG_WORKER_ENABLED:-false}"
  export IG_DEV_BEARER="${IG_DEV_BEARER:-codex-dev-bearer}"
  export IG_DEV_USER_ID="${IG_DEV_USER_ID:-codex-dev}"
  export PORT="${PORT:-3000}"
  export CORS_ORIGIN="${CORS_ORIGIN:-http://localhost:5173}"
  export SITE_URL="${SITE_URL:-http://localhost:${PORT}}"
}
