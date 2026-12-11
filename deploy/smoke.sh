#!/usr/bin/env bash
# Checks a running site from outside: is it up, and does it serve what a
# deploy must serve. Run by .github/workflows/railway-verify.yml after each
# Railway deployment, and by hand:
#
#   bash deploy/smoke.sh https://anthonyl.im            # whatever is live
#   bash deploy/smoke.sh https://anthonyl.im <commit>   # wait for that commit
#   LEAVING_COMMIT=<commit> bash deploy/smoke.sh https://anthonyl.im
#                                    # wait until that commit is no longer live
#
# With a commit, it first waits (WAIT_SECONDS, default 180) for /health to
# report it: Railway calls a deployment done a little before every edge
# sends requests to it. If another commit stays live (a newer deploy, a
# rollback, or a host that is not Railway and reports none), the checks
# still run against what is live, but an unmatched request fails verification.
# Railway CI can accept a healthy replacement only with GitHub evidence that
# it is newer on main and Railway reported its production deployment live.
#
# LEAVING_COMMIT is for the check after a rollback: an image built before
# images carried their commit reports none once rolled back to, so the only
# thing to wait for is the bad commit going away. `commit_matched` is then
# true once another deployment answers.
#
# Exit 0 when every check passes, 1 otherwise. Under GitHub Actions it also
# writes `served_commit`, `commit_matched`, `site_healthy`, `verification`
# and `failed` (one Markdown bullet per failure) to $GITHUB_OUTPUT.
set -uo pipefail

BASE="${1:?usage: smoke.sh <base-url> [expected-commit]}"
BASE="${BASE%/}"
EXPECT_COMMIT="${2:-}"
LEAVING_COMMIT="${LEAVING_COMMIT:-}"
WAIT_SECONDS="${WAIT_SECONDS:-180}"

FAILED=""
fail() {
  echo "FAIL  $1"
  FAILED="${FAILED}- $1"$'\n'
}
pass() { echo "ok    $1"; }

confirmed_replacement() {
  local repo="${GH_REPO:-}" env_id="${SUPERSEDE_RAILWAY_ENVIRONMENT_ID:-}" deployment status
  [[ -n "$repo" && -n "$env_id" && "$EXPECT_COMMIT" =~ ^[0-9a-f]{40}$ && "$SERVED" =~ ^[0-9a-f]{40}$ ]] || return 1
  # Compare in both directions of the chain: expected is behind served,
  # and served is on main (not merely ahead of the expected commit).
  status="$(gh api "repos/$repo/compare/$EXPECT_COMMIT...$SERVED" --jq .status)" && [ "$status" = ahead ] || return 1
  status="$(gh api "repos/$repo/compare/$SERVED...main" --jq .status)" || return 1
  case "$status" in
    ahead|identical) ;;
    *) return 1 ;;
  esac
  deployment="$(gh api "repos/$repo/deployments?sha=$SERVED&per_page=30" |
    jq -r --arg env "$env_id" --arg sha "$SERVED" '
      [.[] | select(.sha == $sha and .creator.login == "railway-app[bot]" and .payload.environmentId == $env)]
      | first | .id // empty')" || return 1
  [[ "$deployment" =~ ^[0-9]+$ ]] || return 1
  status="$(gh api "repos/$repo/deployments/$deployment/statuses?per_page=1" --jq '.[0] | select(.creator.login == "railway-app[bot]") | .state')" &&
    [ "$status" = success ]
}

finish() {
  local site_healthy=false verification=not_requested
  [ -n "$FAILED" ] || site_healthy=true
  if [ -n "$EXPECT_COMMIT" ] || [ -n "$LEAVING_COMMIT" ]; then
    if [ "$MATCHED" = true ]; then
      verification=matched
    elif [ "$site_healthy" = true ] && [ -n "$EXPECT_COMMIT" ] && confirmed_replacement; then
      verification=superseded
      echo "[smoke] $EXPECT_COMMIT was not verified; confirmed newer production deployment $SERVED passed instead"
    else
      verification=unverified
      if [ -n "$EXPECT_COMMIT" ]; then
        fail "requested commit \`$EXPECT_COMMIT\` was not verified (live: \`${SERVED:-unknown}\`)"
      else
        fail "could not verify that \`$LEAVING_COMMIT\` stopped serving"
      fi
    fi
  fi
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    {
      echo "served_commit=$SERVED"
      echo "commit_matched=$MATCHED"
      echo "site_healthy=$site_healthy"
      echo "verification=$verification"
      echo "failed<<SMOKE_EOF"
      printf '%s' "$FAILED"
      echo "SMOKE_EOF"
    } >> "$GITHUB_OUTPUT"
  fi
  if [ -n "$FAILED" ]; then
    echo
    echo "Smoke failed against $BASE (serving ${SERVED:-an unknown commit}; site healthy: $site_healthy):"
    printf '%s' "$FAILED"
    exit 1
  fi
  echo "[smoke] all checks passed against $BASE (serving ${SERVED:-an unknown commit})"
  exit 0
}

# ── /health, and the commit it reports ───────────────────────────────────
SERVED=""
MATCHED=false
HEALTHY=0
deadline=$(( $(date +%s) + WAIT_SECONDS ))
while :; do
  if body="$(curl -fsS --max-time 10 "$BASE/health" 2>/dev/null)" && grep -q '"status":"ok"' <<<"$body"; then
    HEALTHY=1
    SERVED="$(sed -n 's/.*"commit":"\([0-9a-f]\{7,40\}\)".*/\1/p' <<<"$body")"
    if [ -n "$EXPECT_COMMIT" ]; then
      [ "$SERVED" = "$EXPECT_COMMIT" ] && break
    elif [ -n "$LEAVING_COMMIT" ]; then
      [ "$SERVED" != "$LEAVING_COMMIT" ] && break
    else
      break
    fi
  else
    HEALTHY=0
  fi
  [ "$(date +%s)" -ge "$deadline" ] && break
  sleep 5
done

if [ "$HEALTHY" -ne 1 ]; then
  fail "\`/health\` did not answer \`\"status\":\"ok\"\` within ${WAIT_SECONDS}s"
  finish
fi
pass "/health (commit ${SERVED:-not reported})"
if [ -n "$EXPECT_COMMIT" ] && [ "$SERVED" = "$EXPECT_COMMIT" ]; then
  MATCHED=true
elif [ -z "$EXPECT_COMMIT" ] && [ -n "$LEAVING_COMMIT" ] && [ "$SERVED" != "$LEAVING_COMMIT" ]; then
  MATCHED=true
elif [ -n "$LEAVING_COMMIT" ] && [ -z "$EXPECT_COMMIT" ]; then
  echo "note  $LEAVING_COMMIT is still live after ${WAIT_SECONDS}s; checking it"
elif [ -n "$EXPECT_COMMIT" ]; then
  echo "note  expected commit $EXPECT_COMMIT, but ${SERVED:-a host that reports no commit} is live; checking that instead"
fi

# GET with retries. Sets CODE, BODY and HEADERS (lower-cased) for the caller.
fetch() {
  local path="$1" attempt out
  CODE="" BODY="" HEADERS=""
  for attempt in 1 2 3; do
    out="$(mktemp)"
    CODE="$(curl -sS --max-time 15 -D "$out.h" -o "$out" -w '%{http_code}' "$BASE$path" 2>/dev/null)" || CODE=""
    BODY="$(cat "$out" 2>/dev/null)"
    HEADERS="$(tr '[:upper:]' '[:lower:]' < "$out.h" 2>/dev/null | tr -d '\r')"
    rm -f "$out" "$out.h"
    # A 5xx or no answer may be a blip; anything else is the answer.
    case "$CODE" in ""|000|5*) sleep 3 ;; *) return 0 ;; esac
  done
}

# ── Pages: path|text the body must contain ───────────────────────────────
# /home, /privacy and /terms are static pages; the rest are the SPA shell
# ("/" is Lim).
SHELL_ROOT='<div id="root">'
PAGES=(
  "/|$SHELL_ROOT"
  "/lab|$SHELL_ROOT"
  "/breathwork|$SHELL_ROOT"
  "/trips|$SHELL_ROOT"
  "/home|<title>anthonyl.im · Anthony Lim</title>"
  "/privacy|<title>Privacy Policy · anthonyl.im</title>"
  "/terms|<title>Terms of Service · anthonyl.im</title>"
)
INDEX_HTML=""
for page in "${PAGES[@]}"; do
  path="${page%%|*}"
  expect="${page#*|}"
  fetch "$path"
  if [ "$CODE" = "200" ] && grep -qF -- "$expect" <<<"$BODY"; then
    pass "$path"
    [ "$path" = "/" ] && INDEX_HTML="$BODY"
  else
    fail "\`$path\` answered HTTP ${CODE:-none} without \`$expect\`"
  fi
done

# ── The caching contract (AGENTS.md, Service Worker / Caching Contract) ──
fetch "/sw.js"
if [ "$CODE" = "200" ] && grep -q '^service-worker-allowed: /$' <<<"$HEADERS" \
  && grep -q '^cache-control:.*no-store' <<<"$HEADERS"; then
  pass "/sw.js headers"
else
  fail "\`/sw.js\` answered HTTP ${CODE:-none} without \`Service-Worker-Allowed: /\` and a \`no-store\` Cache-Control"
fi

# A bundle the shell asks for is there and immutable: the image holds the
# build its HTML names.
ASSET="$(grep -o '/assets/[A-Za-z0-9._-]*\.js' <<<"$INDEX_HTML" | head -n 1)"
if [ -z "$ASSET" ]; then
  fail "\`/\` names no \`/assets/*.js\` bundle"
else
  fetch "$ASSET"
  if [ "$CODE" = "200" ] && grep -q '^cache-control:.*immutable' <<<"$HEADERS"; then
    pass "$ASSET (immutable)"
  else
    fail "\`$ASSET\` answered HTTP ${CODE:-none} without an \`immutable\` Cache-Control"
  fi
fi

# A missing bundle is a 404, never the SPA shell.
fetch "/assets/smoke-missing-0000.js"
if [ "$CODE" = "404" ]; then
  pass "missing asset is a 404"
else
  fail "a missing \`/assets/*.js\` answered HTTP ${CODE:-none}, expected 404"
fi

# ── API and sign-in ──────────────────────────────────────────────────────
# A Clerk-gated route answers 401, not the shell and not a 5xx: the API is
# mounted and the server has its Clerk key.
fetch "/api/trips"
if [ "$CODE" = "401" ]; then
  pass "/api/trips is gated (401)"
else
  fail "\`/api/trips\` without a session answered HTTP ${CODE:-none}, expected 401"
fi

fetch "/__clerk/v1/environment"
if [ "$CODE" = "200" ] && grep -qF '"auth_config"' <<<"$BODY"; then
  pass "sign-in API (/__clerk)"
else
  fail "the sign-in API \`/__clerk/v1/environment\` answered HTTP ${CODE:-none} without \`\"auth_config\"\`"
fi

# ── Dependencies (Clerk, Supabase) ───────────────────────────────────────
# Reported, not failed: an outage at a provider is not this build's fault
# and not a reason to roll it back.
fetch "/health/ready"
if [ "$CODE" = "200" ]; then
  pass "/health/ready"
else
  echo "::warning::/health/ready reports a degraded dependency (HTTP ${CODE:-none}): $(head -c 300 <<<"$BODY")"
fi

finish
