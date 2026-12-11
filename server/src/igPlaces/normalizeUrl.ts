const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);

/** True for an https URL on one of Instagram's own hosts. */
export function isInstagramHost(u: URL): boolean {
  return u.protocol === 'https:' && IG_HOSTS.has(u.hostname.toLowerCase());
}

// A post lives at /{p|reel|reels|tv}/{shortcode}, optionally behind a
// /{username}/ prefix (newer share links), with
// anything after the shortcode (/embed/, /c/123/, …) being a view of the
// same post.
const POST_PATH = /^\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)(?:\/.*)?$/;

// A share link, /share/{kind}/{token}, names no post itself: its token is
// not the post's shortcode, and only Instagram's redirect says which post it
// leads to.
const SHARE_PATH = /^\/share\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)(?:\/.*)?$/;

const SHORTCODE = /\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/;

/**
 * The post's shortcode from any Instagram post URL (any of the four kinds,
 * with or without a prefix, suffix, query or hash); '' when there is none.
 * Never throws: callers pass stored, cached and partial URLs.
 */
export function shortcodeOf(url: string): string {
  if (/\/share\/(?:p|reel|reels|tv)\//.test(url)) return '';
  return SHORTCODE.exec(url)?.[1] ?? '';
}

/** True for a canonical share link (`https://www.instagram.com/share/…`). */
export function isShareLink(url: string): boolean {
  return url.startsWith('https://www.instagram.com/share/');
}

/** True when the URL names one Instagram post that the importer can read. */
export function isInstagramUrl(input: string): boolean {
  try {
    normalizeInstagramUrl(input);
    return true;
  } catch {
    return false;
  }
}

/**
 * Canonical form of a post URL, used as the job's dedupe key:
 * `https://www.instagram.com/{p|reel|reels|tv}/{shortcode}`. Every query
 * parameter and hash is dropped (they are tracking or view state, and keeping
 * any of them let the same post queue twice). No trailing slash, so keys
 * stored before this canonical form existed still match for clean URLs.
 * A share link stays one: `https://www.instagram.com/share/{kind}/{token}`.
 * Throws for anything that is not one https post: profiles, stories, other
 * hosts.
 */
export function normalizeInstagramUrl(input: string): string {
  const u = new URL(input.trim());
  if (u.protocol !== 'https:') throw new Error(`not an https url: ${input}`);
  if (!IG_HOSTS.has(u.hostname.toLowerCase())) throw new Error(`not an instagram url: ${input}`);
  const share = SHARE_PATH.exec(u.pathname);
  if (share) return `https://www.instagram.com/share/${share[1]}/${share[2]}`;
  const match = POST_PATH.exec(u.pathname);
  if (!match) throw new Error(`not an instagram post: ${input}`);
  const [, kind, shortcode] = match;
  return `https://www.instagram.com/${kind}/${shortcode}`;
}
