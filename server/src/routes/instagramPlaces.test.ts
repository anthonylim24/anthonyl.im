import { test, expect, describe, mock, beforeEach } from 'bun:test';
import { Hono } from 'hono';
import { createInstagramPlacesRouter, intQuery } from './instagramPlaces';
import { createRateLimit, rateLimitStore, userOrClientKey } from '../middleware/rateLimit';

function withAuth(userId: string) {
  return async (c: any, next: any) => { c.set('userId', userId); await next(); };
}

const noopListJobs = mock(async () => []);
const noopListExtractedPlaces = mock(async () => ({ places: [], total: 0, hasMore: false }));

const noopRetryJob = mock(async () => true);
const noopReextractJob = mock(async () => true);
const noopListIgPlaceDays = mock(async () => [] as number[]);
const noopSetIgPlaceDays = mock(async () => {});

describe('POST /api/instagram', () => {
  test('400 on non-instagram url', async () => {
    const enqueue = mock(async () => ({ jobId: 1, dedupeKey: 'd', status: 'pending', reused: false }));
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://twitter.com/x' }),
    });
    expect(res.status).toBe(400);
  });

  test('202 single url returns one job', async () => {
    const enqueue = mock(async () => ({ jobId: 7, dedupeKey: 'd', status: 'pending', reused: false }));
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.instagram.com/p/ABC' }),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0].jobId).toBe(7);
  });

  test('202 urls[] enqueues each', async () => {
    let counter = 0;
    const enqueue = mock(async () => ({ jobId: ++counter, dedupeKey: `d${counter}`, status: 'pending', reused: false }));
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [
        'https://www.instagram.com/p/A',
        'https://www.instagram.com/reel/B',
      ] }),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.jobs).toHaveLength(2);
  });

  test('a full paste is queued a few posts at a time, answered in the order sent', async () => {
    let active = 0;
    let peak = 0;
    const enqueue = mock(async (_userId: string, url: string) => {
      active++;
      peak = Math.max(peak, active);
      // Each enqueue is two database round trips (the job, then the share check).
      await Bun.sleep(20);
      active--;
      return { jobId: Number(url.split('/').pop()!.slice(1)), dedupeKey: url, status: 'pending' as const, reused: false };
    });
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays });
    const app = new Hono().use('*', withAuth('paste-user')).route('/', router);
    const urls = Array.from({ length: 50 }, (_, i) => `https://www.instagram.com/p/P${i + 1}`);
    const started = Date.now();
    const res = await app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls }) });
    const elapsed = Date.now() - started;
    expect(res.status).toBe(202);
    const body = await res.json() as { jobs: Array<{ jobId: number }> };
    expect(body.jobs.map((j) => j.jobId)).toEqual(urls.map((_, i) => i + 1));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    // One at a time this took 50 × 20 ms.
    expect(elapsed).toBeLessThan(500);
  });

  test('202 with skipVideo:true passes {skipVideo:true} to enqueue', async () => {
    let capturedOpts: { skipVideo?: boolean } | undefined;
    const enqueue = mock(async (_userId: string, _url: string, opts?: { skipVideo?: boolean }) => {
      capturedOpts = opts;
      return { jobId: 1, dedupeKey: 'd', status: 'pending', reused: false };
    });
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.instagram.com/p/ABC', skipVideo: true }),
    });
    expect(res.status).toBe(202);
    expect(capturedOpts?.skipVideo).toBe(true);
  });
});

describe('GET /jobs', () => {
  test('is the only job status read: the whole-queue /_stats count is gone', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)), listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    expect((await app.request('/_stats')).status).toBe(404);
  });

  test('returns JSON body from listJobs', async () => {
    const fakeJobs = [
      { id: 1, url: 'https://www.instagram.com/p/A', status: 'done', step: 'done',
        attempts: 1, last_error: null, created_at: 'now', updated_at: 'now',
        post_id: 10, places: [] },
    ];
    const listJobs = mock(async () => fakeJobs);
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs,
      retryJob: noopRetryJob,
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('user-123')).route('/', router);
    const res = await app.request('/jobs');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(1);
  });

  test('passes userId from context and clamps limit', async () => {
    let capturedUserId: string | undefined;
    let capturedLimit: number | undefined;
    const listJobs = mock(async (userId: string, limit?: number) => {
      capturedUserId = userId;
      capturedLimit = limit;
      return [];
    });
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs,
      retryJob: noopRetryJob,
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('user-abc')).route('/', router);

    // limit=200 passes through (cap is now 500). Used by the FE for the
    // Recent/Older split.
    await app.request('/jobs?limit=200');
    expect(capturedUserId).toBe('user-abc');
    expect(capturedLimit).toBe(200);

    // Above the cap is still clamped.
    await app.request('/jobs?limit=10000');
    expect(capturedLimit).toBe(500);

    // limit=0 should be clamped to 1
    await app.request('/jobs?limit=0');
    expect(capturedLimit).toBe(1);

    // no limit defaults to 20
    await app.request('/jobs');
    expect(capturedLimit).toBe(20);

    // garbage falls back to the default instead of NaN
    await app.request('/jobs?limit=abc');
    expect(capturedLimit).toBe(20);
    await app.request('/jobs?limit=2.7');
    expect(capturedLimit).toBe(2);
  });
});

describe('intQuery', () => {
  test('never returns NaN', () => {
    expect(intQuery(undefined, 50, 1, 200)).toBe(50);
    expect(intQuery('', 50, 1, 200)).toBe(50);
    expect(intQuery('abc', 50, 1, 200)).toBe(50);
    expect(intQuery('Infinity', 50, 1, 200)).toBe(50);
    expect(intQuery('-5', 0, 0, 100)).toBe(0);
    expect(intQuery('999', 50, 1, 200)).toBe(200);
  });
});

describe('enqueue rate limit', () => {
  test('runs after auth, keyed per user, before the queue is touched', async () => {
    const enqueue = mock(async () => ({ jobId: 1, dedupeKey: 'd', status: 'pending', reused: false }));
    const router = createInstagramPlacesRouter({
      enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays,
      enqueueRateLimit: createRateLimit({ windowMs: 60_000, max: 1, keyPrefix: 'ig-enqueue-test', key: userOrClientKey }),
    });
    const post = (app: Hono) => app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.instagram.com/p/ABC' }),
    });
    const alice = new Hono().use('*', withAuth('rl-alice')).route('/', router);
    const bob = new Hono().use('*', withAuth('rl-bob')).route('/', router);
    expect((await post(alice)).status).toBe(202);
    expect((await post(alice)).status).toBe(429);
    expect((await post(bob)).status).toBe(202);
    expect(enqueue).toHaveBeenCalledTimes(2);
    // Reads are not limited by the enqueue bucket.
    expect((await alice.request('/jobs')).status).toBe(200);
  });
});

describe('enqueue post limit', () => {
  beforeEach(() => rateLimitStore.clear());

  function postingApp(userId: string, enqueue = mock(async () => ({ jobId: 1, dedupeKey: 'd', status: 'pending', reused: false }))) {
    const router = createInstagramPlacesRouter({
      enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays,
      enqueueRateLimit: createRateLimit({ windowMs: 60_000, max: 10, keyPrefix: 'ig-enqueue-posts-test', key: userOrClientKey }),
    });
    const app = new Hono().use('*', withAuth(userId)).route('/', router);
    const post = (urls: string[]) => app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls }),
    });
    return { enqueue, post };
  }
  const posts = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `https://www.instagram.com/p/${prefix}${i}`);

  test('counts posts, not requests: ten 50-post pastes cannot queue 500 posts a minute', async () => {
    const { enqueue, post } = postingApp('posts-carol');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post(posts(`A${i}x`, 50))).status);
    expect(statuses[0]).toBe(202);
    expect(statuses.slice(1).every((status) => status === 429)).toBe(true);
    expect(enqueue).toHaveBeenCalledTimes(50);
  });

  test('a paste over what is left of the minute queues none of it and says when to retry', async () => {
    const { enqueue, post } = postingApp('posts-dave');
    expect((await post(posts('B', 40))).status).toBe(202);
    const refused = await post(posts('C', 30));
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'rate_limited' });
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(enqueue).toHaveBeenCalledTimes(40);
    expect((await postingApp('posts-erin').post(posts('D', 50))).status).toBe(202);
  });

  test('a refused paste spends none of the minute, so a smaller one still fits', async () => {
    const { enqueue, post } = postingApp('posts-frank');
    expect((await post(posts('E', 40))).status).toBe(202);
    expect((await post(posts('F', 30))).status).toBe(429);
    expect((await post(posts('G', 20))).status).toBe(202);
    expect(enqueue).toHaveBeenCalledTimes(60);
  });
});

describe('POST /jobs/:id/retry', () => {
  test('200 ok when retry succeeds', async () => {
    const retry = mock(async () => true);
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: retry,
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/7/retry', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(retry).toHaveBeenCalledWith(7, 'u');
  });
  test('404 when retry returns false', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: mock(async () => false),
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/7/retry', { method: 'POST' });
    expect(res.status).toBe(404);
  });
  test('400 on non-numeric id', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: mock(async () => true),
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/abc/retry', { method: 'POST' });
    expect(res.status).toBe(400);
  });
});

describe('GET /extracted', () => {
  test('200 with no filters returns empty payload', async () => {
    const listExtractedPlaces = mock(async () => ({ places: [], total: 0, hasMore: false }));
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: noopListJobs,
      retryJob: noopRetryJob,
      reextractJob: noopReextractJob,
      listExtractedPlaces,
    });
    const app = new Hono().use('*', withAuth('user-42')).route('/', router);
    const res = await app.request('/extracted');
    expect(res.status).toBe(200);
    const body = await res.json() as { places: unknown[]; total: number; hasMore: boolean };
    expect(body.places).toHaveLength(0);
    expect(body.total).toBe(0);
    expect(body.hasMore).toBe(false);
  });

  test('200 with category filter — filter reaches the handler', async () => {
    let capturedOpts: Record<string, unknown> | undefined;
    const listExtractedPlaces = mock(async (opts: Record<string, unknown>) => {
      capturedOpts = opts;
      return { places: [], total: 0, hasMore: false };
    });
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: noopListJobs,
      retryJob: noopRetryJob,
      reextractJob: noopReextractJob,
      listExtractedPlaces: listExtractedPlaces as any,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted?category=cafe&band=high&q=onion');
    expect(res.status).toBe(200);
    expect(capturedOpts?.category).toBe('cafe');
    expect(capturedOpts?.band).toBe('high');
    expect(capturedOpts?.q).toBe('onion');
  });

  test('400 on unknown category enum', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: noopListJobs,
      retryJob: noopRetryJob,
      reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted?category=badvalue');
    expect(res.status).toBe(400);
  });
});

describe('POST /jobs/:id/reextract', () => {
  test('200 ok when reextract succeeds', async () => {
    const reextract = mock(async () => true);
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: noopRetryJob,
      reextractJob: reextract,
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/9/reextract', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(reextract).toHaveBeenCalledWith(9, 'u');
  });

  test('404 when reextract returns false', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: noopRetryJob,
      reextractJob: mock(async () => false),
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/9/reextract', { method: 'POST' });
    expect(res.status).toBe(404);
  });

  test('400 on non-numeric id', async () => {
    const router = createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)),
      listJobs: mock(async () => []),
      retryJob: noopRetryJob,
      reextractJob: mock(async () => true),
      listExtractedPlaces: noopListExtractedPlaces,
      listIgPlaceDays: noopListIgPlaceDays,
      setIgPlaceDays: noopSetIgPlaceDays,
      listIgPlaceDays: mock(async () => []),
      setIgPlaceDays: mock(async () => {}),
    });
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/jobs/abc/reextract', { method: 'POST' });
    expect(res.status).toBe(400);
  });
});

// ── Day assignment routes ──────────────────────────────────────────────────────

function makeDepsWithDays(
  listIgPlaceDays: (opts: { userId: string; placeId: number }) => Promise<number[]>,
  setIgPlaceDays: (opts: { userId: string; placeId: number; days: number[] }) => Promise<void>,
) {
  return {
    enqueue: mock(async () => ({} as any)),
    listJobs: noopListJobs,
    retryJob: noopRetryJob,
    reextractJob: noopReextractJob,
    listExtractedPlaces: noopListExtractedPlaces,
    listIgPlaceDays,
    setIgPlaceDays,
  };
}

describe('GET /extracted/:id/days', () => {
  test('200 returns days array', async () => {
    const listIgPlaceDays = mock(async () => [1, 3, 5]);
    const router = createInstagramPlacesRouter(makeDepsWithDays(listIgPlaceDays, mock(async () => {})));
    const app = new Hono().use('*', withAuth('user-1')).route('/', router);
    const res = await app.request('/extracted/42/days');
    expect(res.status).toBe(200);
    const body = await res.json() as { days: number[] };
    expect(body.days).toEqual([1, 3, 5]);
    expect(listIgPlaceDays).toHaveBeenCalledWith({ userId: 'user-1', placeId: 42 });
  });

  test('400 on non-numeric id', async () => {
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), mock(async () => {})));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/abc/days');
    expect(res.status).toBe(400);
  });

  test('returns empty days array when none assigned', async () => {
    const listIgPlaceDays = mock(async () => []);
    const router = createInstagramPlacesRouter(makeDepsWithDays(listIgPlaceDays, mock(async () => {})));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/1/days');
    expect(res.status).toBe(200);
    const body = await res.json() as { days: number[] };
    expect(body.days).toEqual([]);
  });
});

describe('PUT /extracted/:id/days', () => {
  test('204 on valid days array', async () => {
    const setIgPlaceDays = mock(async () => {});
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), setIgPlaceDays));
    const app = new Hono().use('*', withAuth('user-2')).route('/', router);
    const res = await app.request('/extracted/7/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [2, 5, 8] }),
    });
    expect(res.status).toBe(204);
    expect(setIgPlaceDays).toHaveBeenCalledWith({ userId: 'user-2', placeId: 7, days: [2, 5, 8] });
  });

  test('204 on empty days array (unassigns all)', async () => {
    const setIgPlaceDays = mock(async () => {});
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => [3]), setIgPlaceDays));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/3/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [] }),
    });
    expect(res.status).toBe(204);
    expect(setIgPlaceDays).toHaveBeenCalledWith({ userId: 'u', placeId: 3, days: [] });
  });

  test('400 on day number out of range', async () => {
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), mock(async () => {})));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/1/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [0, 13] }),
    });
    expect(res.status).toBe(400);
  });

  test('400 on invalid body (not array)', async () => {
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), mock(async () => {})));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/1/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: 'bad' }),
    });
    expect(res.status).toBe(400);
  });

  test('404 when place not found or not owned', async () => {
    const setIgPlaceDays = mock(async () => { throw new Error('place not found or not owned by user'); });
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), setIgPlaceDays));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/99/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [1] }),
    });
    expect(res.status).toBe(404);
  });

  test('a database failure is a plain 500 that does not echo the database error', async () => {
    const setIgPlaceDays = mock(async () => {
      throw new Error('supabase POST /rpc/ig_set_place_days → 500: {"code":"XX000","message":"relation instagram_place_day_assignments"}');
    });
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), setIgPlaceDays));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    const res = await app.request('/extracted/1/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [1] }),
    });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('supabase');
    expect(text).not.toContain('instagram_place_day_assignments');
  });

  test('deduplicates and sorts days before saving', async () => {
    let capturedDays: number[] | undefined;
    const setIgPlaceDays = mock(async (opts: { userId: string; placeId: number; days: number[] }) => {
      capturedDays = opts.days;
    });
    const router = createInstagramPlacesRouter(makeDepsWithDays(mock(async () => []), setIgPlaceDays));
    const app = new Hono().use('*', withAuth('u')).route('/', router);
    await app.request('/extracted/1/days', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: [5, 2, 5, 3, 2] }),
    });
    expect(capturedDays).toEqual([2, 3, 5]);
  });
});

describe('trips import additions', () => {
  const base = {
    enqueue: mock(async () => ({ jobId: 1, dedupeKey: 'd', status: 'pending' as const, reused: false })),
    retryJob: noopRetryJob,
    reextractJob: noopReextractJob,
    listExtractedPlaces: noopListExtractedPlaces,
    listIgPlaceDays: noopListIgPlaceDays,
    setIgPlaceDays: noopSetIgPlaceDays,
  };

  test('GET /jobs?logs=0 asks for jobs without pipeline logs', async () => {
    const listJobs = mock(async () => []);
    const app = new Hono().use('*', withAuth('u')).route('/', createInstagramPlacesRouter({ ...base, listJobs }));
    await app.request('/jobs?limit=30&logs=0');
    expect(listJobs).toHaveBeenCalledWith('u', 30, { logs: false });
    await app.request('/jobs');
    expect(listJobs).toHaveBeenLastCalledWith('u', 20, { logs: true });
  });

  test('GET /jobs?view=progress requests lightweight progress for the authenticated user', async () => {
    const listJobs = mock(async () => [{ id: 7, status: 'running', step: 'extracting' }]);
    const app = new Hono().use('*', withAuth('u')).route('/', createInstagramPlacesRouter({ ...base, listJobs }));
    const response = await app.request('/jobs?limit=30&view=progress');
    expect(await response.json()).toEqual([{ id: 7, status: 'running', step: 'extracting' }]);
    expect(listJobs).toHaveBeenCalledWith('u', 30, { progress: true });
  });

  test('DELETE /extracted/:id removes only the caller’s place', async () => {
    const removeExtractedPlace = mock(async ({ placeId }: { userId: string; placeId: number }) => placeId === 5);
    const app = new Hono()
      .use('*', withAuth('u'))
      .route('/', createInstagramPlacesRouter({ ...base, listJobs: noopListJobs, removeExtractedPlace }));
    expect((await app.request('/extracted/5', { method: 'DELETE' })).status).toBe(204);
    expect(removeExtractedPlace).toHaveBeenCalledWith({ userId: 'u', placeId: 5 });
    expect((await app.request('/extracted/6', { method: 'DELETE' })).status).toBe(404);
    expect((await app.request('/extracted/nope', { method: 'DELETE' })).status).toBe(400);
  });

  test('skipVideo: false is passed through so a deeper re-read can be requested', async () => {
    const enqueue = mock(async () => ({ jobId: 1, dedupeKey: 'd', status: 'pending' as const, reused: true }));
    const app = new Hono().use('*', withAuth('u')).route('/', createInstagramPlacesRouter({ ...base, enqueue, listJobs: noopListJobs }));
    await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: ['https://www.instagram.com/reel/abc/'], skipVideo: false }),
    });
    expect(enqueue).toHaveBeenCalledWith('u', 'https://www.instagram.com/reel/abc/', { skipVideo: false });
  });
});

describe('DELETE /api/instagram/jobs/:id', () => {
  const app = (deleteJob?: (jobId: number, userId: string) => Promise<'deleted' | 'busy' | 'missing'>) =>
    new Hono().use('*', withAuth('u1')).route('/', createInstagramPlacesRouter({
      enqueue: mock(async () => ({} as any)), listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob,
      listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays: noopSetIgPlaceDays,
      deleteJob,
    }));

  test('204 once the caller’s own import is gone', async () => {
    const deleteJob = mock(async () => 'deleted' as const);
    const res = await app(deleteJob).request('/jobs/12', { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(deleteJob).toHaveBeenCalledWith(12, 'u1');
  });

  test('404 for someone else’s or a missing import, 409 while it is being read, 400 for a bad id', async () => {
    expect((await app(async () => 'missing').request('/jobs/12', { method: 'DELETE' })).status).toBe(404);
    expect((await app(async () => 'busy').request('/jobs/12', { method: 'DELETE' })).status).toBe(409);
    expect((await app(async () => 'deleted').request('/jobs/abc', { method: 'DELETE' })).status).toBe(400);
    expect((await app().request('/jobs/12', { method: 'DELETE' })).status).toBe(501);
  });
});

describe('request size limits', () => {
  const MB = 1024 * 1024;
  const make = (userId: string) => {
    const enqueue = mock(async (_u: string, url: string) => ({ jobId: 1, dedupeKey: url, status: 'pending' as const, reused: false }));
    const setIgPlaceDays = mock(async () => {});
    const router = createInstagramPlacesRouter({ enqueue, listJobs: noopListJobs, retryJob: noopRetryJob, reextractJob: noopReextractJob, listExtractedPlaces: noopListExtractedPlaces, listIgPlaceDays: noopListIgPlaceDays, setIgPlaceDays });
    return { app: new Hono().use('*', withAuth(userId)).route('/', router), enqueue, setIgPlaceDays };
  };
  const streamed = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 64 * 1024) controller.enqueue(bytes.slice(at, at + 64 * 1024));
        controller.close();
      },
    });
  };

  test('a 1 MB import body is refused with 413 before anything is queued', async () => {
    const { app, enqueue } = make('big-post');
    const body = JSON.stringify({ url: 'https://www.instagram.com/p/ABC', padding: 'y'.repeat(MB) });
    const res = await app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }, body });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe('too_large');
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('a 1 MB import body streamed with no length is refused with 413 too', async () => {
    const { app, enqueue } = make('big-stream');
    const body = streamed(JSON.stringify({ url: 'https://www.instagram.com/p/ABC', padding: 'y'.repeat(MB) }));
    const res = await app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(413);
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('a 1 MB days body is refused with 413 before anything is saved', async () => {
    const { app, setIgPlaceDays } = make('big-days');
    const body = JSON.stringify({ days: [1], padding: 'y'.repeat(MB) });
    const res = await app.request('/extracted/1/days', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }, body });
    expect(res.status).toBe(413);
    const viaStream = await app.request('/extracted/1/days', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: streamed(body), duplex: 'half' } as RequestInit);
    expect(viaStream.status).toBe(413);
    expect(setIgPlaceDays).not.toHaveBeenCalled();
  });

  test('a link longer than 2048 characters is refused', async () => {
    const { app, enqueue } = make('long-link');
    const url = `https://www.instagram.com/p/ABC/?igsh=${'a'.repeat(2048)}`;
    const res = await app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    expect(res.status).toBe(400);
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('a full paste of 50 of the longest links still queues', async () => {
    const { app, enqueue } = make('long-paste');
    const urls = Array.from({ length: 50 }, (_, i) => {
      const base = `https://www.instagram.com/p/P${i}/?igsh=`;
      return base + 'a'.repeat(2048 - base.length);
    });
    const res = await app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls }) });
    expect(res.status).toBe(202);
    expect(enqueue).toHaveBeenCalledTimes(50);
  });
});
