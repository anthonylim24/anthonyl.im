// Keeps earlier builds' hashed files in a new image, for two weeks.
//
// A tab left open across a deploy still asks for the old `/assets/*` names
// when it lazy-loads a sheet or the 3D view. An image holds one build, so
// without this those requests are 404s the moment a deploy goes live. The
// droplet deploy used to hard-link the live `dist/assets` into the next release;
// an image build cannot see the running container, so it asks the live site:
//
//   1. GET <site>/asset-manifest.json   what the live build has
//   2. download the files this build lacks that are younger than two weeks
//   3. write this build's own asset-manifest.json for the next build to read
//
// Run by the Dockerfile after `bun run build`:
//
//   bun /app/server/src/carryAssets.ts <dist-dir>
//
// It downloads only when CARRY_ASSETS_FROM names the site and the build is
// Railway's production one (a preview or a CI build must not depend on the
// live site). It never fails a build: whatever goes wrong, the image ships
// with its own files and the manifest says what it has.
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** Ceilings on what one build carries, so a runaway cannot fill the image. */
export const MAX_FILES = 3000;
export const MAX_BYTES = 300 * 1024 * 1024;

/**
 * `current`: the files this build produced. `carried`: older files kept, each
 * with the time it stopped being current (when the build after it was made).
 */
export type AssetManifest = {
  version: 1;
  builtAt: number;
  current: string[];
  carried: Record<string, number>;
};

/** A path under assets/ as Vite writes them: no traversal, no query, no dotfile. */
export function isAssetName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= 200 &&
    /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/.test(name)
  );
}

/** The live site's manifest, or null when it is absent or not one. */
export function parseManifest(value: unknown): AssetManifest | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  if (m.version !== 1 || !Array.isArray(m.current) || !m.carried || typeof m.carried !== "object") return null;
  const carried: Record<string, number> = {};
  for (const [name, at] of Object.entries(m.carried as Record<string, unknown>)) {
    if (isAssetName(name) && typeof at === "number" && Number.isFinite(at)) carried[name] = at;
  }
  return {
    version: 1,
    builtAt: typeof m.builtAt === "number" ? m.builtAt : 0,
    current: m.current.filter(isAssetName),
    carried,
  };
}

/**
 * Which of the live site's files this build should keep, newest first, each
 * with the time it stopped being current. A file the live build produced
 * stops being current now; one it was already carrying keeps its time.
 */
export function filesToCarry(
  previous: AssetManifest | null,
  current: ReadonlySet<string>,
  now: number,
): Array<{ name: string; since: number }> {
  if (!previous) return [];
  const wanted = new Map<string, number>();
  for (const [name, since] of Object.entries(previous.carried)) {
    // A time in the future is a clock or a forgery; treat it as just retired.
    wanted.set(name, Math.min(since, now));
  }
  for (const name of previous.current) wanted.set(name, now);
  return [...wanted]
    .filter(([name, since]) => !current.has(name) && now - since < KEEP_MS)
    .map(([name, since]) => ({ name, since }))
    .sort((a, b) => b.since - a.since || a.name.localeCompare(b.name))
    .slice(0, MAX_FILES);
}

async function listFiles(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(join(dir, entry.name), rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export type CarryResult = { current: number; carried: number; bytes: number; skipped: number; note?: string };

/**
 * Writes `<dist>/asset-manifest.json` and, when `site` is given, downloads
 * the live site's older files into `<dist>/assets`. Resolves whatever the
 * site answers; rejects only if the build's own files cannot be read.
 */
export async function carryAssets(opts: {
  dist: string;
  site?: string;
  now?: number;
  fetchImpl?: Fetch;
  log?: (line: string) => void;
}): Promise<CarryResult> {
  const now = opts.now ?? Date.now();
  const log = opts.log ?? (() => {});
  const fetchImpl: Fetch = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const assets = join(opts.dist, "assets");
  const current = (await listFiles(assets)).filter(isAssetName).sort();
  const manifest: AssetManifest = { version: 1, builtAt: now, current, carried: {} };
  const result: CarryResult = { current: current.length, carried: 0, bytes: 0, skipped: 0 };

  if (opts.site) {
    const site = opts.site.replace(/\/+$/, "");
    let previous: AssetManifest | null = null;
    try {
      const res = await fetchImpl(`${site}/asset-manifest.json?t=${now}`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) previous = parseManifest(await res.json());
      if (!previous) result.note = `no manifest at ${site} (HTTP ${res.status})`;
    } catch (err) {
      result.note = `could not read ${site}/asset-manifest.json: ${err instanceof Error ? err.message : String(err)}`;
    }

    const queue = filesToCarry(previous, new Set(current), now);
    let full = false;
    const worker = async () => {
      for (;;) {
        const next = queue.shift();
        if (!next || full) return;
        try {
          const res = await fetchImpl(`${site}/assets/${next.name}`, { signal: AbortSignal.timeout(30_000) });
          // A missing file must be a 404 there; HTML here would be the SPA
          // shell, and saving it under a script's name breaks that import.
          const type = res.headers.get("content-type") ?? "";
          if (!res.ok || type.includes("text/html")) {
            result.skipped++;
            continue;
          }
          const body = new Uint8Array(await res.arrayBuffer());
          if (result.bytes + body.byteLength > MAX_BYTES) {
            full = true;
            result.note = `stopped at ${MAX_BYTES} bytes`;
            return;
          }
          result.bytes += body.byteLength;
          const target = join(assets, next.name);
          await mkdir(dirname(target), { recursive: true });
          // wx: never replace a file of this build.
          await writeFile(target, body, { flag: "wx" });
          manifest.carried[next.name] = next.since;
          result.carried++;
        } catch {
          result.skipped++;
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }

  await writeFile(join(opts.dist, "asset-manifest.json"), JSON.stringify(manifest));
  log(
    `[carry-assets] ${result.current} files of this build, ${result.carried} carried over (${Math.round(result.bytes / 1024)} kB), ${result.skipped} skipped${result.note ? `; ${result.note}` : ""}`,
  );
  return result;
}

if (import.meta.main) {
  const dist = process.argv[2];
  const production = process.env.RAILWAY_ENVIRONMENT_NAME === "production";
  const site = production ? process.env.CARRY_ASSETS_FROM?.trim() || undefined : undefined;
  try {
    if (!dist || !(await stat(join(dist, "assets"))).isDirectory()) throw new Error("usage: carryAssets.ts <dist-dir>");
    if (!site) console.log("[carry-assets] not Railway's production build: writing the manifest only");
    await carryAssets({ dist, site, log: console.log });
  } catch (err) {
    // The image is still a whole build; only tabs open across the deploy lose out.
    console.warn(`[carry-assets] skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}
