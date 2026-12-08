import { describe, expect, test } from 'bun:test';
import { cleanStoredMedia, createMediaStore, mediaLinks } from './media';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function world(opts: { cdn?: (url: string) => Response; shrink?: (bytes: Uint8Array) => Promise<Uint8Array> } = {}) {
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
        ? new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } })
        : new Response('{"error":"not found"}', { status: 400 });
    }
    fetched.push(url);
    return opts.cdn?.(url) ?? new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  const store = createMediaStore({
    supabaseUrl: 'https://db.example', serviceKey: 'k', fetch: f,
    shrink: opts.shrink ?? (async () => new Uint8Array([9, 9])),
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

  test('something that is not a picture is not kept; without ffmpeg the original is', async () => {
    const html = world({ cdn: () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) });
    expect(await html.store.keep({ shortcode: 'ABCD', mediaItems: [{ type: 'image', url: 'https://scontent.cdninstagram.com/a.jpg' }] })).toEqual([]);
    const plain = world({ shrink: async () => { throw new Error('no ffmpeg'); } });
    expect(await plain.store.keep({ shortcode: 'ABCD', mediaItems: [{ type: 'image', url: 'https://scontent.cdninstagram.com/a.jpg' }] })).toEqual([{ n: 0, type: 'image' }]);
    expect(plain.puts[0]!.bytes).toBe(JPEG.byteLength);
  });

  test('a shortcode that is not one keeps nothing', async () => {
    const { store, fetched } = world();
    expect(await store.keep({ shortcode: '../x', mediaItems: [{ type: 'image', url: 'https://scontent.cdninstagram.com/a.jpg' }] })).toEqual([]);
    expect(fetched).toEqual([]);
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
