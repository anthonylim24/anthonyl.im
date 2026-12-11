import { join } from "node:path";

/** Subset of Vite's `.vite/manifest.json` entry shape used for route preloading. */
export interface ViteManifestEntry {
  file: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
}

export type ViteManifest = Record<string, ViteManifestEntry>;

export interface RoutePreloadHints {
  /** Extra `<link rel="modulepreload">` hrefs for the route (excludes entry preloads already in index.html). */
  modulepreloads: string[];
  /** Extra `<link rel="preload" as="style">` hrefs for route-specific CSS chunks. */
  stylePreloads: string[];
  /** Concise HTTP `Link` header value (Early Hints) covering entry CSS, entry JS, and top route chunks. */
  linkHeader: string;
}

const ENTRY_KEY = "index.html";
/** Cap HTTP Link header items so Cloudflare 103 Early Hints stay compact. */
const MAX_LINK_HEADER_ITEMS = 8;
/** Cap injected route `<link rel="modulepreload">` tags to avoid flooding head with tiny icon chunks. */
const MAX_ROUTE_PRELOADS = 10;

const ROUTE_ENTRIES: Record<string, readonly string[]> = {
  lim: ["src/App.tsx"],
  lab: ["src/pages/Landing/Landing.tsx"],
  littlebite: ["src/pages/LittleBite/LittleBite.tsx"],
  "breathwork-home": [
    "src/breathflow/pages/BreathflowLayout.tsx",
    "src/breathflow/pages/HomePage.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "breathwork-session": [
    "src/breathflow/pages/BreathflowLayout.tsx",
    "src/breathflow/pages/SessionPage.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "breathwork-progress": [
    "src/breathflow/pages/BreathflowLayout.tsx",
    "src/breathflow/pages/ProgressPage.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "breathwork-settings": [
    "src/breathflow/pages/BreathflowLayout.tsx",
    "src/breathflow/pages/SettingsPage.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "trips-index": [
    "src/pages/Trips/TripsLayout.tsx",
    "src/pages/Trips/TripsIndex.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "trips-new": [
    "src/pages/Trips/TripsLayout.tsx",
    "src/pages/Trips/TripCreate.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "trips-join": [
    "src/pages/Trips/TripsLayout.tsx",
    "src/pages/Trips/TripJoin.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  "trips-workspace": [
    "src/pages/Trips/TripsLayout.tsx",
    "src/pages/Trips/TripWorkspace.tsx",
    "src/lib/clerkProvider.tsx",
  ],
  auth: ["src/pages/Auth/AuthPage.tsx", "src/lib/clerkProvider.tsx"],
};

export function routeKeyForPath(pathname: string): keyof typeof ROUTE_ENTRIES {
  const path = (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).toLowerCase();
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (path === "/lab") return "lab";
  if (path === "/littlebite") return "littlebite";
  if (path === "/sign-in" || path === "/sign-up") return "auth";
  if (under("/breathwork")) {
    if (path === "/breathwork/session") return "breathwork-session";
    if (path === "/breathwork/progress") return "breathwork-progress";
    if (path === "/breathwork/settings") return "breathwork-settings";
    return "breathwork-home";
  }
  if (under("/trips")) {
    if (path === "/trips") return "trips-index";
    if (path === "/trips/new") return "trips-new";
    if (under("/trips/join")) return "trips-join";
    return "trips-workspace";
  }
  return "lim";
}

function collectStaticClosure(manifest: ViteManifest, roots: readonly string[]): { js: string[]; css: string[] } {
  const visitedKeys = new Set<string>();
  const js: string[] = [];
  const css: string[] = [];
  const seenJs = new Set<string>();
  const seenCss = new Set<string>();

  const queue = [...roots];
  while (queue.length > 0) {
    const key = queue.shift()!;
    if (visitedKeys.has(key)) continue;
    visitedKeys.add(key);
    const entry = manifest[key];
    if (!entry) continue;
    if (entry.file && !seenJs.has(entry.file)) {
      seenJs.add(entry.file);
      js.push(`/${entry.file.replace(/^\/+/, "")}`);
    }
    if (entry.css) {
      for (const sheet of entry.css) {
        if (!seenCss.has(sheet)) {
          seenCss.add(sheet);
          css.push(`/${sheet.replace(/^\/+/, "")}`);
        }
      }
    }
    if (entry.imports) {
      for (const imp of entry.imports) {
        if (!visitedKeys.has(imp)) queue.push(imp);
      }
    }
  }
  return { js, css };
}

/**
 * Computes per-route modulepreload lists and HTTP `Link` headers from Vite's
 * `.vite/manifest.json`. Static imports only — lazy dynamic imports (like 3D
 * scenes or MapLibre) are never included.
 */
export function buildRoutePreloadMap(manifest: ViteManifest): Map<string, RoutePreloadHints> {
  const entry = manifest[ENTRY_KEY];
  const entryJs = entry?.file ? `/${entry.file.replace(/^\/+/, "")}` : null;
  const entryClosure = collectStaticClosure(manifest, [ENTRY_KEY]);
  const entryJsSet = new Set(entryClosure.js);
  const entryCssSet = new Set(entryClosure.css);

  const byRoute = new Map<string, RoutePreloadHints>();
  for (const [routeKey, roots] of Object.entries(ROUTE_ENTRIES)) {
    const closure = collectStaticClosure(manifest, roots);
    const modulepreloads = closure.js.filter((f) => !entryJsSet.has(f)).slice(0, MAX_ROUTE_PRELOADS);
    const stylePreloads = closure.css.filter((f) => !entryCssSet.has(f));

    const linkParts: string[] = [];
    for (const css of entryClosure.css) {
      linkParts.push(`<${css}>; rel=preload; as=style; crossorigin`);
    }
    for (const css of stylePreloads) {
      if (linkParts.length >= MAX_LINK_HEADER_ITEMS) break;
      linkParts.push(`<${css}>; rel=preload; as=style; crossorigin`);
    }
    if (entryJs && linkParts.length < MAX_LINK_HEADER_ITEMS) {
      linkParts.push(`<${entryJs}>; rel=modulepreload; crossorigin`);
    }
    for (const href of modulepreloads) {
      if (linkParts.length >= MAX_LINK_HEADER_ITEMS) break;
      linkParts.push(`<${href}>; rel=modulepreload; crossorigin`);
    }
    byRoute.set(routeKey, { modulepreloads, stylePreloads, linkHeader: linkParts.join(", ") });
  }
  return byRoute;
}

export function renderRoutePreloadTags(hints: RoutePreloadHints): string {
  const parts: string[] = [];
  for (const href of hints.stylePreloads) {
    parts.push(`\n    <link rel="preload" as="style" crossorigin href="${href}" />`);
  }
  for (const href of hints.modulepreloads) {
    parts.push(`\n    <link rel="modulepreload" crossorigin href="${href}" />`);
  }
  return parts.join("");
}

/**
 * Reads `.vite/manifest.json` from `dist` and returns a lookup for each path.
 * Memoised in production; gracefully returns null when no manifest is present.
 */
export function createRoutePreloader(dist: string, { memoise }: { memoise: boolean }) {
  let cached: Map<string, RoutePreloadHints> | null | undefined;
  return async function preloadsFor(pathname: string): Promise<RoutePreloadHints | null> {
    if (!memoise || cached === undefined) {
      try {
        const file = Bun.file(join(dist, ".vite", "manifest.json"));
        if (await file.exists()) {
          const manifest = (await file.json()) as ViteManifest;
          cached = buildRoutePreloadMap(manifest);
        } else {
          cached = null;
        }
      } catch {
        cached = null;
      }
    }
    if (!cached) return null;
    return cached.get(routeKeyForPath(pathname)) ?? null;
  };
}
