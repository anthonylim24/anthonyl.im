import { join } from "node:path";
import type { Context, Hono } from "hono";
import { serveStatic } from "@hono/bun";
import { isClientRoute, isProbePath } from "./clientRoutes";
import { createRoutePreloader, renderRoutePreloadTags } from "./routePreloads";
import { injectPreviewMeta, stripExistingPreviewMeta } from "./shellMeta";
import { STATIC_PAGES } from "./staticPages";

const ASSET_EXT_RE =
  /\.(?:css|gif|ico|jpe?g|js|json|map|mjs|png|svg|txt|wasm|webmanifest|webp|woff2?|xml)$/i;
const LONG_PUBLIC_RE = /^\/(?:littlebite|draco|basis|icons)\//;

/**
 * Whether a path with no file behind it gets the SPA shell. A missing bundle,
 * API path or file with a static extension is a 404 instead: HTML served as
 * JavaScript breaks lazy imports, and the service worker would cache it.
 */
export function shouldSpaFallback(rest: string): boolean {
  if (!rest || rest.endsWith("/")) return true;
  if (rest.startsWith("assets/")) return false;
  if (rest === "api" || rest.startsWith("api/")) return false;
  return !ASSET_EXT_RE.test(rest);
}

/**
 * Reads text files from the built frontend. With `memoise`, each file is read
 * (and transformed) once and kept: in production `dist/` only changes on a
 * deploy, and a deploy restarts the process. Without it every call reads the
 * disk, so a rebuild under `bun --watch` shows without a restart. A failed
 * read is never cached.
 */
export function createDistReader(dir: string, { memoise }: { memoise: boolean }) {
  const cache = new Map<string, string>();
  return async function readDist(file: string, transform: (text: string) => string = (text) => text): Promise<string> {
    const hit = cache.get(file);
    if (hit !== undefined) return hit;
    const text = transform(await Bun.file(join(dir, file)).text());
    if (memoise) cache.set(file, text);
    return text;
  };
}

/**
 * The built site under `dist`: the service worker, hashed bundles, the static
 * pages, public files and the SPA shell, with the legacy redirects. Mount it
 * after every API route.
 */
export function mountSite(app: Hono, { dist, siteUrl, memoise }: { dist: string; siteUrl: string; memoise: boolean }) {
  // In production dist/ only changes on a deploy, which restarts the process,
  // so each file is read once. In development every request reads the disk.
  const readDist = createDistReader(dist, { memoise });
  const preloadsFor = createRoutePreloader(dist, { memoise });

  // `/sw.js` MUST be served fresh on every request — the browser only updates
  // the service worker when it detects a byte-difference in the SW script, so
  // a cached SW means deploys never roll out. We route it explicitly before the
  // static-asset middleware so we can set our own headers.
  app.get("/sw.js", async (c) => {
    c.header("Cache-Control", "no-cache, no-store, must-revalidate");
    c.header("Pragma", "no-cache");
    c.header("Service-Worker-Allowed", "/");
    c.header("Content-Type", "application/javascript; charset=utf-8");
    return c.body(await readDist("sw.js"));
  });

  // Twilio SMS proof-of-consent page — static HTML (no SPA shell) so compliance
  // crawlers that do not execute JS still see the full opt-in disclosure.
  app.get("/sms-consent", async (c) => {
    const file = Bun.file(join(dist, STATIC_PAGES["/sms-consent"]));
    if (!(await file.exists())) {
      return c.text("SMS consent page not found", 404);
    }
    c.header("Cache-Control", "no-cache, no-store, must-revalidate");
    c.header("Pragma", "no-cache");
    c.header("Content-Type", "text/html; charset=utf-8");
    return c.html(await file.text());
  });

  // Serve static assets — content-hashed bundles get long-cache so the new
  // bundle hashes (the only files referenced by the fresh index.html) are
  // immutable + browser-cached, while the entry HTML stays no-cache below.
  app.use(
    "/assets/*",
    serveStatic({
      root: dist,
      onFound: (_, c) => {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
  // A hashed bundle that is not on disk must be a 404, never the SPA shell: a
  // tab left open across a deploy asks for old chunk names, and HTML served as
  // JavaScript fails the import with no way to tell why (and the service
  // worker would cache it).
  app.all("/assets/*", (c) => {
    c.header("Cache-Control", "no-cache, no-store, must-revalidate");
    return c.text("Not found", 404);
  });
  // The SPA shell, with per-route title / description / preview card. The HTML
  // itself must never be long-cached — it references hashed asset filenames that
  // change on every build, so a stale index.html would point at deleted bundles.
  // Each request renders its own (og:url and canonical carry the path): a
  // render is a few string replaces, cheaper to redo than to hold per path.
  // An address no page lives at still gets the shell, so the client's
  // SiteNotFound renders, but as a 404 kept out of search, with no canonical
  // naming the junk path (and the service worker does not store it).
  const spaShell = async (c: Context, { found = true }: { found?: boolean } = {}) => {
    const template = await readDist("index.html", stripExistingPreviewMeta);
    const hints = found ? await preloadsFor(c.req.path) : null;
    const headTags = hints ? renderRoutePreloadTags(hints) : "";
    const html = injectPreviewMeta(template, c.req.path, siteUrl, { canonical: found, headTags });
    c.header("Cache-Control", "no-cache, no-store, must-revalidate");
    c.header("Pragma", "no-cache");
    c.header("Expires", "0");
    if (hints?.linkHeader) c.header("Link", hints.linkHeader);
    if (found) return c.html(html);
    c.header("X-Robots-Tag", "noindex");
    return c.html(html, 404);
  };
  // Plain HTML, readable without JavaScript, because Google's OAuth branding
  // review fetches these URLs and does not run the SPA. (/sms-consent has its
  // own no-store route above.)
  for (const [path, file] of Object.entries(STATIC_PAGES)) {
    if (path === "/sms-consent") continue;
    app.get(path, async (c) => {
      c.header("Cache-Control", "no-cache");
      return c.html(await readDist(file));
    });
  }
  // "/" is Lim. Registered ahead of serveStatic, which would otherwise answer
  // it with the raw index.html (no preview meta, no no-store).
  app.get("/", (c) => spaShell(c));
  // Baked art and third-party decoders (/littlebite/*, /draco/*, /basis/*,
  // /icons/*) rarely change, so cache them for 24h with a 7d SWR window.
  // Top-level mutable public files (favicons, cards, manifests, legal.css)
  // keep a 1h max-age so updates roll out promptly.
  app.use(
    "*",
    serveStatic({
      root: dist,
      onFound: (path, c) => {
        if (path.endsWith(".html")) return;
        if (LONG_PUBLIC_RE.test(c.req.path)) {
          c.header("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
        } else {
          c.header("Cache-Control", "public, max-age=3600");
        }
      },
    }),
  );

  // Lim used to live at /chatbot; it is the home page now.
  app.get("/chatbot", (c) => c.redirect("/", 301));
  app.get("/chatbot/", (c) => c.redirect("/", 301));

  // The Korea dossier and its seeded trip are gone. An installed copy of the
  // old Korea app still starts at /trips/korea-2026. Nothing from the path
  // goes into Location.
  for (const path of ["/korea", "/korea/*", "/trips/korea-2026", "/trips/korea-2026/*"]) {
    app.get(path, (c) => c.redirect("/trips", 301));
  }

  // Serve index.html for all other routes (SPA fallback), but a missing file
  // with a static extension is a 404: an old favicon or card answered with
  // HTML gets cached as that file. No app route ends in one of these. A
  // scanner's probe (`/.env`, `/wp-login.php`, `/@fs/…`) outside every app
  // route gets the same small 404, and any other unknown address the shell
  // as a 404 (clientRoutes.ts).
  app.get("*", async (c) => {
    const path = c.req.path;
    if (shouldSpaFallback(path.slice(1))) {
      if (isClientRoute(path)) return spaShell(c);
      if (!isProbePath(path)) return spaShell(c, { found: false });
    }
    c.header("Cache-Control", "no-cache, no-store, must-revalidate");
    return c.text("Not found", 404);
  });
}
