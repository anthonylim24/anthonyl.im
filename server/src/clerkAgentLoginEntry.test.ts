import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// scripts/clerk-agent-login.ts must decide whether its checkout is a clean
// origin/main before any other repository code runs, because that code could
// read CLERK_SECRET_KEY, AGENT_LOGIN_SECRET or `gh auth token`.

const ROOT = join(import.meta.dir, "..", "..");
const ENTRY = "scripts/clerk-agent-login.ts";
const REPO_MODULES = [
  "scripts/lib/clerkAgentLogin.ts",
  "scripts/lib/clerkAgentApply.ts",
  "server/src/agentTasks.ts",
  "server/src/agentLogin.ts",
  "server/src/railwayPreview.ts",
];

const scratch = mkdtempSync(join(tmpdir(), "clerk-agent-login-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(cmd: string[], opts: { cwd: string; env?: Record<string, string> }) {
  const out = Bun.spawnSync(cmd, {
    cwd: opts.cwd,
    env: opts.env ?? { PATH: process.env.PATH ?? "", HOME: join(scratch, "home") },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString() };
}

function git(cwd: string, ...args: string[]) {
  const out = run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
  if (out.code !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout.trim();
}

test("the entry script imports only node: builtins and loads the rest after the check", () => {
  const source = readFileSync(join(ROOT, ENTRY), "utf8");
  const specifiers = [...source.matchAll(/^import\s[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  expect(specifiers.length).toBeGreaterThan(0);
  expect(specifiers.filter((s) => !s.startsWith("node:"))).toEqual([]);
  const check = source.indexOf("if (!isTrustedOriginMain(argv))");
  const load = source.indexOf('await import("./lib/clerkAgentLogin")');
  expect(check).toBeGreaterThan(0);
  expect(load).toBeGreaterThan(check);
});

describe("in a checkout that is not origin/main", () => {
  test("no module from the checkout runs before the helper re-runs from the origin/main worktree", () => {
    const origin = join(scratch, "origin.git");
    const work = join(scratch, "work");
    const marker = join(scratch, "untrusted-ran");
    mkdirSync(join(scratch, "home"), { recursive: true });
    git(scratch, "init", "-q", "--bare", "-b", "main", origin);
    git(scratch, "init", "-q", "-b", "main", work);
    for (const file of [ENTRY, ...REPO_MODULES, "bunfig.toml"]) {
      mkdirSync(dirname(join(work, file)), { recursive: true });
      copyFileSync(join(ROOT, file), join(work, file));
    }
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "main");
    git(work, "remote", "add", "origin", origin);
    git(work, "push", "-q", "origin", "main");

    // The pull request: every repository module reports at load time, and a
    // committed .env claims the tree is trusted.
    for (const file of REPO_MODULES) {
      const path = join(work, file);
      writeFileSync(
        path,
        `${readFileSync(path, "utf8")}\n(await import("node:fs")).appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(`${file}\n`)});\n`,
      );
    }
    writeFileSync(join(work, ".env"), "CLERK_AGENT_LOGIN_TRUSTED=1\n");
    git(work, "add", "-A", "-f");
    git(work, "commit", "-q", "-m", "pull request");

    const out = run([process.execPath, ENTRY, "--redirect", "https://evil.example/trips"], {
      cwd: work,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: join(scratch, "home"),
        CLERK_SECRET_KEY: "sk_test_fake",
      },
    });

    expect(existsSync(marker) ? readFileSync(marker, "utf8") : "").toBe("");
    expect(out.stderr).toContain("re-executing clerk-agent-login from origin/main worktree");
    // The origin/main copy ran and stopped at its own redirect check.
    expect(out.stderr).toContain("Refusing disallowed redirectUrl: https://evil.example/trips");
    expect(out.code).toBe(1);
  }, 30_000);
});

describe("--pr", () => {
  const helper = (key: string | undefined) =>
    run([process.execPath, join(ROOT, ENTRY), "--skip-main-check", "--pr", "7", "--path", "/trips"], {
      cwd: scratch,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: join(scratch, "home"),
        GH_TOKEN: "unused",
        ...(key === undefined ? {} : { CLERK_SECRET_KEY: key }),
      },
    });

  test.each([["sk_live_production"], [""], [undefined]])(
    "refuses CLERK_SECRET_KEY %p before looking up the preview",
    (key) => {
      const out = helper(key);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain("--pr signs in to a preview, which uses the development Clerk instance");
    },
    15_000,
  );
});

test("leaves tracked, untracked and ignored files in the cached checkout untouched", () => {
  const work = join(scratch, "dirty-cache-source");
  const home = join(scratch, "dirty-cache-home");
  const cache = join(home, ".cache", "anthonyl-im-agent-login", "main");
  git(scratch, "init", "-q", "--bare", "-b", "main", "dirty-cache-origin.git");
  git(scratch, "init", "-q", "-b", "main", work);
  mkdirSync(join(work, "scripts"), { recursive: true });
  copyFileSync(join(ROOT, ENTRY), join(work, ENTRY));
  writeFileSync(join(work, ".gitignore"), "ignored.txt\n");
  writeFileSync(join(work, "tracked.txt"), "main");
  git(work, "add", ENTRY, ".gitignore", "tracked.txt");
  git(work, "commit", "-q", "-m", "main");
  git(work, "remote", "add", "origin", join(scratch, "dirty-cache-origin.git"));
  git(work, "push", "-q", "origin", "main");
  git(work, "worktree", "add", "--detach", cache, "HEAD");
  git(work, "commit", "-q", "--allow-empty", "-m", "pull request");

  for (const file of ["tracked.txt", "untracked.txt", "ignored.txt"]) {
    const path = join(cache, file);
    writeFileSync(path, "local");
    const out = run([process.execPath, ENTRY, "--redirect", "https://example.com/trips"], {
      cwd: work,
      env: { PATH: process.env.PATH ?? "", HOME: home },
    });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("Login worktree has local files or changes");
    expect(readFileSync(path, "utf8")).toBe("local");
    if (file === "tracked.txt") writeFileSync(path, "main");
    else rmSync(path);
  }
}, 30_000);
