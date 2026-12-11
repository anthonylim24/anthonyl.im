import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJobLister, downloadImage, downloadVideo, listExtractedPlaces, ytDlpDownloadArgs } from './wire';
import { createSupabaseClient } from './supabase';

describe('yt-dlp download arguments', () => {
  test('the post address comes after `--`, so yt-dlp never reads it as an option', () => {
    for (const cookies of [undefined, '/run/cookies.txt']) {
      const args = ytDlpDownloadArgs('https://www.instagram.com/reel/BBB', '/tmp/x/video.%(ext)s', cookies);
      expect(args.at(-1)).toBe('https://www.instagram.com/reel/BBB');
      expect(args.at(-2)).toBe('--');
      expect(args.indexOf('--')).toBe(args.length - 2);
    }
  });
});

describe('media downloads', () => {
  const realFetch = globalThis.fetch;
  const savedTmp = process.env.TMPDIR;
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ig-wire-test-'));
    process.env.TMPDIR = root;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    if (savedTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = savedTmp;
    await rm(root, { recursive: true, force: true });
  });

  test('a download that fails leaves no directory behind', async () => {
    globalThis.fetch = (async () => new Response('expired signature', { status: 403 })) as unknown as typeof fetch;
    await expect(downloadVideo('https://scontent.cdninstagram.com/expired.mp4')).rejects.toThrow(/403/);
    await expect(downloadImage('https://scontent.cdninstagram.com/expired.jpg')).rejects.toThrow(/403/);
    expect(await readdir(root)).toEqual([]);
  });

  test('a download over the size cap leaves no directory behind', async () => {
    globalThis.fetch = (async () =>
      new Response('x', { headers: { 'content-length': String(500 * 1024 * 1024) } })) as unknown as typeof fetch;
    await expect(downloadVideo('https://scontent.cdninstagram.com/huge.mp4')).rejects.toThrow(/too large/);
    expect(await readdir(root)).toEqual([]);
  });

  test('an address or redirect off Instagram\'s CDN is refused before it is fetched', async () => {
    const fetched: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      fetched.push(String(input));
      return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/x' } });
    }) as unknown as typeof fetch;
    await expect(downloadVideo('https://127.0.0.1/x')).rejects.toThrow(/not Instagram's CDN/);
    await expect(downloadImage('http://internal-host/x.jpg')).rejects.toThrow(/not Instagram's CDN/);
    expect(fetched).toEqual([]);
    await expect(downloadVideo('https://scontent.cdninstagram.com/moved.mp4')).rejects.toThrow(/refused media redirect/);
    await expect(downloadImage('https://scontent.cdninstagram.com/moved.jpg')).rejects.toThrow(/refused media redirect/);
    expect(fetched).toEqual(['https://scontent.cdninstagram.com/moved.mp4', 'https://scontent.cdninstagram.com/moved.jpg']);
    expect(await readdir(root)).toEqual([]);
  });

  test('a finished download keeps its file for the bundle to read', async () => {
    globalThis.fetch = (async () => new Response('frames')) as unknown as typeof fetch;
    const path = await downloadVideo('https://scontent.cdninstagram.com/ok.mp4');
    expect(await Bun.file(path).text()).toBe('frames');
  });
});

describe('createJobLister', () => {
  const jobs = [
    { id: 1, url: 'https://www.instagram.com/p/A', status: 'done', step: 'done', post_id: 5 },
    { id: 2, url: 'https://www.instagram.com/p/B', status: 'done', step: 'done', post_id: 6 },
  ];
  const tables: Record<string, unknown[]> = {
    instagram_jobs: jobs,
    instagram_places: [{ id: 10, post_id: 6, name: 'Onion' }],
    instagram_posts: [{ id: 5, caption: 'cafe day', transcript: null, ocr_text: null, location_tag: null, shortcode: 'ABCD', media: [{ n: 0, type: 'video' }] }],
    instagram_job_logs: [{ id: 100, job_id: 1, step: 'done', level: 'info', message: 'ok' }],
  };

  function fakeSupabase(fail: string | null = null, jobRows = jobs) {
    const reads: Array<{ url: URL; signal: boolean }> = [];
    let inFlight = 0;
    let mostInFlight = 0;
    const fetch = async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const table = url.pathname.split('/').pop()!;
      reads.push({ url, signal: !!init?.signal });
      inFlight++;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await Bun.sleep(20);
      inFlight--;
      if (table === fail) return new Response('upstream down', { status: 503 });
      return Response.json(table === 'instagram_jobs' ? jobRows : (tables[table] ?? []));
    };
    const supabase = createSupabaseClient({ url: 'https://sb.example', serviceKey: 'k', fetch: fetch as unknown as typeof globalThis.fetch });
    return { supabase, reads, mostInFlight: () => mostInFlight };
  }

  test('reads places, posts and logs at once, each with a deadline, and joins them to their jobs', async () => {
    const sb = fakeSupabase();
    const listed = (await createJobLister(sb.supabase)('user_1', 20)) as Array<Record<string, any>>;
    expect(sb.reads).toHaveLength(4);
    expect(sb.mostInFlight()).toBe(3);
    expect(sb.reads.every((read) => read.signal)).toBe(true);
    const places = sb.reads.find((read) => read.url.pathname.endsWith('/instagram_places'))!.url.searchParams;
    expect(places.get('user_id')).toBe('eq.user_1');
    expect(places.get('post_id')).toBe('in.(5,6)');
    expect(places.get('status')).toBe('neq.rejected');
    expect(listed.map((job) => job.places.length)).toEqual([0, 1]);
    expect(listed.map((job) => job.logs.length)).toEqual([1, 0]);
    expect(listed[0]!.post_preview.caption).toBe('cafe day');
    expect(listed[0]!.post_preview.media).toEqual([{ type: 'video', url: '/api/ig-media/ABCD/0.jpg' }]);
    expect(listed[1]!.post_preview).toBeNull();
  });

  test('one follow-up read that fails leaves its part empty and the rest intact', async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const listed = (await createJobLister(fakeSupabase('instagram_posts').supabase)('user_1', 20)) as Array<Record<string, any>>;
      expect(listed).toHaveLength(2);
      expect(listed[1]!.places).toHaveLength(1);
      expect(listed[0]!.logs).toHaveLength(1);
      expect(listed[0]!.post_preview).toBeNull();
    } finally {
      console.warn = warn;
    }
  });

  test('logs are not read when the caller does not want them', async () => {
    const sb = fakeSupabase();
    await createJobLister(sb.supabase)('user_1', 20, { logs: false });
    expect(sb.reads.some((read) => read.url.pathname.endsWith('/instagram_job_logs'))).toBe(false);
  });

  test('progress reads only user-scoped job metadata and is smaller than hydration', async () => {
    const liveJobs = [jobs[0]!, { ...jobs[1]!, status: 'running', step: 'geocoding' }];
    const sb = fakeSupabase(null, liveJobs);
    const list = createJobLister(sb.supabase);
    const progress = await list('user_1', 20, { progress: true });
    expect(progress).toEqual(liveJobs);
    expect(sb.reads).toHaveLength(1);
    expect(sb.reads[0]?.url.searchParams.get('user_id')).toBe('eq.user_1');
    const full = await list('user_1', 20, { logs: false });
    expect(sb.reads).toHaveLength(4);
    expect(full[1]).toMatchObject({ ...liveJobs[1], places: tables.instagram_places });
    expect(Buffer.byteLength(JSON.stringify(progress))).toBeLessThan(Buffer.byteLength(JSON.stringify(full)));
  });
});

describe('listExtractedPlaces', () => {
  const db = (respond: (url: string) => Response | Promise<Response>) =>
    ({ url: 'https://db.example', serviceKey: 'k', fetch: (async (url: string) => respond(String(url))) as unknown as typeof fetch });

  test('a database that fails is an error, not an empty library', async () => {
    await expect(listExtractedPlaces({ userId: 'u' }, db(() => new Response('upstream timeout', { status: 503 })))).rejects.toThrow(/503/);
  });

  test('does not expose the source import times used to rank shared copies', async () => {
    const result = await listExtractedPlaces({ userId: 'u' }, db((url) => url.includes('instagram_places?')
      ? Response.json([{ id: 1, post: null, created_at: '2026-12-11', extracted_at: '2026-01-02', legacy_rank_at: '2026-01-01' }])
      : Response.json([])));
    expect(result.places).toEqual([{ id: 1, post: null, created_at: '2026-12-11', days: [] }]);
  });

  test('a page comes back with its days; days that cannot be read leave the page as it is', async () => {
    const page = (days: () => Response) => db((url) => url.includes('instagram_places?')
      ? new Response(JSON.stringify([{ id: 1, name: 'Onion', post: null }]), { headers: { 'Content-Range': '0-0/1' } })
      : days());
    expect(await listExtractedPlaces({ userId: 'u' }, page(() => Response.json([{ place_id: 1, day_n: 2 }]))))
      .toEqual({ places: [{ id: 1, name: 'Onion', post: null, days: [2] }], total: 1, hasMore: false });
    expect(await listExtractedPlaces({ userId: 'u' }, page(() => { throw new TypeError('connection reset'); })))
      .toEqual({ places: [{ id: 1, name: 'Onion', post: null, days: [] }], total: 1, hasMore: false });
  });
});
