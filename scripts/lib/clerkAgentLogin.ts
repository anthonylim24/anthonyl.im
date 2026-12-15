/**
 * The body of `scripts/clerk-agent-login.ts`, loaded only once that entry has
 * checked this checkout is a clean `origin/main` (or re-run itself from one).
 * Never import this from anywhere else: it reads credentials.
 */
import { chmodSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  AgentTaskError,
  createClerkAgentTask,
  DEFAULT_AGENT_PREVIEW_PATH,
  DEFAULT_AGENT_REDIRECT_HOSTS,
  DEFAULT_CLERK_AGENT_USER_ID,
  DEV_CLERK_AGENT_USER_ID,
  defaultClerkAgentUserId,
  isAllowedAgentApiBase,
  isAllowedAgentRedirect,
  mintAgentSessionRemote,
  parseAgentOnBehalfOf,
  previewAgentRedirectUrl,
} from "../../server/src/agentTasks";
import {
  AGENT_LOGIN_SESSION_SECONDS,
  createClerkTestingToken,
} from "../../server/src/agentLogin";
import { findPreviewUrls } from "../../server/src/railwayPreview";
import { applyClerkAgentSession, hasAppliedClerkSession } from "./clerkAgentApply";

function arg(flag: string, argv: string[]): string | undefined {
  const idx = argv.indexOf(`--${flag}`);
  if (idx === -1) return undefined;
  return argv[idx + 1];
}

function hasFlag(flag: string, argv: string[]): boolean {
  return argv.includes(`--${flag}`);
}

function shouldApply(argv: string[]): boolean {
  if (hasFlag("print-url", argv) || hasFlag("no-apply", argv)) return false;
  if (process.env.CLERK_AGENT_APPLY === "0") return false;
  return true;
}

function ghAuthToken(): string | null {
  try {
    const out = Bun.spawnSync(["gh", "auth", "token"], { stdout: "pipe", stderr: "pipe" });
    if (out.exitCode !== 0) return null;
    const token = new TextDecoder().decode(out.stdout).trim();
    return token || null;
  } catch {
    return null;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function ensurePrivateDir(path: string): void {
  if (isSymlink(path)) throw new Error(`Refusing symlink at ${path}`);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (isSymlink(path)) throw new Error(`Refusing symlink at ${path}`);
  chmodSync(path, 0o700);
}

function applyDefaultScreenshotUser(): void {
  if (parseAgentOnBehalfOf(process.env)) return;
  process.env.CLERK_AGENT_USER_ID = defaultClerkAgentUserId(process.env.CLERK_SECRET_KEY);
}

function writeSessionMarker(result: {
  redirectUrl: string;
  via: string;
  trips: boolean;
  verified?: boolean;
}): void {
  try {
    const dir = join(homedir(), ".cache", "anthonyl-im-agent-login");
    ensurePrivateDir(dir);
    const marker = join(dir, "clerk-agent-session.json");
    rmSync(marker, { force: true });
    writeFileSync(
      marker,
      `${JSON.stringify({ ...result, signedInAt: new Date().toISOString() }, null, 2)}\n`,
      { mode: 0o600, flag: "wx" },
    );
  } catch {
    // Marker is diagnostics only.
  }
}

function githubToken(): string | undefined {
  return process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim() || ghAuthToken() || undefined;
}

/** The pull request's Railway preview, at the address Railway's bot posted on it. */
async function previewUrlForPr(pr: number): Promise<string> {
  const deps = { token: githubToken(), repo: process.env.GITHUB_REPOSITORY || undefined };
  const [url] = await findPreviewUrls({ pr, ...deps });
  if (!url) {
    console.error(
      `Railway's bot has not posted PR ${pr}'s preview address yet. ` +
        `Run \`bun scripts/wait-for-preview.ts --pr ${pr}\` first (docs/pr-previews.md).`,
    );
    process.exit(1);
  }
  return url;
}

export async function main(argv: string[]): Promise<void> {
  const siteUrl = arg("site-url", argv) ?? process.env.SITE_URL ?? "https://anthonyl.im";
  const redirectArg = arg("redirect", argv);
  const prRaw = arg("pr", argv);
  const path = arg("path", argv) ?? DEFAULT_AGENT_PREVIEW_PATH;
  const apply = shouldApply(argv);

  let redirectUrl = redirectArg;
  // Set when the target is a PR preview: its host, taken from GitHub, is then
  // the one extra place a sign-in may be sent.
  let previewHost: string | undefined;
  if (!redirectUrl) {
    const explicit = arg("site-url", argv);
    const previewUrl = explicit ?? (await previewUrlForPr(Number(prRaw)));
    redirectUrl = previewAgentRedirectUrl({ previewUrl, path });
    if (!explicit) previewHost = new URL(previewUrl).hostname;
  }
  if (!isAllowedAgentRedirect(redirectUrl, [...DEFAULT_AGENT_REDIRECT_HOSTS, ...(previewHost ? [previewHost] : [])])) {
    console.error(`Refusing disallowed redirectUrl: ${redirectUrl}`);
    process.exit(1);
  }

  applyDefaultScreenshotUser();

  if (apply && hasAppliedClerkSession(redirectUrl)) {
    console.error(`already signed in → ${redirectUrl}`);
    writeSessionMarker({
      redirectUrl,
      via: "already-signed-in",
      trips: false,
      verified: false,
    });
    console.log(redirectUrl);
    process.exit(0);
  }

  const onBehalfOf = parseAgentOnBehalfOf(process.env);
  const clerkKey = process.env.CLERK_SECRET_KEY?.trim();

  try {
    let taskUrl = "";
    let via = "";

    if (clerkKey && onBehalfOf) {
      const result = await createClerkAgentTask({
        secretKey: clerkKey,
        onBehalfOf,
        redirectUrl,
        agentName: arg("agent-name", argv),
        taskDescription: arg("task", argv) ?? `agent login → ${redirectUrl}`,
        sessionMaxDurationInSeconds: AGENT_LOGIN_SESSION_SECONDS,
      });
      taskUrl = result.url;
      via =
        "userId" in onBehalfOf &&
        (onBehalfOf.userId === DEFAULT_CLERK_AGENT_USER_ID || onBehalfOf.userId === DEV_CLERK_AGENT_USER_ID)
          ? "Clerk API (default screenshot user)"
          : "Clerk API";
    } else if (previewHost) {
      // The other two ways in hand a long-lived credential to the server that
      // mints the session. For a preview that server runs a pull request's code.
      console.error(
        "A PR preview signs in with the development Clerk instance: set CLERK_SECRET_KEY to that instance's key (sk_test_…).",
      );
      process.exit(1);
    } else {
      const bearer = process.env.AGENT_LOGIN_SECRET?.trim() || ghAuthToken();
      if (!bearer) {
        console.error(
          "Need CLERK_SECRET_KEY (screenshot user defaults if unset), or AGENT_LOGIN_SECRET, or `gh auth token`.",
        );
        process.exit(1);
      }

      const apiBase = arg("api", argv) ?? process.env.AGENT_SESSION_API ?? siteUrl;
      if (!isAllowedAgentApiBase(apiBase)) {
        console.error(
          `Refusing to send credentials to untrusted API origin: ${apiBase}\n` +
            "Use https://anthonyl.im or a loopback --api (http://127.0.0.1:3000).",
        );
        process.exit(1);
      }
      const result = await mintAgentSessionRemote({
        apiBase,
        bearer,
        redirectUrl,
        agentName: arg("agent-name", argv),
        taskDescription: arg("task", argv),
      });
      taskUrl = result.url;
      via = `${apiBase}/api/agent/session`;
    }

    console.error(`minted via ${via} for ${redirectUrl}`);

    if (!apply) {
      console.log(taskUrl);
      process.exit(0);
    }

    let testingToken: string | undefined;
    if (clerkKey) {
      const minted = await createClerkTestingToken({ secretKey: clerkKey });
      testingToken = minted.token;
      console.error("minted Clerk testing token (bot-detection bypass)");
    } else {
      console.error("CLERK_SECRET_KEY unset; applying without a testing token");
    }

    const applied = await applyClerkAgentSession({
      taskUrl,
      redirectUrl,
      testingToken,
      cdpUrl: arg("cdp-url", argv),
    });
    writeSessionMarker(applied);
    console.error(`signed in via ${applied.via} → ${applied.redirectUrl}`);
    console.log(applied.redirectUrl);
  } catch (err) {
    if (err instanceof AgentTaskError && err.status === 401) {
      console.error(
        "Production POST /api/agent/session rejected this GitHub token.\n" +
          "Need push/admin on the repo; installation membership alone is not enough.\n" +
          "Tokens with neither push nor admin (e.g. read-only `ghs_` installation tokens) need AGENT_LOGIN_SECRET.\n" +
          "Or use CLERK_SECRET_KEY (the helper defaults the screenshot user) from a trusted origin/main checkout.",
      );
    }
    console.error(err instanceof Error ? err.message : err);
    if (apply) {
      console.error(
        "Apply failed. Refusing to print the one-time Agent Task ticket — " +
          "do not paste those URLs (they are single-use and get corrupted when retyped). " +
          "Retry, or pass --print-url only as a last-resort mint.",
      );
    }
    process.exit(1);
  }
}
