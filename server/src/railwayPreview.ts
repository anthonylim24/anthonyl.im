// Finding and waiting for a pull request's preview (docs/pr-previews.md).
//
// Railway deploys each same-repo pull request to an environment of its own,
// named `anthonyl.im-pr-<n>`, on a generated `*.up.railway.app` host. Its
// GitHub deployment links point at Railway's dashboard, not at the app; its
// bot's comment on the pull request carries the address. Any Railway customer
// can serve a `*.up.railway.app` host, so the address comes only from that
// comment, never from a name built from the pull request number, and
// `/health` there must then say it is a preview serving the pull request's
// commit.

const GITHUB_API = "https://api.github.com";
const RAILWAY_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.up\.railway\.app$/;
const RAILWAY_URL_RE = /https:\/\/[a-z0-9][a-z0-9-]*\.up\.railway\.app(?=$|[/?#\s)"'<>\]|,])/gi;

export const DEFAULT_PREVIEW_REPO = "anthonylim24/anthonyl.im";

// Railway can post both projects on the same PR. Select the project from
// Railway's comment metadata before reading any URLs, even during rollout.
const MEMBER_PROJECT = "6a76f13c-b1e8-405e-a11e-6758b90a300b";
const BOT_PROJECT = "5a83faa7-e639-498e-a4c9-94072a067904";

/**
 * The host Railway usually generates for a pull request's environment:
 * `<service>-<environment>`, each reduced to letters, digits and hyphens, so
 * service `anthonyl.im` in environment `anthonyl.im-pr-7` is
 * `anthonylim-anthonylim-pr-7`. Only a ranking hint: another Railway project
 * may hold this name, so it counts only when Railway's bot names it too.
 */
export function previewHostForPr(pr: number): string {
  return `anthonylim-anthonylim-pr-${pr}.up.railway.app`;
}

export type PreviewHealth = {
  status?: string;
  commit?: string;
  preview?: boolean;
  clerk?: string;
};

export type PreviewReady = {
  pr: number;
  url: string;
  commit: string;
  clerk?: string;
};

type Deps = {
  fetchImpl?: typeof fetch;
  /** GitHub token. A public repository can be read without one, at a low rate limit. */
  token?: string;
  repo?: string;
  signal?: AbortSignal;
};

/** The origin of a Railway-generated address, or null for anything else. */
export function railwayOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return RAILWAY_HOST_RE.test(url.hostname.toLowerCase()) ? url.origin : null;
}

/** Every Railway address in a block of text (a pull-request comment). */
export function railwayOriginsIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.match(RAILWAY_URL_RE) ?? []) {
    const origin = railwayOrigin(match);
    if (origin) found.add(origin);
  }
  return [...found];
}

export function shaMatches(actual: string, expected: string): boolean {
  const a = actual.toLowerCase();
  const b = expected.toLowerCase();
  if (a.length < 7 || b.length < 7) return false;
  return a.startsWith(b) || b.startsWith(a);
}

async function github<T>(path: string, deps: Deps): Promise<T | null> {
  const res = await (deps.fetchImpl ?? fetch)(`${GITHUB_API}${path}`, {
    signal: deps.signal,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "anthonyl.im-preview-wait",
      ...(deps.token ? { Authorization: `Bearer ${deps.token}` } : {}),
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status} for ${path}`);
  return (await res.json()) as T;
}

function pullRequest(pr: number, deps: Deps) {
  const repo = deps.repo ?? DEFAULT_PREVIEW_REPO;
  return github<{ state?: string; head?: { sha?: string }; user?: { type?: string } }>(`/repos/${repo}/pulls/${pr}`, deps);
}

/** The pull request's head commit. */
export async function pullRequestHead(pr: number, deps: Deps = {}): Promise<string | null> {
  const pull = await pullRequest(pr, deps);
  return pull?.head?.sha ?? null;
}

/**
 * Only use the full project for callers such as the Clerk sign-in helper.
 * The preview waiter opts into the isolated project for bot-authored PRs.
 */
export async function findPreviewUrls(opts: { pr: number; botAuthor?: boolean } & Deps): Promise<string[]> {
  const repo = opts.repo ?? DEFAULT_PREVIEW_REPO;
  const path = `/repos/${repo}/issues/${opts.pr}/comments?per_page=100`;
  type Comment = { body?: string; user?: { login?: string; type?: string } };
  const found = new Set<string>();
  const project = opts.botAuthor ? BOT_PROJECT : MEMBER_PROJECT;
  for (let page = 1; ; page++) {
    const comments = await github<Comment[]>(page === 1 ? path : `${path}&page=${page}`, opts);
    if (!comments) break;
    for (const comment of comments) {
      if (comment.user?.type !== "Bot" || comment.user.login !== "railway-app[bot]") continue;
      const [legacy, ...sections] = (comment.body ?? "").split('<!-- railway-project-id="');
      // Before Railway added project markers, only the member project existed.
      if (!sections.length && !opts.botAuthor) {
        for (const origin of railwayOriginsIn(legacy)) found.add(origin);
      }
      for (const section of sections) {
        if (!section.startsWith(`${project}"`)) continue;
        for (const origin of railwayOriginsIn(section)) found.add(origin);
      }
    }
    if (comments.length < 100) break;
  }
  const usual = `https://${previewHostForPr(opts.pr)}`;
  return found.has(usual) ? [usual, ...[...found].filter((origin) => origin !== usual)] : [...found];
}

export class ObsoletePreviewError extends Error {}

/**
 * Wait until the pull request's preview serves `sha` (its head, when not
 * given). Rejects on timeout or with ObsoletePreviewError when the PR closes.
 */
export async function waitForPreview(
  opts: {
    pr: number;
    sha?: string;
    /** CI checks the current PR head, not a prior revision's deployment. */
    stopIfSuperseded?: boolean;
    /** Skip address discovery and poll this address. */
    url?: string;
    timeoutMs?: number;
    intervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } & Deps,
): Promise<PreviewReady> {
  const timeoutMs = opts.timeoutMs ?? 900_000;
  const intervalMs = opts.intervalMs ?? 5_000;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? Bun.sleep;
  const now = opts.now ?? Date.now;
  const deadline = now() + timeoutMs;
  const fixed = opts.url ? railwayOrigin(opts.url) : null;
  if (opts.url && !fixed) throw new Error(`not a Railway preview address: ${opts.url}`);

  let sha = opts.sha;
  let lastError = "not looked up";

  for (;;) {
    const signal = AbortSignal.timeout(10_000);
    const poll = { ...opts, signal };
    let lookupError: string | undefined;
    const pull = await pullRequest(opts.pr, poll).catch((err) => {
      lookupError = err instanceof Error ? err.message : String(err);
      return null;
    });
    if (pull?.state === "closed") {
      throw new ObsoletePreviewError(`preview not ready for PR ${opts.pr}: the pull request is closed. Railway removes closed PR previews.`);
    }
    if (opts.stopIfSuperseded && sha && pull?.head?.sha && !shaMatches(pull.head.sha, sha)) {
      throw new ObsoletePreviewError(`preview not ready for PR ${opts.pr}: ${sha.slice(0, 7)} was superseded by ${pull.head.sha.slice(0, 7)}.`);
    }
    sha ??= pull?.head?.sha;
    try {
      if (lookupError && !(fixed && sha)) {
        lastError = lookupError;
      } else if (!sha) {
        lastError = `could not read the head commit of PR ${opts.pr} from GitHub`;
      } else if (!fixed && !pull?.user?.type) {
        lastError = `could not read the author of PR ${opts.pr} from GitHub`;
      } else {
        const candidates = fixed ? [fixed] : await findPreviewUrls({ ...poll, botAuthor: pull?.user?.type === "Bot" });
        if (candidates.length === 0) lastError = "Railway's bot has not posted the preview's address yet";
        for (const url of candidates) {
          // A previous deployment can be asleep, offline or serving an HTML
          // error page. Give each posted origin its own chance to answer.
          let health: PreviewHealth;
          try {
            const res = await fetchImpl(`${url}/health`, {
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            health = (await res.json()) as PreviewHealth;
          } catch (error) {
            lastError = `${url}/health: ${error instanceof Error ? error.message : String(error)}`;
            continue;
          }
          if (health?.preview !== true) {
            lastError = `${url}/health does not say it is a preview`;
          } else if (typeof health.commit !== "string") {
            lastError = `${url}/health reports no commit`;
          } else if (!shaMatches(health.commit, sha)) {
            lastError = `${url} serves ${health.commit.slice(0, 7)}, want ${sha.slice(0, 7)}`;
          } else {
            return { pr: opts.pr, url, commit: health.commit, clerk: health.clerk };
          }
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (now() + intervalMs > deadline) break;
    await sleep(intervalMs);
  }

  throw new Error(
    `preview not ready for PR ${opts.pr} (${lastError}). ` +
      "Check PR Environments in the Railway project for this PR author (docs/pr-previews.md).",
  );
}
