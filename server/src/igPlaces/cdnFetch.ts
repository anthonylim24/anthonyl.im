// Instagram media addresses come from scrapers, yt-dlp and a rendered embed
// page, none of which we control. Every media download goes through here so
// the worker only ever talks to Instagram's CDN, redirects included.

/** Hosts Instagram serves media from. Nothing else is ever fetched. */
const CDN_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;
const MAX_REDIRECTS = 5;

/** The address, normalised, when it is HTTPS on Instagram's CDN; otherwise null. */
export function cdnUrl(raw: string | null | undefined, base?: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, base);
    return url.protocol === 'https:' && !url.username && !url.password && CDN_HOST.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

function hostOf(raw: string, base?: string): string {
  try {
    return new URL(raw, base).hostname || 'unknown host';
  } catch {
    return 'unparseable address';
  }
}

/**
 * `fetch` for Instagram media: refuses any address off the CDN before
 * sending anything, and follows redirects one hop at a time so a CDN answer
 * cannot bounce the request somewhere else.
 */
export async function fetchFromCdn(raw: string, init: RequestInit = {}, f: typeof fetch = fetch): Promise<Response> {
  let url = cdnUrl(raw);
  if (!url) throw new Error(`refused media address on ${hostOf(raw)}: not Instagram's CDN`);
  for (let hops = 0; ; hops++) {
    const res = await f(url, { ...init, redirect: 'manual' });
    if (res.status < 300 || res.status > 399 || res.status === 304) return res;
    await res.body?.cancel().catch(() => {});
    const location = res.headers.get('location');
    if (!location) throw new Error(`media redirect ${res.status} with no location`);
    if (hops >= MAX_REDIRECTS) throw new Error(`media download: more than ${MAX_REDIRECTS} redirects`);
    const next = cdnUrl(location, url);
    if (!next) throw new Error(`refused media redirect to ${hostOf(location, url)}: not Instagram's CDN`);
    url = next;
  }
}
