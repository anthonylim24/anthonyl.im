import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { isInstagramUrl } from '../igPlaces/normalizeUrl';
import { consumeRateLimit, rateLimitsOff } from '../middleware/rateLimit';
import type { EnqueueResult } from '../igPlaces/queue';
import type { ExtractedPlacesOpts } from '../igPlaces/wire';

export interface InstagramPlacesDeps {
  enqueue: (userId: string, url: string, opts?: { skipVideo?: boolean }) => Promise<EnqueueResult>;
  listJobs: (userId: string, limit?: number, opts?: { logs?: boolean; progress?: boolean }) => Promise<unknown>;
  retryJob: (jobId: number, userId: string) => Promise<boolean>;
  reextractJob: (jobId: number, userId: string) => Promise<boolean>;
  /** Remove an import and the places it gave the user. 'busy': it is being read right now. */
  deleteJob?: (jobId: number, userId: string) => Promise<'deleted' | 'busy' | 'missing'>;
  listExtractedPlaces: (opts: ExtractedPlacesOpts) => Promise<{ places: unknown[]; total: number; hasMore: boolean }>;
  listIgPlaceDays: (opts: { userId: string; placeId: number }) => Promise<number[]>;
  setIgPlaceDays: (opts: { userId: string; placeId: number; days: number[] }) => Promise<void>;
  /** Hide a place from the user's library. Resolves false when it isn't theirs. */
  removeExtractedPlace?: (opts: { userId: string; placeId: number }) => Promise<boolean>;
  /** Runs before an enqueue (after auth, so it can key on the user). Each
   *  enqueued post costs a scrape plus model calls. */
  enqueueRateLimit?: MiddlewareHandler;
}

/** A whole-number query value clamped to [min, max]; `fallback` when absent or not a number. */
export function intQuery(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

const passThrough: MiddlewareHandler = (_c, next) => next();

/**
 * Posts one user may queue a minute. `enqueueRateLimit` counts requests, and
 * one request carries up to 50 posts, each a scrape plus model calls; this
 * counts the posts, with room for one full paste.
 */
const POSTS_PER_MINUTE = { windowMs: 60_000, max: 60 };

/** Posts of one paste enqueued at once. */
const ENQUEUE_LANES = 6;

/** Longer than any post link Instagram hands out, tracking query and all. */
const MAX_URL_CHARS = 2048;

/** Posts one request may carry. */
const MAX_URLS = 50;

/** Room for a full paste of the longest links; every other body here is far smaller. */
export const MAX_BODY_BYTES = 128 * 1024;

const igUrl = z.string().max(MAX_URL_CHARS).refine(isInstagramUrl, 'not an instagram url');

const submitSchema = z.union([
  z.object({ url: igUrl, skipVideo: z.boolean().optional() }),
  z.object({ urls: z.array(igUrl).min(1).max(MAX_URLS), skipVideo: z.boolean().optional() }),
]);

export function createInstagramPlacesRouter(deps: InstagramPlacesDeps) {
  const r = new Hono();
  const countPosts = !rateLimitsOff();

  // Before any body is read: Bun alone would buffer 128 MB a request.
  r.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'too_large' }, 413) }));

  r.post('/', deps.enqueueRateLimit ?? passThrough, zValidator('json', submitSchema), async (c) => {
    const userId = c.get('userId' as never) as string;
    const body = c.req.valid('json');
    const urls = 'url' in body ? [body.url] : body.urls;
    const skipVideo = body.skipVideo;
    if (countPosts) {
      // All or nothing: a paste is queued whole or not at all, so the client
      // never has to work out which of its posts were dropped.
      const consumed = consumeRateLimit(`ig-enqueue-posts:user:${userId}`, POSTS_PER_MINUTE, urls.length);
      if (!consumed.ok) {
        c.header('Retry-After', String(consumed.retryAfter));
        return c.json({ error: 'rate_limited' }, 429);
      }
    }
    // Each enqueue is two database round trips; one at a time, a 50-post
    // paste kept the sheet waiting for seconds. A few at a time, in order.
    const jobs: EnqueueResult[] = new Array(urls.length);
    let next = 0;
    const lane = async () => {
      while (next < urls.length) {
        const i = next++;
        jobs[i] = await deps.enqueue(userId, urls[i]!, { skipVideo });
      }
    };
    await Promise.all(Array.from({ length: Math.min(ENQUEUE_LANES, urls.length) }, lane));
    return c.json({ jobs }, 202);
  });

  r.get('/jobs', async (c) => {
    const userId = c.get('userId' as never) as string;
    const limit = intQuery(c.req.query('limit'), 20, 1, 500);
    if (c.req.query('view') === 'progress') {
      return c.json(await deps.listJobs(userId, limit, { progress: true }));
    }
    // `logs=0`: the trips import sheet never shows pipeline logs.
    const data = await deps.listJobs(userId, limit, { logs: c.req.query('logs') !== '0' });
    return c.json(data);
  });

  r.post('/jobs/:id/retry', async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'invalid job id' }, 400);
    }
    const ok = await deps.retryJob(id, userId);
    if (!ok) return c.json({ error: 'job not found or not in retryable state' }, 404);
    return c.json({ ok: true });
  });

  r.post('/jobs/:id/reextract', async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'invalid job id' }, 400);
    }
    const ok = await deps.reextractJob(id, userId);
    if (!ok) return c.json({ error: 'job not found' }, 404);
    return c.json({ ok: true });
  });

  r.delete('/jobs/:id', async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid job id' }, 400);
    if (!deps.deleteJob) return c.json({ error: 'not supported' }, 501);
    const result = await deps.deleteJob(id, userId);
    if (result === 'missing') return c.json({ error: 'job not found' }, 404);
    if (result === 'busy') return c.json({ error: 'job is being read' }, 409);
    return new Response(null, { status: 204 });
  });

  r.get('/extracted', async (c) => {
    const userId = c.get('userId' as never) as string;
    const limit = intQuery(c.req.query('limit'), 50, 1, 200);
    const offset = intQuery(c.req.query('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
    const category = c.req.query('category');
    const band = c.req.query('band');
    const busyness = c.req.query('busyness');
    const q = c.req.query('q');

    const validCategories = ['restaurant', 'cafe', 'bar', 'shopping', 'activity', 'hotel', 'landmark', 'other'];
    if (category && !validCategories.includes(category)) {
      return c.json({ error: `invalid category: ${category}` }, 400);
    }

    const validBands = ['high', 'medium', 'low'];
    if (band && !validBands.includes(band)) {
      return c.json({ error: `invalid band: ${band}` }, 400);
    }

    const validBusyness = ['quiet', 'moderate', 'busy', 'very_busy'];
    if (busyness && !validBusyness.includes(busyness)) {
      return c.json({ error: `invalid busyness: ${busyness}` }, 400);
    }

    const data = await deps.listExtractedPlaces({ userId, limit, offset, category, band, busyness, q });
    return c.json(data);
  });

  // DELETE /extracted/:id — remove a place from the caller's library
  r.delete('/extracted/:id', async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid place id' }, 400);
    if (!deps.removeExtractedPlace) return c.json({ error: 'not supported' }, 501);
    const ok = await deps.removeExtractedPlace({ userId, placeId: id });
    if (!ok) return c.json({ error: 'place not found' }, 404);
    return new Response(null, { status: 204 });
  });

  // GET /extracted/:id/days — returns { days: number[] } sorted ascending
  r.get('/extracted/:id/days', async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'invalid place id' }, 400);
    }
    const days = await deps.listIgPlaceDays({ userId, placeId: id });
    return c.json({ days });
  });

  const daysSchema = z.object({
    days: z.array(z.number().int().min(1).max(12)).max(12),
  });

  // PUT /extracted/:id/days — body { days: number[] }, replaces the assignment set
  r.put('/extracted/:id/days', zValidator('json', daysSchema), async (c) => {
    const userId = c.get('userId' as never) as string;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'invalid place id' }, 400);
    }
    const { days } = c.req.valid('json');
    // Dedupe and sort
    const deduped = [...new Set(days)].sort((a, b) => a - b);
    try {
      await deps.setIgPlaceDays({ userId, placeId: id, days: deduped });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      if (msg.includes('not found or not owned')) {
        return c.json({ error: 'place not found' }, 404);
      }
      // The message describes the database call (table names, the query), not the request.
      console.error(`[ig-places] saving days for place ${id} failed:`, msg);
      return c.json({ error: 'could not save the days' }, 500);
    }
    return new Response(null, { status: 204 });
  });

  return r;
}
