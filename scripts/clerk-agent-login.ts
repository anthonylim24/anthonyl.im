#!/usr/bin/env bun
/**
 * Sign the agent Chrome into a Clerk-gated PR preview.
 *
 *   bun scripts/clerk-agent-login.ts --pr 123 --path /trips
 *
 * Default: mint a Clerk Agent Task + Testing Token, then apply the session
 * in the running Chrome (CDP when it actually listens; otherwise open a tab
 * in the existing profile). One login covers every `/trips` page.
 *
 * Do not paste a ticket URL into the browser. One-time JWTs get corrupted
 * when an LLM retypes them, and automated browsers without a Testing Token
 * hit Clerk bot detection.
 *
 * `--print-url` / `--no-apply` is the mint-only escape hatch.
 *
 * Never run this inside a fork or any other checkout you do not trust:
 * `bun` itself runs that checkout's `bunfig.toml` preload and loads its
 * `.env` before this file starts. When this checkout is not a clean
 * `origin/main`, this file re-runs itself from a fetched main worktree
 * (`~/.cache/anthonyl-im-agent-login/main`, ignoring this checkout's
 * `bunfig.toml` and `.env`) before any other repository code loads, so
 * nothing else from the checkout ever sees CLERK_SECRET_KEY /
 * AGENT_LOGIN_SECRET / `gh auth token`. That is why this file imports only
 * `node:` builtins: everything else is `await import`ed after the check.
 * `--skip-main-check` skips it (tests / already-trusted trees only).
 *
 * `--pr <n>` targets the pull request's Railway preview at the address
 * Railway's bot posted on the pull request, and waits for nothing: run
 * `bun scripts/wait-for-preview.ts --pr <n>` first.
 *
 * A preview signs in with the **development** Clerk instance, so `--pr`
 * refuses to run unless CLERK_SECRET_KEY is that instance's key (`sk_test_…`).
 * It is the only way in: the helper never sends AGENT_LOGIN_SECRET or a
 * GitHub token to a preview, which runs a pull request's code.
 *
 * Auth for `--redirect` to production or localhost (first match):
 *   1. CLERK_SECRET_KEY + screenshot user → call Clerk directly
 *      (CLERK_AGENT_USER_ID / _EMAIL, or the dedicated default user of the
 *      key's instance)
 *   2. AGENT_LOGIN_SECRET → POST https://anthonyl.im/api/agent/session
 *   3. `gh auth token` with push/admin on this repo → same endpoint
 *      (installation tokens without push, e.g. Actions GITHUB_TOKEN, are refused)
 *
 * `--api` / AGENT_SESSION_API must be anthonyl.im or loopback. The minted
 * session is the dedicated screenshot identity — not a personal production
 * login. Do not pass `--redirect https://anthonyl.im/trips`.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SKIP_MAIN_CHECK = "--skip-main-check";

function arg(flag: string, argv: string[]): string | undefined {
  const idx = argv.indexOf(`--${flag}`);
  if (idx === -1) return undefined;
  return argv[idx + 1];
}

function usage(): never {
  console.error(`usage:
  bun scripts/clerk-agent-login.ts --pr <n> [--path /trips|/trips/<slug>]
  bun scripts/clerk-agent-login.ts --redirect <preview-or-localhost-url>

Applies the session in the agent Chrome. Do not paste a ticket URL.
Mint-only: --print-url`);
  process.exit(2);
}

function git(args: string[], cwd?: string): { ok: boolean; stdout: string; stderr: string } {
  try {
    const out = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    return {
      ok: out.exitCode === 0,
      stdout: new TextDecoder().decode(out.stdout).trim(),
      stderr: new TextDecoder().decode(out.stderr).trim(),
    };
  } catch (err) {
    return { ok: false, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function refuse(message: string): never {
  console.error(message);
  console.error("Refusing to send credentials from this worktree.");
  process.exit(1);
}

function ensurePrivateDir(path: string): void {
  if (isSymlink(path)) refuse(`Refusing symlink at ${path}`);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (isSymlink(path)) refuse(`Refusing symlink at ${path}`);
  chmodSync(path, 0o700);
}

function gitCommonDir(cwd?: string): string | null {
  const out = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  if (!out.ok || !out.stdout) return null;
  try {
    return realpathSync(out.stdout);
  } catch {
    return null;
  }
}

function isTrustedOriginMain(argv: string[]): boolean {
  if (argv.includes(SKIP_MAIN_CHECK)) return true;
  if (!git(["fetch", "origin", "main"]).ok) return false;
  const dirty = git(["status", "--porcelain"]);
  if (!dirty.ok || dirty.stdout.length > 0) return false;
  const head = git(["rev-parse", "HEAD"]);
  const main = git(["rev-parse", "origin/main"]);
  return head.ok && main.ok && head.stdout.length > 0 && head.stdout === main.stdout;
}

function ensureOriginMainWorktree(): string {
  const fetched = git(["fetch", "origin", "main"]);
  if (!fetched.ok) refuse(fetched.stderr || "git fetch origin main failed");

  const expected = git(["rev-parse", "origin/main"]);
  if (!expected.ok || !expected.stdout) refuse("origin/main is missing after fetch.");

  const sourceCommon = gitCommonDir();
  if (!sourceCommon) refuse("Could not resolve this repository's git directory.");

  const parent = join(homedir(), ".cache", "anthonyl-im-agent-login");
  ensurePrivateDir(parent);
  const worktree = join(parent, "main");
  if (isSymlink(worktree)) refuse(`Refusing symlink worktree at ${worktree}`);

  const scriptPath = join(worktree, "scripts", "clerk-agent-login.ts");
  const worktreeIsOurs = () => gitCommonDir(worktree) === sourceCommon;

  if (existsSync(worktree)) {
    if (!worktreeIsOurs()) refuse("Existing login worktree is not this repository.");
    const before = git(["status", "--porcelain", "--ignored", "--untracked-files=all"], worktree);
    if (!before.ok || before.stdout.length > 0) {
      refuse(`Login worktree has local files or changes: ${worktree}. Move them out before retrying.`);
    }
    const checkout = git(["checkout", "--detach", "--no-overwrite-ignore", expected.stdout], worktree);
    if (!checkout.ok) refuse(checkout.stderr || `Could not update ${worktree}`);
  } else {
    const added = git(["worktree", "add", "--detach", worktree, expected.stdout]);
    if (!added.ok) refuse(added.stderr || `Could not create ${worktree}`);
  }

  if (isSymlink(worktree) || !worktreeIsOurs()) {
    refuse("Login worktree is not this repository.");
  }
  const clean = git(["status", "--porcelain", "--ignored", "--untracked-files=all"], worktree);
  if (!clean.ok || clean.stdout.length > 0 || !existsSync(scriptPath)) {
    refuse(`Login worktree is not a clean checkout of the helper: ${worktree}`);
  }
  const head = git(["rev-parse", "HEAD"], worktree);
  if (!head.ok || head.stdout !== expected.stdout) {
    refuse("Login worktree HEAD does not match origin/main.");
  }
  try {
    chmodSync(worktree, 0o700);
  } catch {
    // git checkout may leave the tree as 0755; private parent is the boundary.
  }
  return worktree;
}

function reexecFromOriginMain(argv: string[]): never {
  const worktree = ensureOriginMainWorktree();
  console.error("re-executing clerk-agent-login from origin/main worktree");
  const config = join(worktree, "bunfig.toml");
  const child = Bun.spawnSync(
    [
      process.execPath,
      // The worktree's own config and no `.env`, whatever this checkout holds.
      ...(existsSync(config) ? [`--config=${config}`] : []),
      "--no-env-file",
      join(worktree, "scripts", "clerk-agent-login.ts"),
      SKIP_MAIN_CHECK,
      ...argv,
    ],
    { cwd: worktree, env: process.env, stdout: "inherit", stderr: "inherit", stdin: "inherit" },
  );
  process.exit(child.exitCode ?? 1);
}

const argv = process.argv.slice(2);
const redirectArg = arg("redirect", argv);
const prRaw = arg("pr", argv);
if (!redirectArg && !prRaw) usage();
if (!redirectArg && (!Number.isInteger(Number(prRaw)) || Number(prRaw) < 1)) usage();
if (!redirectArg && !process.env.CLERK_SECRET_KEY?.trim().startsWith("sk_test_")) {
  console.error(
    "--pr signs in to a preview, which uses the development Clerk instance: " +
      "set CLERK_SECRET_KEY to that instance's key (sk_test_…).",
  );
  process.exit(1);
}

// Before any other repository code loads, and so before anything reads a
// credential.
if (!isTrustedOriginMain(argv)) {
  reexecFromOriginMain(argv);
}

const { main } = await import("./lib/clerkAgentLogin");
await main(argv);
