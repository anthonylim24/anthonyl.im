import { NonRetryableError, RetryableError } from './types';
import { isInstagramHost, isShareLink, normalizeInstagramUrl } from './normalizeUrl';

// A share link, https://www.instagram.com/share/{kind}/{token}, answers with
// a redirect to the post it was made for (/reel/{shortcode}/?igsh=…). Only
// that answer says which post the job is for, so it is read here, from
// Instagram itself, before any scraper is asked.

const MAX_HOPS = 4;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export interface ShareLinkDeps {
  fetch?: typeof fetch;
}

/** The canonical post address a canonical share link leads to. Every request
 *  goes to www.instagram.com: a hop is followed only while it is another
 *  share link, and anything else must be an Instagram post. */
export function createShareLinkResolver(deps: ShareLinkDeps = {}) {
  const f = deps.fetch ?? fetch;
  return async function resolveShareLink(shareUrl: string, signal?: AbortSignal): Promise<string> {
    let current = normalizeInstagramUrl(shareUrl);
    if (!isShareLink(current)) throw new NonRetryableError(`not a share link: ${shareUrl}`);
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      let res: Response;
      try {
        res = await f(current, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch (err) {
        throw new RetryableError(`share link ${current}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (res.status === 429 || res.status >= 500) {
        void res.body?.cancel().catch(() => {});
        throw new RetryableError(`share link ${current}: instagram ${res.status}`);
      }
      let next: Hop | null = null;
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
        next = hopOf(res.headers.get('location'), current);
      } else if (res.ok) {
        next = hopOf(canonicalOf(await readCapped(res)), current);
      } else {
        void res.body?.cancel().catch(() => {});
      }
      if (!next) throw new NonRetryableError(`share link ${current} leads to no post (instagram ${res.status})`);
      if (!isShareLink(next.post)) return next.post;
      // Another share link is asked for exactly as Instagram named it: its
      // slash or query may be all that differs from this one.
      current = next.href;
    }
    throw new NonRetryableError(`share link ${shareUrl} redirects too many times`);
  };
}

interface Hop {
  /** Canonical post or share link. */
  post: string;
  /** The https Instagram address to ask next, as given. */
  href: string;
}

/** Where `target`, read against `base`, leads: an Instagram post or share
 *  link, directly or as the `next=` of Instagram's own login wall. null for
 *  anything else. */
function hopOf(target: string | null | undefined, base: string): Hop | null {
  if (!target) return null;
  let u: URL;
  try { u = new URL(target, base); } catch { return null; }
  try { return { post: normalizeInstagramUrl(u.href), href: u.href }; } catch { /* maybe a login wall */ }
  if (!isInstagramHost(u) || !u.pathname.startsWith('/accounts/login')) return null;
  const after = u.searchParams.get('next');
  if (!after?.startsWith('/')) return null;
  try {
    const next = new URL(after, 'https://www.instagram.com');
    return { post: normalizeInstagramUrl(next.href), href: next.href };
  } catch { return null; }
}

function canonicalOf(html: string): string | null {
  for (const tag of html.match(/<(?:link|meta)\b[^>]*>/gi) ?? []) {
    if (!/\brel=["']canonical["']|\bproperty=["']og:url["']/i.test(tag)) continue;
    const value = /\b(?:href|content)=["']([^"']+)["']/i.exec(tag)?.[1];
    if (value) return value.replace(/&amp;/g, '&');
  }
  return null;
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < MAX_PAGE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES));
}
