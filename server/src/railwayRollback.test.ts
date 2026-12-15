import { expect, test } from "bun:test";
import { join } from "node:path";

const bad = "a".repeat(40);
const other = "b".repeat(40);

const fakeCurl = `() {
  case "$*" in
    *"https://example.test/health")
      [ -n "$PUBLIC_SHA" ] || return 28
      jq -nc --arg sha "$PUBLIC_SHA" '{commit: $sha}'
      return ;;
  esac
  while [ "$#" -gt 1 ] && [ "$1" != --data ]; do shift; done
  case "$(jq -r .query <<< "$2")" in
    *"activeDeployments"*)
      echo "queried Railway active deployments" >&2
      if [ "$ACTIVE_SHAS" = error ]; then
        echo '{"errors":[{"message":"unavailable"}]}'
      else
        jq -n --arg shas "$ACTIVE_SHAS" '{data: {serviceInstance: {
          activeDeployments: ($shas | split(",") | map({meta: {commitHash: .}}))
        }}}'
      fi ;;
    *"deploymentRollback"*)
      echo "requested rollback to $(jq -r .variables.id <<< "$2")" >&2
      echo '{"data":{"deploymentRollback":true}}' ;;
    *"deployments(first:"*)
      echo '{"data":{"deployments":{"edges":[{"node":{"id":"previous","canRollback":true,"createdAt":"2026-12-11","meta":{"commitHash":"previous-commit"}}}]}}}' ;;
    *) return 1 ;;
  esac
}`;

function rollback(publicSha: string, activeShas: string) {
  const result = Bun.spawnSync(["bash", "deploy/railway-rollback.sh", bad], {
    cwd: join(import.meta.dir, "../.."),
    env: {
      PATH: process.env.PATH,
      RAILWAY_TOKEN: "fake-token",
      VERIFY_LIVE_URL: "https://example.test",
      PUBLIC_SHA: publicSha,
      ACTIVE_SHAS: activeShas,
      "BASH_FUNC_curl%%": fakeCurl,
    },
  });
  return { code: result.exitCode, log: result.stderr.toString() };
}

test("rolls back when health times out and Railway confirms the failed commit is active", () => {
  const { code, log } = rollback("", bad);
  expect(code).toBe(0);
  expect(log).toContain("queried Railway active deployments");
  expect(log).toContain("requested rollback to previous");
});

test.each([other, "", `${bad},${other}`])("does not roll back when health is down and Railway reports %s", (activeShas) => {
  const { code, log } = rollback("", activeShas);
  expect(code).toBe(3);
  expect(log).toContain("queried Railway active deployments");
  expect(log).not.toContain("requested rollback");
});

test("does not roll back when health explicitly reports a different live commit", () => {
  const { code, log } = rollback(other, bad);
  expect(code).toBe(3);
  expect(log).not.toContain("queried Railway active deployments");
  expect(log).not.toContain("requested rollback");
});

test("does not roll back when Railway cannot be checked", () => {
  const { code, log } = rollback("", "error");
  expect(code).toBe(1);
  expect(log).not.toContain("requested rollback");
});
