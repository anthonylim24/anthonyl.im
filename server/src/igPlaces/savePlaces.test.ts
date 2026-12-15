// server/src/igPlaces/savePlaces.test.ts
import { test, expect, describe, mock } from 'bun:test';
import { createSavePlaces, upsertPostFactory } from './savePlaces';
import { createSupabaseClient } from './supabase';
import type { EnrichedPlace, PostPayload } from './types';

const payload: PostPayload = {
  shortcode: 'A', caption: 'C', mediaItems: [{ type: 'image', url: 'i.jpg' }],
  source: 'bright-data', raw: { x: 1 },
};
const place = (over: Partial<EnrichedPlace> = {}): EnrichedPlace => ({
  name: '어니언', name_romanized: 'Onion', city: 'Seoul', category: 'cafe',
  confidence: 0.9, is_subject: true, supporting_quote: 'q',
  signal_source: 'caption', vote_count: 3, confidence_band: 'high',
  address: 'A', lat: 37.5, lng: 127, google_place_id: 'GP',
  phone: null, rating: 4.6, business_types: ['cafe'],
  geocode_source: 'google', geocode_kakao_id: null, geocode_disagree: false,
  ...over,
});

describe('upsertPost', () => {
  test('upserts through ig_upsert_post and returns the id', async () => {
    const rpc = mock(async () => 42);
    const upsert = upsertPostFactory({ rpc } as any);
    const id = await upsert('dedupe-A', 'https://i', payload, undefined, undefined);
    expect(id).toBe(42);
    expect((rpc.mock.calls[0] as any[])[0]).toBe('ig_upsert_post');
    expect((rpc.mock.calls[0] as any[])[1]).toMatchObject({
      p_dedupe_key: 'dedupe-A', p_url: 'https://i', p_shortcode: 'A', p_caption: 'C',
      p_transcript: null, p_ocr_text: null, p_owner_username: null, p_location_tag: null, p_media: null,
    });
  });

  test('kept pictures are sent; none kept is sent as not produced', async () => {
    const rpc = mock(async () => 42);
    const upsert = upsertPostFactory({ rpc } as any);
    await upsert('d', 'https://i', payload, undefined, undefined, [{ n: 0, type: 'image' }]);
    await upsert('d', 'https://i', payload, undefined, undefined, []);
    await upsert('d', 'https://i', payload, undefined, undefined);
    const media = rpc.mock.calls.map((call) => ((call as any[])[1] as any).p_media);
    expect(media).toEqual([[{ n: 0, type: 'image' }], null, null]);
  });

  test('before ig_upsert_post exists, a plain upsert keeps the same post and clears another', async () => {
    const rpc = mock(async () => { throw new Error('supabase POST /rpc/ig_upsert_post → 404: {"code":"PGRST202"}'); });
    let stored = 'A';
    const select = mock(async () => [{ shortcode: stored }]);
    const insert = mock(async () => [{ id: 9 }]);
    const upsert = upsertPostFactory({ rpc, select, insert } as any);
    expect(await upsert('d', 'https://i', payload, undefined, undefined)).toBe(9);
    stored = 'OTHER';
    await upsert('d', 'https://i', payload, undefined, undefined);
    const rows = insert.mock.calls.map((call) => (call as any[])[1]);
    expect('transcript' in rows[0]).toBe(false);
    expect(rows[1]).toMatchObject({ transcript: null, ocr_text: null, media: [] });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test('a 200 from ig_upsert_post with an empty or garbled body fails the write instead of giving post id 0', async () => {
    for (const body of ['', 'null', '{}', '[]', '0', '-3', '1.5', '"abc"', '<html>bad gateway</html>']) {
      const sb = createSupabaseClient({
        url: 'https://sb.test', serviceKey: 'k',
        fetch: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch,
      });
      await expect(upsertPostFactory(sb)('d', 'https://i', payload, undefined, undefined))
        .rejects.toThrow('returned no post id');
    }
  });

  test('a post id sent as a number or a numeric string is the post id', async () => {
    for (const body of ['42', '"42"']) {
      const sb = createSupabaseClient({
        url: 'https://sb.test', serviceKey: 'k',
        fetch: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch,
      });
      expect(await upsertPostFactory(sb)('d', 'https://i', payload, undefined, undefined)).toBe(42);
    }
  });

  test('the plain upsert fails the write when no row comes back', async () => {
    const rpc = mock(async () => { throw new Error('{"code":"PGRST202"}'); });
    const upsert = upsertPostFactory({ rpc, select: mock(async () => []), insert: mock(async () => []) } as any);
    await expect(upsert('d', 'https://i', payload, undefined, undefined)).rejects.toThrow('returned no post id');
  });

  test('any other ig_upsert_post failure fails the write', async () => {
    const rpc = mock(async () => { throw new Error('supabase POST /rpc/ig_upsert_post → 503'); });
    const insert = mock(async () => [{ id: 9 }]);
    const upsert = upsertPostFactory({ rpc, insert } as any);
    await expect(upsert('d', 'https://i', payload, undefined, undefined)).rejects.toThrow('503');
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('savePlaces', () => {
  test('inserts each place row scoped to user_id + post_id', async () => {
    const insert = mock(async () => [{ id: 1 }]);
    const sb: any = { insert };
    const save = createSavePlaces(sb);
    await save(99, 'user-1', [place(), place({ name: '광장시장', category: 'other' })]);
    expect(insert).toHaveBeenCalledTimes(2);
    const firstArgs = (insert.mock.calls[0] as any[])[1];
    expect(firstArgs.user_id).toBe('user-1');
    expect(firstArgs.post_id).toBe(99);
    expect(firstArgs).toMatchObject({ busyness: null, busyness_due_at: 'epoch', busyness_attempts: 0 });
  });

  test('one row with an invalid enum (22P02) does NOT drop the rest', async () => {
    // Simulate Postgres rejecting the bad-enum row while accepting the
    // other two. Without the recoverable-error path this used to throw
    // and lose every successful insert in the batch.
    const insert = mock(async (_table: string, row: any) => {
      if (row.name === 'BAD') {
        throw new Error('invalid input value for enum ig_place_category: "bakery" (22P02)');
      }
      return [{ id: 1 }];
    });
    const sb: any = { insert };
    const save = createSavePlaces(sb);
    await save(99, 'user-1', [
      place({ name: 'OK1' }),
      place({ name: 'BAD' }),
      place({ name: 'OK2' }),
    ]);
    expect(insert).toHaveBeenCalledTimes(3);
    // No throw, no rejection — the two good rows are persisted.
  });

  test('throws only when EVERY row fails with a non-recoverable error', async () => {
    const insert = mock(async () => {
      throw new Error('Supabase 500 — unrecoverable');
    });
    const sb: any = { insert };
    const save = createSavePlaces(sb);
    let caught: unknown;
    try {
      await save(99, 'user-1', [place({ name: 'X' }), place({ name: 'Y' })]);
    } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(Error);
  });

  test('duplicate (23505) row is treated as success', async () => {
    const insert = mock(async (_t: string, row: any) => {
      if (row.name === 'DUPE') {
        throw new Error('duplicate key value violates unique constraint (23505)');
      }
      return [{ id: 1 }];
    });
    const update = mock(async () => []);
    const sb: any = { insert, update };
    const save = createSavePlaces(sb);
    await save(99, 'user-1', [place({ name: 'OK' }), place({ name: 'DUPE' })]);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith('instagram_places', expect.anything(),
      { post_id: 99, user_id: 'user-1', google_place_id: 'GP' }, { select: 'id' });
  });

  test('refreshes evidence for a same-post Google ID alias without overwriting the saved name or state', async () => {
    const insert = mock(async () => { throw new Error('duplicate key (23505)'); });
    const update = mock(async () => [{ id: 17 }]);
    const save = createSavePlaces({ insert, update } as any);
    await save(99, 'user-1', [place({ name: 'Cafe Onion Seongsu', supporting_quote: 'spoken venue name', signal_source: 'transcript' })]);
    expect(update).toHaveBeenCalledWith('instagram_places',
      expect.objectContaining({ supporting_quote: 'spoken venue name', signal_source: 'transcript' }),
      { post_id: 99, user_id: 'user-1', google_place_id: 'GP' }, { select: 'id' });
    expect((update.mock.calls[0] as unknown[])[1]).not.toHaveProperty('name');
    expect((update.mock.calls[0] as unknown[])[1]).not.toHaveProperty('status');
    expect((update.mock.calls[0] as unknown[])[1]).not.toHaveProperty('busyness_due_at');
  });
});
