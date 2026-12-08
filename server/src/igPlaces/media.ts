// server/src/igPlaces/media.ts
import type { PostPayload, StoredMedia } from './types';

// A post's pictures, kept. Instagram's own media addresses are signed and
// stop working within hours, so the importer copies a small version of each
// picture (a video's cover frame for a video) into a private storage bucket
// while the addresses are fresh, and the app shows those copies from
// `/api/ig-media/<shortcode>/<n>.jpg`. Videos themselves are never copied.

export const MEDIA_BUCKET = 'ig-media';
/** Pictures kept per post: enough for a strip, small enough to store freely. */
export const MAX_MEDIA = 4;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8_000;
/** Longest edge of a kept picture: sharp at 2× on a card, a tenth of the original's weight. */
const KEPT_EDGE = 720;

const SHORTCODE = /^[A-Za-z0-9_-]{4,64}$/;
/** Hosts Instagram serves media from. Nothing else is ever fetched. */
const CDN_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

export const isShortcode = (value: string) => SHORTCODE.test(value);

/** The picture to keep for a media item: the image, or a video's cover. Null when there is none to trust. */
function pictureUrl(item: { type: string; url: string; thumbnail?: string }): string | null {
  const raw = item.type === 'video' ? item.thumbnail : item.url;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && CDN_HOST.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

/** The `media` column, read back defensively: `{ n, type }` entries only. */
export function cleanStoredMedia(value: unknown): StoredMedia[] {
  if (!Array.isArray(value)) return [];
  const out: StoredMedia[] = [];
  for (const entry of value as Array<Partial<StoredMedia> | null>) {
    if (!entry || !Number.isInteger(entry.n) || entry.n! < 0 || entry.n! >= MAX_MEDIA) continue;
    if (out.some((kept) => kept.n === entry.n)) continue;
    out.push({ n: entry.n!, type: entry.type === 'video' ? 'video' : 'image' });
  }
  return out.sort((a, b) => a.n - b.n);
}

export interface MediaLink {
  type: 'image' | 'video';
  /** Same-origin address of the kept picture. */
  url: string;
}

/** The addresses the browser loads a post's kept pictures from. */
export function mediaLinks(shortcode: string | null | undefined, media: unknown): MediaLink[] {
  if (!shortcode || !isShortcode(shortcode)) return [];
  return cleanStoredMedia(media).map((kept) => ({ type: kept.type, url: `/api/ig-media/${shortcode}/${kept.n}.jpg` }));
}

/** Scale a picture down to `KEPT_EDGE` as a JPEG. Rejects when ffmpeg is missing or cannot read it. */
export async function shrinkWithFfmpeg(bytes: Uint8Array): Promise<Uint8Array> {
  const proc = Bun.spawn(
    [
      'ffmpeg', '-loglevel', 'error', '-i', 'pipe:0',
      '-vf', `scale='min(${KEPT_EDGE},iw)':'min(${KEPT_EDGE},ih)':force_original_aspect_ratio=decrease`,
      '-frames:v', '1', '-q:v', '5', '-f', 'mjpeg', 'pipe:1',
    ],
    { stdin: bytes, stdout: 'pipe', stderr: 'ignore', timeout: 10_000 },
  );
  const out = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
  if ((await proc.exited) !== 0 || out.byteLength === 0) throw new Error('ffmpeg could not read the picture');
  return out;
}

/**
 * The whole body, or null once it runs past `maxBytes`: a body with no (or a
 * lying) Content-Length is cut off at the cap, not read whole first.
 */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

export interface MediaStoreDeps {
  supabaseUrl: string;
  serviceKey: string;
  fetch?: typeof fetch;
  /** Headers Instagram's CDN expects (a browser's). */
  cdnHeaders?: Record<string, string>;
  shrink?: (bytes: Uint8Array) => Promise<Uint8Array>;
}

export interface MediaStore {
  /** Copy the post's first pictures into storage. Never throws: what could not be kept is left out. */
  keep(payload: Pick<PostPayload, 'shortcode' | 'mediaItems'>): Promise<StoredMedia[]>;
  /** One kept picture, or null when there is none. */
  read(shortcode: string, n: number): Promise<{ body: ReadableStream<Uint8Array> | null; contentType: string } | null>;
}

export function createMediaStore(deps: MediaStoreDeps): MediaStore {
  const f = deps.fetch ?? fetch;
  const shrink = deps.shrink ?? shrinkWithFfmpeg;
  const objectUrl = (shortcode: string, n: number) =>
    `${deps.supabaseUrl}/storage/v1/object/${MEDIA_BUCKET}/${shortcode}/${n}.jpg`;
  const auth = { apikey: deps.serviceKey, Authorization: `Bearer ${deps.serviceKey}` };

  async function keepOne(shortcode: string, n: number, source: string): Promise<boolean> {
    const got = await f(source, { headers: deps.cdnHeaders, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const type = got.headers.get('content-type') ?? '';
    if (!got.ok || !type.startsWith('image/') || Number(got.headers.get('content-length') ?? 0) > MAX_SOURCE_BYTES) {
      await got.body?.cancel().catch(() => {});
      return false;
    }
    const original = await readCapped(got, MAX_SOURCE_BYTES);
    if (!original || original.byteLength === 0) return false;
    // Without ffmpeg (a laptop), the original is kept as it came.
    const small = await shrink(original).catch(() => null);
    const put = await f(objectUrl(shortcode, n), {
      method: 'POST',
      headers: { ...auth, 'Content-Type': small ? 'image/jpeg' : type, 'x-upsert': 'true', 'Cache-Control': 'max-age=31536000' },
      body: (small ?? original) as BodyInit,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    await put.body?.cancel().catch(() => {});
    return put.ok;
  }

  return {
    async keep(payload) {
      if (!isShortcode(payload.shortcode)) return [];
      const picked = payload.mediaItems.slice(0, MAX_MEDIA).map((item, n) => ({ n, type: item.type, source: pictureUrl(item) }));
      const kept = await Promise.all(
        picked.map(async ({ n, type, source }) => {
          if (!source) return null;
          const ok = await keepOne(payload.shortcode, n, source).catch(() => false);
          return ok ? ({ n, type } satisfies StoredMedia) : null;
        }),
      );
      return kept.filter((entry): entry is StoredMedia => entry !== null);
    },

    async read(shortcode, n) {
      if (!isShortcode(shortcode) || !Number.isInteger(n) || n < 0 || n >= MAX_MEDIA) return null;
      const r = await f(objectUrl(shortcode, n), { headers: auth, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        return null;
      }
      const type = r.headers.get('content-type') ?? '';
      return { body: r.body, contentType: type.startsWith('image/') ? type : 'image/jpeg' };
    },
  };
}
