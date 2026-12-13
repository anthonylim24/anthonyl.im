import { describe, expect, test } from "bun:test";
import {
  ObsoletePreviewError,
  findPreviewUrls,
  previewHostForPr,
  railwayOrigin,
  railwayOriginsIn,
  shaMatches,
  waitForPreview,
} from "./railwayPreview";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const URL_A = "https://anthonylim-anthonylim-pr-7.up.railway.app";
const RAILWAY = { login: "railway-app[bot]", type: "Bot" };
const BOT_URL = "https://bot-preview-anthonylim-pr-7.up.railway.app";
const BOT_COMMENT = `<!-- railway-project-id="5a83faa7-e639-498e-a4c9-94072a067904" railway-project-name="anthonyl-im-bot-previews" -->
[Web](${BOT_URL})`;
const MEMBER_COMMENT = `<!-- railway-project-id="6a76f13c-b1e8-405e-a11e-6758b90a300b" railway-project-name="anthonyl.im" -->
[Web](${URL_A})`;
const COMMENTS = "/issues/7/comments?per_page=100";

/** A fetch that answers from a table of URL suffix → JSON body (or status). */
function fakeFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((suffix) => url.endsWith(suffix));
    if (!key) return new Response("not found", { status: 404 });
    const body = routes[key];
    if (typeof body === "number") return new Response("", { status: body });
    return Response.json(body);
  }) as typeof fetch;
  return { impl, calls };
}

describe("railwayOrigin", () => {
  test("keeps only an https Railway-generated host", () => {
    expect(railwayOrigin(`${URL_A}/trips?x=1`)).toBe(URL_A);
    expect(railwayOrigin("http://anthonylim-pr-7.up.railway.app")).toBeNull();
    expect(railwayOrigin("https://anthonyl.im")).toBeNull();
    expect(railwayOrigin("https://up.railway.app")).toBeNull();
    expect(railwayOrigin("https://x.up.railway.app.evil.example")).toBeNull();
    expect(railwayOrigin("https://user:pw@x.up.railway.app")).toBeNull();
    expect(railwayOrigin("https://x.up.railway.app:8443")).toBeNull();
    expect(railwayOrigin("nonsense")).toBeNull();
    expect(railwayOrigin(undefined)).toBeNull();
  });

  test("railwayOriginsIn pulls each address out of a comment once", () => {
    expect(railwayOriginsIn(`Deployed to [site](${URL_A}) and ${URL_A}/health, not https://example.com`)).toEqual([URL_A]);
    expect(railwayOriginsIn("nothing here")).toEqual([]);
    expect(railwayOriginsIn(`${URL_A}.example.com ${URL_A}:8443 ${URL_A}@example.com`)).toEqual([]);
  });
});

test("shaMatches accepts a prefix of at least seven characters", () => {
  expect(shaMatches(SHA, SHA.slice(0, 7))).toBe(true);
  expect(shaMatches(SHA.slice(0, 12), SHA)).toBe(true);
  expect(shaMatches(SHA, "0123")).toBe(false);
  expect(shaMatches(SHA, "fffffff")).toBe(false);
});

test("previewHostForPr is the host Railway generates for the PR environment", () => {
  expect(`https://${previewHostForPr(7)}`).toBe(URL_A);
});

describe("findPreviewUrls", () => {
  test("finds Railway on later pages of a long review", async () => {
    const { impl } = fakeFetch({
      [COMMENTS]: Array(100).fill({ body: "review" }),
      [`${COMMENTS}&page=2`]: [{ user: RAILWAY, body: BOT_COMMENT }],
    });
    expect(await findPreviewUrls({ pr: 7, botAuthor: true, fetchImpl: impl })).toEqual([BOT_URL]);
  });

  test("the Clerk helper only sees the member project, even when the isolated build finishes first", async () => {
    const { impl } = fakeFetch({ [COMMENTS]: [{ user: RAILWAY, body: BOT_COMMENT }] });
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual([]);
  });

  test("selects the right project from a shared Railway comment", async () => {
    const { impl } = fakeFetch({ [COMMENTS]: [{ user: RAILWAY, body: `${BOT_COMMENT}\n${MEMBER_COMMENT}` }] });
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual([URL_A]);
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl, botAuthor: true })).toEqual([BOT_URL]);
  });

  test("only addresses Railway's bot posted, the usual generated host first", async () => {
    const { impl } = fakeFetch({
      [COMMENTS]: [
        { body: "https://mine.up.railway.app", user: { login: "someone", type: "User" } },
        { body: "see https://other-pr-7.up.railway.app", user: RAILWAY },
        { body: `Deployed to ${URL_A}`, user: RAILWAY },
      ],
    });
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual([URL_A, "https://other-pr-7.up.railway.app"]);
  });

  test("never trusts the generated host Railway's bot did not post", async () => {
    // Another Railway project may hold anthonylim-anthonylim-pr-<n>; the bot's comment is the record.
    const { impl, calls } = fakeFetch({
      [`/deployments?sha=${SHA}&per_page=30`]: [
        { id: 11, environment: "positive-expression / anthonyl.im-pr-7", creator: RAILWAY },
      ],
      [COMMENTS]: [{ body: "Deployed to https://renamed-pr-7.up.railway.app", user: RAILWAY }],
    });
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual(["https://renamed-pr-7.up.railway.app"]);
    expect(calls.some((url) => url.includes("/deployments"))).toBe(false);
  });

  test("a person's comment naming the generated host is not enough", async () => {
    const { impl } = fakeFetch({ [COMMENTS]: [{ body: URL_A, user: { login: "railway-fan", type: "User" } }] });
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual([]);
  });

  test("nothing posted yet is an empty list", async () => {
    const { impl } = fakeFetch({});
    expect(await findPreviewUrls({ pr: 7, fetchImpl: impl })).toEqual([]);
  });
});

describe("waitForPreview", () => {
  const github = {
    "/pulls/7": { user: { type: "User" }, head: { sha: SHA } },
    [COMMENTS]: [{ body: `Deployed to ${URL_A}`, user: RAILWAY }],
  };

  test("bot PRs wait for the isolated deployment even when the member project serves the same commit", async () => {
    const { impl, calls } = fakeFetch({
      "/pulls/7": { user: { type: "Bot" }, head: { sha: SHA } },
      [COMMENTS]: [
        { user: RAILWAY, body: MEMBER_COMMENT },
        { user: RAILWAY, body: BOT_COMMENT },
      ],
      [`${BOT_URL}/health`]: { preview: true, commit: SHA, clerk: "development" },
      [`${URL_A}/health`]: { preview: true, commit: SHA, clerk: "development" },
    });
    const result = await waitForPreview({ pr: 7, fetchImpl: impl, timeoutMs: 0 });
    expect(result).toEqual({ pr: 7, url: BOT_URL, commit: SHA, clerk: "development" });
    expect(calls).not.toContain(`${URL_A}/health`);
  });

  test("never defaults to the member project when GitHub fails to return the author", async () => {
    const { impl, calls } = fakeFetch({ ...github, "/pulls/7": { head: { sha: SHA } } });
    await expect(waitForPreview({ pr: 7, sha: SHA, fetchImpl: impl, timeoutMs: 0 })).rejects.toThrow(/author/);
    expect(calls).toHaveLength(1);
  });

  test("retains GitHub errors when reading the author", async () => {
    const { impl } = fakeFetch({ ...github, "/pulls/7": 503 });
    await expect(waitForPreview({ pr: 7, sha: SHA, fetchImpl: impl, timeoutMs: 0 })).rejects.toThrow(/GitHub returned HTTP 503/);
  });

  test("a broken first deployment cannot prevent a working preview from being checked", async () => {
    const next = "https://renamed-pr-7.up.railway.app";
    const { impl } = fakeFetch({
      ...github,
      [COMMENTS]: [{ user: RAILWAY, body: `${MEMBER_COMMENT} [Web](${next})` }],
      [`${next}/health`]: { preview: true, commit: SHA },
    });
    const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]) === `${URL_A}/health`) return new Response("<html>offline</html>");
      return impl(...args);
    }) as typeof fetch;
    expect(await waitForPreview({ pr: 7, fetchImpl, timeoutMs: 0 })).toMatchObject({ url: next });
  });

  test("reports a failed comment lookup separately from a missing Railway address", async () => {
    const { impl } = fakeFetch({ ...github, [COMMENTS]: 403 });
    await expect(waitForPreview({ pr: 7, fetchImpl: impl, timeoutMs: 0 })).rejects.toThrow(/GitHub returned HTTP 403/);
  });

  test("resolves once /health reports the head commit", async () => {
    let polls = 0;
    const { impl } = fakeFetch(github);
    const fetchImpl = (async (input: string | URL | Request) => {
      if (String(input) === `${URL_A}/health`) {
        polls += 1;
        return Response.json({ status: "ok", preview: true, commit: polls < 3 ? "fffffffffff" : SHA, clerk: "development" });
      }
      return impl(input);
    }) as typeof fetch;
    const ready = await waitForPreview({ pr: 7, fetchImpl, sleep: async () => {}, intervalMs: 1, timeoutMs: 1000 });
    expect(ready).toEqual({ pr: 7, url: URL_A, commit: SHA, clerk: "development" });
    expect(polls).toBe(3);
  });

  test("fails as soon as GitHub reports the pull request is closed", async () => {
    const { impl, calls } = fakeFetch({ "/pulls/7": { state: "closed", head: { sha: SHA } } });
    await expect(waitForPreview({ pr: 7, sha: SHA, fetchImpl: impl })).rejects.toThrow(/pull request is closed/);
    expect(calls).toEqual(["https://api.github.com/repos/anthonylim24/anthonyl.im/pulls/7"]);
  });

  test("reports an obsolete wait when the requested head changes during CI polling", async () => {
    const newer = "f".repeat(40);
    const { impl, calls } = fakeFetch({
      ...github,
      "/pulls/7": { state: "open", head: { sha: newer } },
      "/health": { status: "ok", preview: true, commit: SHA },
    });
    const opts = { pr: 7, sha: SHA, url: URL_A, fetchImpl: impl };
    await expect(waitForPreview({ ...opts, stopIfSuperseded: true })).rejects.toBeInstanceOf(ObsoletePreviewError);
    expect(calls).toEqual(["https://api.github.com/repos/anthonylim24/anthonyl.im/pulls/7"]);
    expect(await waitForPreview(opts)).toMatchObject({ commit: SHA });
  });

  test("keeps waiting through lookup errors and no posted address until the pull request closes", async () => {
    let polls = 0;
    let clock = 0;
    const { impl } = fakeFetch({ [COMMENTS]: [] });
    const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
      if (!String(args[0]).endsWith("/pulls/7")) return impl(...args);
      polls += 1;
      if (polls === 1) throw new Error("network error");
      if (polls === 2) return new Response("", { status: 503 });
      return Response.json({ state: polls === 3 ? "open" : "closed" });
    }) as typeof fetch;

    await expect(
      waitForPreview({
        pr: 7,
        sha: SHA,
        stopIfSuperseded: true,
        fetchImpl,
        sleep: async (ms) => { clock += ms; },
        now: () => clock,
        intervalMs: 10,
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/pull request is closed/);
    expect(clock).toBe(30);
  });

  test("times out with the last reason", async () => {
    const { impl } = fakeFetch({ ...github, "/health": { status: "ok", preview: true } });
    let clock = 0;
    await expect(
      waitForPreview({
        pr: 7,
        fetchImpl: impl,
        sleep: async (ms) => { clock += ms; },
        now: () => clock,
        intervalMs: 10,
        timeoutMs: 30,
      }),
    ).rejects.toThrow(/reports no commit/);
  });

  test("production answering at the address is not a preview", async () => {
    const { impl } = fakeFetch({ ...github, "/health": { status: "ok", commit: SHA } });
    await expect(
      waitForPreview({ pr: 7, fetchImpl: impl, sleep: async () => {}, intervalMs: 10, timeoutMs: 5 }),
    ).rejects.toThrow(/does not say it is a preview/);
  });

  test("refuses an address that is not Railway's", async () => {
    await expect(waitForPreview({ pr: 7, url: "https://anthonyl.im" })).rejects.toThrow(/not a Railway preview address/);
  });
});
