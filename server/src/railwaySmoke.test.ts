import { expect, test } from "bun:test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const expected = "a".repeat(40);
const replacement = "b".repeat(40);
const environment = "production-id";

const fakeGh = `() {
  case "$2" in
    "repos/test/site/compare/$EXPECTED_SHA...$SERVED_SHA") echo "$EXPECTED_COMPARE" ;;
    "repos/test/site/compare/$SERVED_SHA...main") echo "$MAIN_COMPARE" ;;
    "repos/test/site/deployments?sha=$SERVED_SHA&per_page=30")
      jq -n --arg sha "$SERVED_SHA" --arg environment "$DEPLOYMENT_ENV" \
        '[{id: 1, sha: $sha, creator: {login: "railway-app[bot]"}, payload: {environmentId: $environment}}]' ;;
    "repos/test/site/deployments/1/statuses?per_page=1") echo "$DEPLOYMENT_STATUS" ;;
    *) return 1 ;;
  esac
}`;

async function smoke({
  served = expected,
  wanted = expected,
  leaving = "",
  broken = false,
  supersession = false,
  expectedCompare = "ahead",
  mainCompare = "ahead",
  deploymentEnv = environment,
  deploymentStatus = "success",
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), "railway-smoke-"));
  const output = join(dir, "output");
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      switch (new URL(req.url).pathname) {
        case "/health": return Response.json({ status: "ok", commit: served || null });
        case "/health/ready": return new Response("ok");
        case "/home": return new Response("<title>anthonyl.im · Anthony Lim</title>");
        case "/privacy": return new Response("<title>Privacy Policy · anthonyl.im</title>");
        case "/terms": return new Response("<title>Terms of Service · anthonyl.im</title>");
        case "/sw.js": return new Response("", { headers: { "Service-Worker-Allowed": "/", "Cache-Control": "no-store" } });
        case "/assets/smoke.js": return new Response("", { headers: { "Cache-Control": "immutable" } });
        case "/assets/smoke-missing-0000.js": return new Response("", { status: 404 });
        case "/api/trips": return new Response("", { status: broken ? 404 : 401 });
        case "/__clerk/v1/environment": return Response.json({ auth_config: {} });
        default: return new Response('<div id="root"><script src="/assets/smoke.js"></script>');
      }
    },
  });
  try {
    const proc = Bun.spawn(["bash", "deploy/smoke.sh", server.url.origin, wanted], {
      cwd: join(import.meta.dir, "../.."),
      env: {
        PATH: process.env.PATH,
        WAIT_SECONDS: "0",
        LEAVING_COMMIT: leaving,
        GITHUB_OUTPUT: output,
        "BASH_FUNC_gh%%": fakeGh,
        GH_REPO: "test/site",
        SUPERSEDE_RAILWAY_ENVIRONMENT_ID: supersession ? environment : "",
        EXPECTED_SHA: wanted,
        SERVED_SHA: served,
        EXPECTED_COMPARE: expectedCompare,
        MAIN_COMPARE: mainCompare,
        DEPLOYMENT_ENV: deploymentEnv,
        DEPLOYMENT_STATUS: deploymentStatus,
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [exit, log] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
    return { exit, log, output: await readFile(output, "utf8") };
  } finally {
    server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}

test("matches the expected commit, keeping the rollback signal for a failing probe", async () => {
  const healthy = await smoke();
  expect(healthy.exit).toBe(0);
  expect(healthy.output).toContain("commit_matched=true\nsite_healthy=true\nverification=matched");
  const broken = await smoke({ broken: true });
  expect(broken.exit).toBe(1);
  expect(broken.output).toContain("commit_matched=true\nsite_healthy=false\nverification=matched");
});

test.each([replacement, ""])("probes a healthy fallback but fails verification (served %s)", async (served) => {
  const result = await smoke({ served });
  expect(result.exit).toBe(1);
  expect(result.log).toContain("ok    sign-in API");
  expect(result.output).toContain(`requested commit \`${expected}\` was not verified (live: \`${served || "unknown"}\`)`);
  expect(result.output).toContain("commit_matched=false\nsite_healthy=true\nverification=unverified");
});

test("accepts a healthy, independently confirmed newer main deployment without a rollback signal", async () => {
  const result = await smoke({ served: replacement, supersession: true });
  expect(result.exit).toBe(0);
  expect(result.output).toContain("commit_matched=false\nsite_healthy=true\nverification=superseded");
});

test.each([
  { expectedCompare: "behind" },
  { mainCompare: "diverged" },
  { deploymentEnv: "preview" },
  { deploymentStatus: "in_progress" },
  { broken: true },
])("rejects an unhealthy or unconfirmed replacement (%j)", async (override) => {
  const result = await smoke({ served: replacement, supersession: true, ...override });
  expect(result.exit).toBe(1);
  expect(result.output).toContain("commit_matched=false");
  expect(result.output).toContain("verification=unverified");
});

test("post-rollback smoke requires the old commit to stop serving, even if healthy", async () => {
  const stillLive = await smoke({ wanted: "", leaving: expected });
  expect(stillLive.exit).toBe(1);
  expect(stillLive.output).toContain("verification=unverified");
  expect(stillLive.output).toContain(`could not verify that \`${expected}\` stopped serving`);
  const rolledBack = await smoke({ wanted: "", leaving: expected, served: "" });
  expect(rolledBack.exit).toBe(0);
  expect(rolledBack.output).toContain("commit_matched=true\nsite_healthy=true\nverification=matched");
});
