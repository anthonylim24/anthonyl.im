#!/usr/bin/env bun
/**
 * Wait until a pull request's Railway preview serves its head commit, then
 * print where it is.
 *
 *   bun scripts/wait-for-preview.ts --pr 123
 *   bun scripts/wait-for-preview.ts --pr 123 --sha abcdef1 --timeout 900
 *
 * It first waits for GitHub to show Railway's deployment of the commit, so
 * `GH_TOKEN` / `GITHUB_TOKEN` or a signed-in `gh` helps: without a token
 * GitHub allows 60 requests an hour.
 * Prints `{ pr, url, commit, clerk }` on success. Exit 1 on timeout; the
 * default is 15 minutes, since each push builds the whole image.
 * Sign in to `/trips` with development Clerk. Member previews also support
 * `bun scripts/clerk-agent-login.ts`.
 * docs/pr-previews.md has the rest.
 */
import { ObsoletePreviewError, waitForPreview } from "../server/src/railwayPreview";

function arg(flag: string, argv: string[]): string | undefined {
  const idx = argv.indexOf(`--${flag}`);
  if (idx === -1) return undefined;
  return argv[idx + 1];
}

function githubToken(): string | undefined {
  const fromEnv = process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const gh = Bun.spawnSync(["gh", "auth", "token"], { stdout: "pipe", stderr: "ignore" });
    return gh.exitCode === 0 ? gh.stdout.toString().trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

const argv = process.argv.slice(2);
const pr = Number(arg("pr", argv));
if (!Number.isInteger(pr) || pr < 1) {
  console.error("usage: bun scripts/wait-for-preview.ts --pr <n> [--sha <sha>] [--timeout 900] [--url <railway-url>]");
  process.exit(2);
}
const timeoutSec = Number(arg("timeout", argv) ?? 900);
const workflow = argv.includes("--workflow");
try {
  const ready = await waitForPreview({
    pr,
    sha: arg("sha", argv),
    stopIfSuperseded: workflow,
    url: arg("url", argv),
    timeoutMs: timeoutSec * 1000,
    token: githubToken(),
    repo: process.env.GITHUB_REPOSITORY || undefined,
  });
  console.log(JSON.stringify(ready, null, 2));
} catch (err) {
  if (workflow && err instanceof ObsoletePreviewError) {
    console.log(JSON.stringify({ skipped: err.message }));
    process.exit(0);
  }
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
