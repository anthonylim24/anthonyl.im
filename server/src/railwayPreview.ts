// Finding and waiting for a pull request's preview (docs/pr-previews.md).
//
// Railway deploys each same-repo pull request to an environment of its own,
// named `anthonyl.im-pr-<n>`, on a generated `*.up.railway.app` host. It
// records a GitHub deployment for that environment on the head commit, but
// the deployment's links point at Railway's dashboard, not at the app; its
// bot's comment on the pull request does carry the address. The
// host is built from the service and environment names
// (`previewHostForPr`), so the address is that name once GitHub shows Railway
// deployed the pull request's environment, and `/health` there must then say
// it is a preview serving the pull request's commit.

const GITHUB_API = "https://api.github.com";
const RAILWAY_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.up\.railway\.app$/;
const RAILWAY_URL_RE = /https:\/\/[a-z0-9][a-z0-9-]*\.up\.railway\.app\b/gi;

export const DEFAULT_PREVIEW_REPO = "anthonylim24/anthonyl.im";

/**
 * The host Railway generates for a pull request's environment:
 * `<service>-<environment>`, each reduced to letters, digits and hyphens, so
 * service `anthonyl.im` in environment `anthonyl.im-pr-7` is
 * `anthonylim-anthonylim-pr-7`. Renaming the Railway service changes this.
 */
export function previewHostForPr(pr: number): string {
  return `anthonylim-anthonylim-pr-${pr}.up.railway.app`;
}

/** Whether a GitHub deployment is Railway's, for this pull request's environment. */
export function isRailwayPrDeployment(
  deployment: { environment?: string; creator?: { login?: string; type?: string } },
  pr: number,
): boolean {
  if (deployment.creator?.type !== "Bot" || !/^railway/i.test(deployment.creator.login ?? "")) return false;
  return new RegExp(`(^|[^0-9a-z])pr-${pr}$`, "i").test(deployment.environment?.trim() ?? "");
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
  if (!res.ok) return null;
  return (await res.json()) as T;
}

function pullRequest(pr: number, deps: Deps) {
  const repo = deps.repo ?? DEFAULT_PREVIEW_REPO;
  return github<{ state?: string; head?: { sha?: string } }>(`/repos/${repo}/pulls/${pr}`, deps);
}

/** The pull request's head commit. */
export async function pullRequestHead(pr: number, deps: Deps = {}): Promise<string | null> {
  const pull = await pullRequest(pr, deps);
  return pull?.head?.sha ?? null;
}

/**
 * Candidate addresses for a pull request's preview, most trustworthy first:
 * the generated host, once GitHub holds a deployment Railway's app recorded
 * for the pull request's environment on this commit; then any address in the
 * comment Railway's bot leaves on the pull request. A person's comment is
 * never read. Empty until Railway has started deploying the commit.
 */
export async function findPreviewUrls(opts: { pr: number; sha: string } & Deps): Promise<string[]> {
  const repo = opts.repo ?? DEFAULT_PREVIEW_REPO;
  const found: string[] = [];
  const add = (origin: string | null) => {
    if (origin && !found.includes(origin)) found.push(origin);
  };

  const deployments = await github<
    Array<{ id: number; environment?: string; creator?: { login?: string; type?: string } }>
  >(`/repos/${repo}/deployments?sha=${encodeURIComponent(opts.sha)}&per_page=30`, opts);
  if ((deployments ?? []).some((deployment) => isRailwayPrDeployment(deployment, opts.pr))) {
    add(`https://${previewHostForPr(opts.pr)}`);
  }

  const comments = await github<Array<{ body?: string; user?: { login?: string; type?: string } }>>(
    `/repos/${repo}/issues/${opts.pr}/comments?per_page=100`,
    opts,
  );
  for (const comment of comments ?? []) {
    if (comment.user?.type !== "Bot" || !/^railway/i.test(comment.user.login ?? "")) continue;
    for (const origin of railwayOriginsIn(comment.body ?? "")) add(origin);
  }
  return found;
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
    const pull = await pullRequest(opts.pr, poll).catch(() => null);
    if (pull?.state === "closed") {
      throw new ObsoletePreviewError(`preview not ready for PR ${opts.pr}: the pull request is closed. Railway removes closed PR previews.`);
    }
    if (opts.stopIfSuperseded && sha && pull?.head?.sha && !shaMatches(pull.head.sha, sha)) {
      throw new ObsoletePreviewError(`preview not ready for PR ${opts.pr}: ${sha.slice(0, 7)} was superseded by ${pull.head.sha.slice(0, 7)}.`);
    }
    sha ??= pull?.head?.sha;
    try {
      if (!sha) {
        lastError = `could not read the head commit of PR ${opts.pr} from GitHub`;
      } else {
        const candidates = fixed ? [fixed] : await findPreviewUrls({ ...poll, sha });
        if (candidates.length === 0) lastError = "GitHub shows no Railway deployment of this commit yet";
        for (const url of candidates) {
          const res = await fetchImpl(`${url}/health`, { cache: "no-store", signal });
          if (!res.ok) {
            lastError = `${url}/health answered ${res.status}`;
            continue;
          }
          const health = (await res.json()) as PreviewHealth;
          if (health.preview !== true) {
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
      "Railway builds a preview only for a same-repository pull request from a project member, " +
      "and only while PR Environments is on (docs/pr-previews.md).",
  );
}
