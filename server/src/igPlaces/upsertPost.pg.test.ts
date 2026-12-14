// server/src/igPlaces/upsertPost.pg.test.ts
// upsertPost against a real Postgres (PGlite) running ig_upsert_post as the
// migration defines it.
import { test, expect, describe, beforeAll, beforeEach, afterEach } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { snapshotDatabase } from './__fixtures__/pglite';
import { upsertPostFactory } from './savePlaces';
import type { SupabaseClient } from './supabase';
import type { PostPayload } from './types';

const migration = await Bun.file(
  new URL('../../../supabase/migrations/20261211_ig_upsert_post.sql', import.meta.url),
).text();

const key = 'https://www.instagram.com/reel/A';
const payload: PostPayload = {
  shortcode: 'A', caption: 'C', mediaItems: [{ type: 'image', url: 'i.jpg' }],
  source: 'bright-data', raw: { x: 1 },
};
const full: PostPayload = { ...payload, ownerUsername: 'author', locationTag: { name: 'Seoul' } as any };

let db: PGlite;
let baseSnapshot: Blob;

beforeAll(async () => {
  baseSnapshot = await snapshotDatabase(prepareBase);
});

beforeEach(() => {
  db = new PGlite({ loadDataDir: baseSnapshot });
});

afterEach(async () => {
  await db.close();
});

async function prepareBase(db: PGlite) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.instagram_posts (
      id bigserial primary key,
      dedupe_key text not null unique,
      url text not null,
      shortcode text,
      owner_username text,
      caption text,
      transcript text,
      ocr_text text,
      media_urls jsonb not null default '[]'::jsonb,
      location_tag jsonb,
      raw jsonb,
      source text not null,
      fetched_at timestamptz not null default now(),
      media jsonb not null default '[]'::jsonb
    );
  `);
  await db.exec(migration);
}

const sqlValue = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

/** The Supabase client's calls upsertPost makes, run on PGlite. `hooks` let a
 *  test hold a read or a write to force an interleaving. */
function client(hooks: {
  afterRead?: () => Promise<void>;
  beforeWrite?: (transcript: unknown) => Promise<void>;
  afterWrite?: (transcript: unknown) => void;
} = {}): SupabaseClient {
  return {
    async select<T>(_table: string, opts: any = {}) {
      const res = await db.query('select shortcode from public.instagram_posts where dedupe_key = $1', [opts.eq.dedupe_key]);
      await hooks.afterRead?.();
      return res.rows as T[];
    },
    async insert<T>(_table: string, row: any) {
      await hooks.beforeWrite?.(row.transcript);
      const cols = Object.keys(row);
      const res = await db.query(
        `insert into public.instagram_posts (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
         on conflict (dedupe_key) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')} returning id`,
        cols.map((c) => sqlValue(row[c])),
      );
      hooks.afterWrite?.(row.transcript);
      return res.rows as T[];
    },
    async rpc<T>(fn: string, args: any = {}) {
      await hooks.beforeWrite?.(args.p_transcript);
      const names = Object.keys(args);
      const res = await db.query<{ id: number }>(
        `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as id`,
        names.map((n) => sqlValue(args[n])),
      );
      hooks.afterWrite?.(args.p_transcript);
      return res.rows[0].id as T;
    },
    async update() { throw new Error('unused'); },
    async delete() { throw new Error('unused'); },
  };
}

async function row() {
  return (await db.query<Record<string, unknown>>('select * from public.instagram_posts where dedupe_key = $1', [key])).rows[0];
}

async function storeOtherPost() {
  await db.query(
    `insert into public.instagram_posts (dedupe_key, url, shortcode, caption, transcript, ocr_text, owner_username, location_tag, source, media)
     values ($1, $1, 'OTHER', 'other caption', 'the other post''s words', 'the other post''s text', 'someone-else', '{"name":"Busan"}', 'apify', '[{"n":0,"type":"image"}]')`,
    [key],
  );
}

describe('upsertPost on Postgres', () => {
  test('a caption-only read leaves what an earlier full read of the same post saved', async () => {
    const upsert = upsertPostFactory(client());
    const id = await upsert(key, key, full, 'spoken words', 'on-screen text', [{ n: 0, type: 'image' }]);
    expect(await upsert(key, key, { ...payload, caption: 'C2' }, undefined, undefined)).toBe(id);
    expect(await row()).toMatchObject({
      caption: 'C2', transcript: 'spoken words', ocr_text: 'on-screen text',
      owner_username: 'author', location_tag: { name: 'Seoul' }, media: [{ n: 0, type: 'image' }],
    });
  });

  test("a read that corrects the row's post clears the old post's fields it did not produce", async () => {
    await storeOtherPost();
    await upsertPostFactory(client())(key, key, { ...payload, ownerUsername: 'author' }, 'new words', undefined);
    expect(await row()).toMatchObject({
      shortcode: 'A', caption: 'C', transcript: 'new words', owner_username: 'author',
      ocr_text: null, location_tag: null, media: [],
    });
  });

  test('two reads repairing a post at once: a caption-only write after the full one keeps its transcript and text', async () => {
    await storeOtherPost();
    // Both reads look at the row before either writes, and the full read's
    // write lands first.
    let reads = 0;
    let bothRead!: () => void;
    const readsDone = new Promise<void>((r) => { bothRead = r; });
    let fullWritten!: () => void;
    const fullDone = new Promise<void>((r) => { fullWritten = r; });
    const sb = client({
      afterRead: async () => { if (++reads === 2) bothRead(); await readsDone; },
      beforeWrite: async (transcript) => { if (!transcript) await fullDone; },
      afterWrite: (transcript) => { if (transcript) fullWritten(); },
    });
    const upsert = upsertPostFactory(sb);
    await Promise.all([
      upsert(key, key, full, 'spoken words', 'on-screen text', [{ n: 0, type: 'image' }]),
      upsert(key, key, { ...payload, caption: 'C2' }, undefined, undefined),
    ]);
    expect(await row()).toMatchObject({
      shortcode: 'A', caption: 'C2', transcript: 'spoken words', ocr_text: 'on-screen text',
      owner_username: 'author', location_tag: { name: 'Seoul' }, media: [{ n: 0, type: 'image' }],
    });
  });

  test('only the service role may call ig_upsert_post', async () => {
    const res = await db.query<{ role: string; allowed: boolean }>(
      `select r as role, has_function_privilege(r, 'public.ig_upsert_post(text, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, jsonb)', 'execute') as allowed
       from unnest(array['anon', 'authenticated', 'service_role']) r`,
    );
    expect(res.rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ]);
  });
});
