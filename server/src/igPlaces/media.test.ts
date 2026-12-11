import { describe, expect, test } from 'bun:test';
import { cleanStoredMedia, createMediaStore, mediaLinks } from './media';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>');
const noFfmpeg = async (): Promise<Uint8Array> => { throw new Error('no ffmpeg'); };
const one = [{ type: 'image' as const, url: 'https://scontent.cdninstagram.com/a.jpg' }];

function world(opts: {
  cdn?: (url: string, init?: RequestInit) => Response;
  shrink?: (bytes: Uint8Array) => Promise<Uint8Array>;
  keepOriginal?: boolean;
  storedType?: string;
} = {}) {
  const puts: Array<{ url: string; type: string | null; bytes: number }> = [];
  const fetched: string[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://db.example/storage/')) {
      if (init?.method === 'POST') {
        puts.push({ url, type: new Headers(init.headers).get('content-type'), bytes: (init.body as Uint8Array).byteLength });
        return new Response('{}', { status: 200 });
      }
      return url.endsWith('/ABCD/0.jpg')
        ? new Response(JPEG, { status: 200, headers: { 'content-type': opts.storedType ?? 'image/jpeg' } })
        : new Response('{"error":"not found"}', { status: 400 });
    }
    fetched.push(url);
    return opts.cdn?.(url, init) ?? new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  const store = createMediaStore({
    supabaseUrl: 'https://db.example', serviceKey: 'k', fetch: f,
    shrink: opts.shrink ?? (async () => new Uint8Array([9, 9])),
    keepOriginal: opts.keepOriginal,
  });
  return { store, puts, fetched };
}

describe('keeping a post’s pictures', () => {
  test('keeps an image and a video’s cover, shrunk, under the shortcode', async () => {
    const { store, puts, fetched } = world();
    const kept = await store.keep({
      shortcode: 'ABCD',
      mediaItems: [
        { type: 'video', url: 'https://scontent.cdninstagram.com/v.mp4', thumbnail: 'https://scontent.cdninstagram.com/cover.jpg' },
        { type: 'image', url: 'https://instagram.fsea1-1.fna.fbcdn.net/two.jpg' },
      ],
    });
    expect(kept).toEqual([{ n: 0, type: 'video' }, { n: 1, type: 'image' }]);
    expect(fetched).toEqual(['https://scontent.cdninstagram.com/cover.jpg', 'https://instagram.fsea1-1.fna.fbcdn.net/two.jpg']);
    expect(puts.map((p) => p.url)).toEqual([
      'https://db.example/storage/v1/object/ig-media/ABCD/0.jpg',
      'https://db.example/storage/v1/object/ig-media/ABCD/1.jpg',
    ]);
    expect(puts[0]).toMatchObject({ type: 'image/jpeg', bytes: 2 });
  });

  test('never fetches an address that is not Instagram’s CDN, and keeps at most four', async () => {
    const { store, fetched } = world();
    const kept = await store.keep({
      shortcode: 'ABCD',
      mediaItems: [
        { type: 'image', url: 'http://scontent.cdninstagram.com/plain.jpg' },
        { type: 'image', url: 'https://169.254.169.254/latest/meta-data' },
        { type: 'image', url: 'https://evilcdninstagram.com/x.jpg' },
        { type: 'video', url: 'https://scontent.cdninstagram.com/no-cover.mp4' },
        { type: 'image', url: 'https://scontent.cdninstagram.com/fifth.jpg' },
      ],
    });
    expect(kept).toEqual([]);
    expect(fetched).toEqual([]);
  });

  test('one picture that will not load leaves the others kept', async () => {
    const { store } = world({ cdn: (url) => (url.includes('gone') ? new Response('expired', { status: 403 }) : new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } })) });
    const kept = await store.keep({
      shortcode: 'ABCD',
      mediaItems: [
        { type: 'image', url: 'https://scontent.cdninstagram.com/gone.jpg' },
        { type: 'image', url: 'https://scontent.cdninstagram.com/here.jpg' },
      ],
    });
    expect(kept).toEqual([{ n: 1, type: 'image' }]);
  });

  test('something that is not a picture is not kept; without ffmpeg on a laptop the original is', async () => {
    const html = world({ cdn: () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) });
    expect(await html.store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([]);
    const plain = world({ shrink: noFfmpeg, keepOriginal: true });
    expect(await plain.store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([{ n: 0, type: 'image' }]);
    expect(plain.puts[0]).toMatchObject({ type: 'image/jpeg', bytes: JPEG.byteLength });
  });

  test('when ffmpeg fails in a deployment, nothing ffmpeg did not write is kept', async () => {
    const { store, puts } = world({ shrink: noFfmpeg });
    expect(await store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([]);
    expect(puts).toEqual([]);
  });

  test('an SVG that ffmpeg cannot read is never kept, not even on a laptop', async () => {
    for (const keepOriginal of [false, true]) {
      for (const type of ['image/svg+xml', 'IMAGE/SVG+XML; charset=utf-8', 'image/jpeg']) {
        const { store, puts } = world({
          cdn: () => new Response(SVG, { headers: { 'content-type': type } }),
          shrink: noFfmpeg,
          keepOriginal,
        });
        expect(await store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([]);
        expect(puts).toEqual([]);
      }
    }
  });

  test('an SVG ffmpeg does read is kept only as the JPEG it wrote', async () => {
    const { store, puts } = world({ cdn: () => new Response(SVG, { headers: { 'content-type': 'image/svg+xml' } }) });
    expect(await store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([{ n: 0, type: 'image' }]);
    expect(puts[0]).toMatchObject({ type: 'image/jpeg', bytes: 2 });
  });

  test('a shortcode that is not one keeps nothing', async () => {
    const { store, fetched } = world();
    expect(await store.keep({ shortcode: '../x', mediaItems: [{ type: 'image', url: 'https://scontent.cdninstagram.com/a.jpg' }] })).toEqual([]);
    expect(fetched).toEqual([]);
  });
});

describe('a source that redirects', () => {
  test('a redirect off Instagram\'s CDN is not followed', async () => {
    const metadata = 'https://169.254.169.254/latest/meta-data';
    const followed: string[] = [];
    const { store, fetched, puts } = world({
      // A fetch left to follow redirects itself lands on the metadata service.
      cdn: (_url, init) => {
        if (init?.redirect === 'manual') return new Response(null, { status: 302, headers: { location: metadata } });
        followed.push(metadata);
        return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      },
    });
    const kept = await store.keep({ shortcode: 'ABCD', mediaItems: [{ type: 'image', url: 'https://scontent.cdninstagram.com/a.jpg' }] });
    expect(kept).toEqual([]);
    expect(fetched).toEqual(['https://scontent.cdninstagram.com/a.jpg']);
    expect(followed).toEqual([]);
    expect(puts).toEqual([]);
  });
});

describe('a source that is refused', () => {
  // A stream that counts what was read from it and whether it was let go.
  function source(total: number, headers: Record<string, string>, status = 200) {
    const chunk = new Uint8Array(256 * 1024).fill(0xff);
    const seen = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (seen.pulled >= total) return controller.close();
        seen.pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        seen.cancelled = true;
      },
    });
    return { response: new Response(body, { status, headers }), seen };
  }
  test('an answer that is not OK, not a picture or declared too big is let go unread', async () => {
    for (const [headers, status] of [
      [{ 'content-type': 'image/jpeg' }, 403],
      [{ 'content-type': 'text/html' }, 200],
      [{ 'content-type': 'image/jpeg', 'content-length': String(9 * 1024 * 1024) }, 200],
    ] as const) {
      const { response, seen } = source(1024 * 1024, headers, status);
      const { store, puts } = world({ cdn: () => response });
      expect(await store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([]);
      expect(puts).toEqual([]);
      expect(seen.cancelled).toBe(true);
    }
  });

  test('a picture with no Content-Length is cut off at 8 MB, not read whole', async () => {
    const { response, seen } = source(64 * 1024 * 1024, { 'content-type': 'image/jpeg' });
    const { store, puts } = world({ cdn: () => response });
    expect(await store.keep({ shortcode: 'ABCD', mediaItems: one })).toEqual([]);
    expect(puts).toEqual([]);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(9 * 1024 * 1024);
  });
});

describe('reading a kept picture', () => {
  test('answers the picture, and null for one that is not there or not a valid name', async () => {
    const { store } = world();
    const hit = await store.read('ABCD', 0);
    expect(hit?.contentType).toBe('image/jpeg');
    expect(new Uint8Array(await new Response(hit!.body).arrayBuffer())).toEqual(JPEG);
    expect(await store.read('ABCD', 1)).toBeNull();
    expect(await store.read('ABCD', 9)).toBeNull();
    expect(await store.read('a/../b', 0)).toBeNull();
  });

  test('a picture stored under any other type is served as a JPEG, never as an SVG', async () => {
    for (const storedType of ['image/svg+xml', 'image/svg+xml; charset=utf-8', 'text/html', 'image/x-icon']) {
      expect((await world({ storedType }).store.read('ABCD', 0))?.contentType).toBe('image/jpeg');
    }
    for (const storedType of ['image/png', 'image/webp', 'image/gif']) {
      expect((await world({ storedType }).store.read('ABCD', 0))?.contentType).toBe(storedType);
    }
  });
});

describe('what the browser is told', () => {
  test('links only for well-formed entries', () => {
    expect(mediaLinks('ABCD', [{ n: 1, type: 'video' }, { n: 0, type: 'image' }, { n: 0, type: 'image' }, { n: 7 }, null, 'x'])).toEqual([
      { type: 'image', url: '/api/ig-media/ABCD/0.jpg' },
      { type: 'video', url: '/api/ig-media/ABCD/1.jpg' },
    ]);
    expect(mediaLinks('bad code', [{ n: 0, type: 'image' }])).toEqual([]);
    expect(mediaLinks(null, [{ n: 0, type: 'image' }])).toEqual([]);
    expect(cleanStoredMedia('nope')).toEqual([]);
  });
});
