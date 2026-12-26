// Per-route metadata for the SPA shell (frontend/index.html): title,
// description, link-preview card and the Home Screen install name. The server
// writes these into the HTML so crawlers that run no JavaScript see the right
// card; the inline route-metadata scripts in index.html then update the same
// tags in place. Keep their titles in step with `lib/routeMetadata.ts`.

type AppPreviewMeta = {
  title: string;
  description: string;
  imagePathOrUrl: string;
  imageAlt: string;
  /**
   * The short label under a Home Screen icon (`apple-mobile-web-app-title`,
   * `application-name`). iOS reads it at page load, before any script, so it
   * must be right in the HTML. Only `/trips*` is in the manifest's scope
   * (`trips.webmanifest`, which every page links); elsewhere Add to Home
   * Screen saves a shortcut to that page, so it carries that app's own name.
   */
  installName: string;
  /**
   * The Home Screen icon (`apple-touch-icon`), a public file. iOS reads it from
   * the HTML, so the server swaps it into index.html's link.
   */
  touchIcon: string;
};

// Preview cards are 1200×630 JPEGs in frontend/public, each the app's own
// scene with its title. Bump OG_VERSION when a card changes so social caches
// fetch the new one.
const OG_VERSION = "3";
const card = (name: string) => `/og-${name}.jpg?v=${OG_VERSION}`;

export const appPreviews = {
  landing: {
    title: "anthonyl.im — Applied intelligence lab",
    description:
      "Frontier models and the agents that put them to work — they plan before they act, stay inside the bounds you set, and verify every step.",
    imagePathOrUrl: card("landing"),
    installName: "anthonyl.im",
    touchIcon: "/apple-touch-icon.png",
    imageAlt: "“Intelligence you can hold to account.” beside a glass droplet in ultramarine brush strokes",
  },
  littlebite: {
    title: "Little Bite: Nib is made of what you eat",
    description:
      "A food journal for iPhone with a creature living in it. Log a meal, Nib eats it, and the food grows in as fur. Coming soon.",
    imagePathOrUrl: "/og-littlebite.jpg?v=dumpling-1",
    installName: "Little Bite",
    touchIcon: "/apple-touch-icon-littlebite.png",
    imageAlt: "Nib, a round creature with fur in the colors of its food, in a sunny meadow under the words Little Bite",
  },
  chatbot: {
    title: "Lim — Ask Anthony Lim's AI",
    description:
      "Meet Lim, a squishy jelly who answers for Anthony Lim. Ask about his work, projects, and engineering background.",
    imagePathOrUrl: card("chatbot"),
    installName: "Lim",
    touchIcon: "/apple-touch-icon.png",
    imageAlt: "Lim, a glossy coral jelly with big eyes, sitting on a mint rug beside jelly beans",
  },
  breathwork: {
    title: "BreathFlow — Guided breathing with a watercolor cat",
    description:
      "Research-backed breathing — box breathing, cyclic sighing, 4-7-8, resonance and more — paced by a hand-painted cat that breathes with you.",
    imagePathOrUrl: card("breathwork"),
    installName: "BreathFlow",
    touchIcon: "/apple-touch-icon.png",
    imageAlt: "A violet watercolor cat sitting in splashes of paint beside the BreathFlow wordmark",
  },
  trips: {
    title: "Trips — Plan trips on a map",
    description:
      "Plan trips on a live 3D map: let AI draft the days, pin every stop, and share the plan with whoever is coming.",
    imagePathOrUrl: card("trips"),
    installName: "Trips",
    touchIcon: "/apple-touch-icon-trips.png",
    imageAlt: "A squishy toy globe with a trip pin and a paper plane, under puffy clouds",
  },
} as const satisfies Record<string, AppPreviewMeta>;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const resolveImageUrl = (imagePathOrUrl: string, siteUrl: string): string =>
  imagePathOrUrl.startsWith("http")
    ? imagePathOrUrl
    : `${siteUrl}${imagePathOrUrl.startsWith("/") ? imagePathOrUrl : `/${imagePathOrUrl}`}`;

/** BreathFlow's pages share a card; each gets its own title. */
const breathworkPages: Record<string, string> = {
  "/breathwork/session": "Breathe",
  "/breathwork/progress": "Progress",
  "/breathwork/settings": "Settings",
};

/**
 * Matched as the router and the client's `getRouteMetadata` match: case and a
 * trailing slash ignored, an app's root and its children (`/Trips` is Trips,
 * `/tripsfoo` is not). shellMeta.test.ts pins the two together.
 */
export const getPreviewMetaForPath = (pathname: string): AppPreviewMeta => {
  const path = (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).toLowerCase();
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (path === "/lab") return appPreviews.landing;
  if (path === "/littlebite") return appPreviews.littlebite;
  if (under("/breathwork")) {
    const page = breathworkPages[path];
    return page ? { ...appPreviews.breathwork, title: `${page} · BreathFlow` } : appPreviews.breathwork;
  }
  if (under("/trips")) return appPreviews.trips;
  return appPreviews.chatbot;
};

export const stripExistingPreviewMeta = (html: string): string =>
  html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<meta\s+name=["']description["'][^>]*>\s*/i, "")
    .replace(/<meta\s+property=["']og:[^>]*>\s*/gi, "")
    .replace(/<meta\s+name=["']twitter:[^>]*>\s*/gi, "")
    .replace(/<meta\s+name=["']apple-mobile-web-app-title["'][^>]*>\s*/gi, "")
    .replace(/<meta\s+name=["']application-name["'][^>]*>\s*/gi, "")
    .replace(/<link\s+rel=["']canonical["'][^>]*>\s*/i, "");

const CHARSET = /<meta\s+charset=["']?[^"'>\s]+["']?\s*\/?>/i;
const TOUCH_ICON = /(<link\s+rel="apple-touch-icon"[^>]*\bhref=")[^"]*("[^>]*>)/i;
const BOOT_TEMPLATE = /<template\s+id="boot-([a-z]+)"[^>]*>[\s\S]*?<\/template>\s*/gi;

/** Which boot-screen templates a cold visit to `pathname` can use. */
export function bootWorldsForPath(pathname: string): ReadonlySet<string> {
  const path = (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).toLowerCase();
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (path === "/lab") return new Set(["lab"]);
  if (path === "/littlebite") return new Set(["littlebite"]);
  if (under("/breathwork")) return new Set(["breathwork", "auth"]);
  if (under("/trips") || under("/korea")) return new Set(["trips", "auth"]);
  if (path === "/sign-in" || path === "/sign-up") return new Set(["auth", "trips"]);
  return new Set(["lim"]);
}

/**
 * Drops `<template id="boot-*">` blocks for other apps from the initial HTML.
 * `index.html` embeds all six (~32 kB raw), while a cold visit only paints its
 * own world (and `lib/bootScreen.ts` gracefully skips missing templates on a
 * later cross-app navigation).
 */
export function trimBootTemplates(html: string, pathname: string): string {
  const keep = bootWorldsForPath(pathname);
  return html.replace(BOOT_TEMPLATE, (match, world: string) => (keep.has(world.toLowerCase()) ? match : ""));
}

/**
 * `template` is index.html already through `stripExistingPreviewMeta`. The
 * tags go straight after `<meta charset>`: ahead of the inline route-metadata
 * scripts, which then update them in place instead of racing a later copy.
 * With `canonical: false` (an address no page lives at) there is no
 * `og:url` or canonical link: neither may name a junk path as a page.
 */
export const injectPreviewMeta = (
  template: string,
  pathname: string,
  siteUrl: string,
  { canonical = true, headTags = "" }: { canonical?: boolean; headTags?: string } = {},
): string => {
  const preview = getPreviewMetaForPath(pathname);
  const pageUrl = `${siteUrl}${pathname || "/"}`;
  const imageUrl = resolveImageUrl(preview.imagePathOrUrl, siteUrl);
  const ogUrl = canonical ? `
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />` : "";
  const canonicalLink = canonical ? `
    <link rel="canonical" href="${escapeHtml(pageUrl)}" />` : "";
  const metaTags = `
    <title>${escapeHtml(preview.title)}</title>
    <meta name="description" content="${escapeHtml(preview.description)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Anthony Lim" />
    <meta property="og:title" content="${escapeHtml(preview.title)}" />
    <meta property="og:description" content="${escapeHtml(preview.description)}" />${ogUrl}
    <meta property="og:image" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeHtml(preview.imageAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(preview.title)}" />
    <meta name="twitter:description" content="${escapeHtml(preview.description)}" />
    <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
    <meta name="twitter:image:alt" content="${escapeHtml(preview.imageAlt)}" />
    <meta name="apple-mobile-web-app-title" content="${escapeHtml(preview.installName)}" />
    <meta name="application-name" content="${escapeHtml(preview.installName)}" />${canonicalLink}`;

  let page = trimBootTemplates(
    template.replace(TOUCH_ICON, (_link, open: string, close: string) => `${open}${preview.touchIcon}${close}`),
    pathname,
  );
  if (headTags) {
    page = page.replace(/<\/head>/i, (closeHead) => `${headTags}\n  ${closeHead}`);
  }
  // Replacer functions: a string replacement would expand `$&` / `$'` that
  // arrive in the request path (og:url, canonical).
  if (CHARSET.test(page)) return page.replace(CHARSET, (charset) => `${charset}${metaTags}`);
  return page.replace(/<head[^>]*>/i, (head) => `${head}${metaTags}`);
};
