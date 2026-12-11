#!/usr/bin/env bash
# Puts the previous Railway deployment back, for a deployment that came up
# healthy but fails the smoke check. Run by
# .github/workflows/railway-verify.yml; by hand the dashboard is simpler
# (the deployment's menu, Rollback).
#
#   RAILWAY_TOKEN=<project token> bash deploy/railway-rollback.sh <bad-commit>
#   DRY_RUN=1 ...   # name the deployment it would roll back to, change nothing
#   VERIFY_LIVE_URL=<base-url> ...   # require the bad commit to still be active
#
# RAILWAY_TOKEN is a project token for the production environment (project
# Settings, Tokens). It can act only on that one environment.
#
# It picks the newest deployment Railway says can be rolled back to that was
# built from another commit than the bad one. A rollback restores that
# deployment's image and its variables (Railway's own rule).
set -euo pipefail

BAD_COMMIT="${1:?usage: railway-rollback.sh <bad-commit>}"
: "${RAILWAY_TOKEN:?RAILWAY_TOKEN is not set}"
# The anthonyl.im service in the project's production environment. Ids, not
# names: a rename in the dashboard must not point this somewhere else.
PROJECT_ID="${RAILWAY_PROJECT_ID:-6a76f13c-b1e8-405e-a11e-6758b90a300b}"
ENVIRONMENT_ID="${RAILWAY_ENVIRONMENT_ID:-ddcf6298-3365-4660-adbb-1c714e85c276}"
SERVICE_ID="${RAILWAY_SERVICE_ID:-226cd6f8-925d-4689-8c5d-b590adfaf4c0}"
API="https://backboard.railway.com/graphql/v2"

# POSTs one GraphQL document; fails on a transport error or an `errors` body.
gql() {
  local payload="$1" out
  out="$(curl -fsS --max-time 30 "$API" \
    -H "Project-Access-Token: $RAILWAY_TOKEN" \
    -H "Content-Type: application/json" \
    --data "$payload")" || { echo "Railway API request failed" >&2; return 1; }
  if jq -e '.errors' >/dev/null <<<"$out"; then
    echo "Railway API error: $(jq -c '.errors' <<<"$out")" >&2
    return 1
  fi
  printf '%s' "$out"
}

confirm_active() {
  local query active
  query="$(jq -n --arg e "$ENVIRONMENT_ID" --arg s "$SERVICE_ID" '{
    query: "query($e: String!, $s: String!) { serviceInstance(environmentId: $e, serviceId: $s) { activeDeployments { meta } } }",
    variables: { e: $e, s: $s }
  }')" || return 1
  active="$(gql "$query")" || return 1
  if ! jq -e --arg bad "$BAD_COMMIT" '
    .data.serviceInstance.activeDeployments | length > 0 and all(.[]; .meta.commitHash == $bad)
  ' >/dev/null <<<"$active"; then
    echo "Railway does not confirm that $BAD_COMMIT is the only commit active in production." >&2
    return 3
  fi
}

if [ -n "${VERIFY_LIVE_URL:-}" ]; then
  LIVE=""
  if HEALTH="$(curl -fsS --max-time 10 "${VERIFY_LIVE_URL%/}/health" 2>/dev/null)"; then
    LIVE="$(sed -n 's/.*"commit":"\([0-9a-f]\{40\}\)".*/\1/p' <<<"$HEALTH")"
  fi
  if [ -n "$LIVE" ] && [ "$LIVE" != "$BAD_COMMIT" ]; then
    echo "Production reports $LIVE, not $BAD_COMMIT." >&2
    exit 3
  fi
fi

LIST="$(jq -n --arg p "$PROJECT_ID" --arg e "$ENVIRONMENT_ID" --arg s "$SERVICE_ID" '{
  query: "query($input: DeploymentListInput!) { deployments(first: 20, input: $input) { edges { node { id status canRollback createdAt meta } } } }",
  variables: { input: { projectId: $p, environmentId: $e, serviceId: $s } }
}')"
DEPLOYMENTS="$(gql "$LIST")"

# Newest first, as the API returns them.
TARGET="$(jq -r --arg bad "$BAD_COMMIT" '
  [.data.deployments.edges[].node
   | select(.canRollback == true)
   | select((.meta.commitHash // "") != $bad and (.meta.commitHash // "") != "")]
  | first // empty
  | [.id, .meta.commitHash, .createdAt] | @tsv' <<<"$DEPLOYMENTS")"

if [ -z "$TARGET" ]; then
  echo "No earlier deployment can be rolled back to." >&2
  exit 1
fi
IFS=$'\t' read -r TARGET_ID TARGET_COMMIT TARGET_AT <<<"$TARGET"
if [ -n "${VERIFY_LIVE_URL:-}" ]; then
  confirm_active || exit $?
fi
echo "Rollback target: deployment $TARGET_ID (commit $TARGET_COMMIT, created $TARGET_AT)"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "target_commit=$TARGET_COMMIT" >> "$GITHUB_OUTPUT"
fi

if [ -n "${DRY_RUN:-}" ]; then
  echo "Dry run: nothing changed."
  exit 0
fi

ROLLBACK="$(jq -n --arg id "$TARGET_ID" '{
  query: "mutation($id: String!) { deploymentRollback(id: $id) }",
  variables: { id: $id }
}')"
gql "$ROLLBACK" >/dev/null
echo "Asked Railway to roll back to $TARGET_COMMIT."
