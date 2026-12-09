// What the SPA has a page for, so the server can tell a page from a miss.
// The shell still answers a miss (the client's SiteNotFound renders), but as
// a 404 that search engines drop, and a scanner's probe gets no shell at all.

/**
 * The routes in frontend/src/AppRoutes.tsx other than its final catch-all
 * (`SiteNotFound`). `/x/*` also matches `/x`, as the router's does. The
 * retired `/trips/korea-2026/*` addresses fall under `/trips/*`.
 * clientRoutes.test.ts reads AppRoutes.tsx and fails when the two differ.
 */
export const CLIENT_ROUTES = [
  "/",
  "/lab",
  "/littlebite",
  "/chatbot",
  "/breathwork/*",
  "/korea/*",
  "/trips/*",
  "/sign-in",
  "/sign-up",
] as const

/**
 * Whether a route other than the catch-all renders `pathname`. Matched as the
 * router matches: case and a trailing slash ignored, a prefix only as whole
 * path segments.
 */
export function isClientRoute(pathname: string): boolean {
  const path = (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).toLowerCase()
  return CLIENT_ROUTES.some((route) => {
    if (!route.endsWith("/*")) return path === route
    const base = route.slice(0, -2)
    return path === base || path.startsWith(`${base}/`)
  })
}

// Server-side files and folders that no page of this site is named like:
// what vulnerability scanners ask for.
const PROBE_EXT =
  /\.(?:php\d?|phtml|aspx?|ashx|asmx|jsp|cgi|pl|env|log|ini|conf|cfg|bak|old|orig|save|swp|sql|sqlite3?|db|ya?ml|toml|tar|tgz|gz|zip|rar|7z|git|htaccess|htpasswd)$/i
const PROBE_DIR = /^\/(?:wp-admin|wp-content|wp-includes|cgi-bin|node_modules)(?:\/|$)/i

/**
 * A path no visitor follows: a dot-file or dot-folder (`/.env`, `/.git/config`),
 * a Vite dev-server internal (`/@id/…`, `/@fs/…`, `/@vite/client`), a
 * server-side file type (`.php`, `.log`, `.sql`) or a CMS folder. Answered
 * with a small plain 404 instead of the 46 kB shell.
 */
export function isProbePath(pathname: string): boolean {
  if (pathname.startsWith("/@")) return true
  if (pathname.split("/").some((segment) => segment.length > 1 && segment.startsWith("."))) return true
  return PROBE_EXT.test(pathname) || PROBE_DIR.test(pathname)
}
