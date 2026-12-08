import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEEP_MS, carryAssets, filesToCarry, isAssetName, parseManifest, type AssetManifest } from "./carryAssets";

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe("isAssetName", () => {
  test("accepts what Vite writes", () => {
    expect(isAssetName("index-mS9dRdJ8.js")).toBe(true);
    expect(isAssetName("fonts/inter_var-abc.woff2")).toBe(true);
  });
  test("rejects traversal, dotfiles, queries and non-strings", () => {
    for (const bad of ["../index.html", "a/../../b.js", ".env", "a/.b", "/abs.js", "a.js?x=1", "a b.js", "", 7, null]) {
      expect(isAssetName(bad)).toBe(false);
    }
  });
});

describe("parseManifest", () => {
  test("drops names and times that are not valid, and rejects other shapes", () => {
    expect(parseManifest({ version: 2, current: [], carried: {} })).toBeNull();
    expect(parseManifest("<!doctype html>")).toBeNull();
    expect(
      parseManifest({ version: 1, builtAt: 5, current: ["a.js", "../x"], carried: { "b.js": 3, "../y": 3, "c.js": "soon" } }),
    ).toEqual({ version: 1, builtAt: 5, current: ["a.js"], carried: { "b.js": 3 } });
  });
});

describe("filesToCarry", () => {
  const previous: AssetManifest = {
    version: 1,
    builtAt: NOW - DAY,
    current: ["kept-1.js", "gone-1.js"],
    carried: { "old-1.js": NOW - 3 * DAY, "ancient-1.js": NOW - KEEP_MS - 1, "future-1.js": NOW + DAY },
  };

  test("a file the live build made retires now; a carried one keeps its time; two weeks is the limit", () => {
    expect(filesToCarry(previous, new Set(["kept-1.js", "new-1.js"]), NOW)).toEqual([
      { name: "future-1.js", since: NOW },
      { name: "gone-1.js", since: NOW },
      { name: "old-1.js", since: NOW - 3 * DAY },
    ]);
  });

  test("nothing without a manifest", () => {
    expect(filesToCarry(null, new Set(), NOW)).toEqual([]);
  });
});

describe("carryAssets", () => {
  let dist: string;
  beforeEach(async () => {
    dist = await mkdtemp(join(tmpdir(), "carry-"));
    await mkdir(join(dist, "assets"));
    await writeFile(join(dist, "assets", "index-new.js"), "new");
    await writeFile(join(dist, "assets", "shared-1.js"), "this build's copy");
  });
  afterEach(() => rm(dist, { recursive: true, force: true }));

  const site = (files: Record<string, Response | (() => Response)>) => {
    const asked: string[] = [];
    const fetchImpl = async (url: string) => {
      const path = new URL(url).pathname;
      asked.push(path);
      const hit = files[path];
      if (!hit) return new Response("missing", { status: 404 });
      return typeof hit === "function" ? hit() : hit.clone();
    };
    return { asked, fetchImpl };
  };
  const js = (body: string) => new Response(body, { headers: { "content-type": "text/javascript" } });
  const manifestOf = async () => JSON.parse(await readFile(join(dist, "asset-manifest.json"), "utf8")) as AssetManifest;

  test("without a site it only writes this build's manifest", async () => {
    const result = await carryAssets({ dist, now: NOW });
    expect(result).toMatchObject({ current: 2, carried: 0 });
    expect(await manifestOf()).toEqual({ version: 1, builtAt: NOW, current: ["index-new.js", "shared-1.js"], carried: {} });
  });

  test("downloads the live site's older files and records when they retired", async () => {
    const { asked, fetchImpl } = site({
      "/asset-manifest.json": Response.json({
        version: 1,
        builtAt: NOW - DAY,
        current: ["index-old.js", "shared-1.js"],
        carried: { "sheet-older.js": NOW - 2 * DAY, "sheet-ancient.js": NOW - 15 * DAY },
      }),
      "/assets/index-old.js": js("old"),
      "/assets/sheet-older.js": js("older"),
    });
    const result = await carryAssets({ dist, site: "https://site.test/", now: NOW, fetchImpl });

    expect(result).toMatchObject({ current: 2, carried: 2, skipped: 0 });
    expect((await readdir(join(dist, "assets"))).sort()).toEqual(["index-new.js", "index-old.js", "shared-1.js", "sheet-older.js"]);
    expect(await readFile(join(dist, "assets", "index-old.js"), "utf8")).toBe("old");
    // A name both builds have is this build's file, never downloaded.
    expect(await readFile(join(dist, "assets", "shared-1.js"), "utf8")).toBe("this build's copy");
    expect(asked).not.toContain("/assets/shared-1.js");
    expect(asked).not.toContain("/assets/sheet-ancient.js");
    expect((await manifestOf()).carried).toEqual({ "index-old.js": NOW, "sheet-older.js": NOW - 2 * DAY });
  });

  test("skips a file the site no longer has, or answers with HTML for", async () => {
    const { fetchImpl } = site({
      "/asset-manifest.json": Response.json({ version: 1, builtAt: 0, current: ["gone.js", "shell.js", "ok.js"], carried: {} }),
      "/assets/shell.js": new Response("<!doctype html>", { headers: { "content-type": "text/html; charset=utf-8" } }),
      "/assets/ok.js": js("ok"),
    });
    const result = await carryAssets({ dist, site: "https://site.test", now: NOW, fetchImpl });
    expect(result).toMatchObject({ carried: 1, skipped: 2 });
    expect((await manifestOf()).carried).toEqual({ "ok.js": NOW });
  });

  test("a site that is down, or serves no manifest, still leaves a whole build", async () => {
    const down = await carryAssets({
      dist,
      site: "https://site.test",
      now: NOW,
      fetchImpl: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    expect(down.carried).toBe(0);
    expect(down.note).toContain("ECONNREFUSED");

    const html = await carryAssets({
      dist,
      site: "https://site.test",
      now: NOW,
      fetchImpl: async () => new Response("<!doctype html>", { status: 200 }),
    });
    expect(html.carried).toBe(0);
    expect((await manifestOf()).current).toEqual(["index-new.js", "shared-1.js"]);
  });
});
