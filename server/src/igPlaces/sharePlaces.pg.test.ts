// server/src/igPlaces/sharePlaces.pg.test.ts
// ig_share_places_from_other_user against a real Postgres (PGlite), defined
// by the migrations in the order production applied them.
import { test, expect, describe, beforeAll, beforeEach, afterEach } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { snapshotDatabase } from './__fixtures__/pglite';
import { createBusynessEnrichment } from './enrichBusyness';
import { createQueue } from './queue';
import type { SupabaseClient } from './supabase';
import { listExtractedPlaces } from './wire';

const migration = (name: string) =>
  Bun.file(new URL(`../../../supabase/migrations/${name}`, import.meta.url)).text();
const migrations = await Promise.all([
  migration('20261114_ig_job_lifecycle.sql'),
  migration('20261211_ig_share_whole_extraction.sql'),
  migration('20261212_ig_deferred_busyness.sql'),
  migration('20261213_ig_import_inbox.sql'),
]);

const key = 'https://www.instagram.com/p/A';
const extracted = ['Cafe Mallory', 'Rival Restaurant', 'Night Market'];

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
    create schema extensions;
    create type ig_job_status as enum ('pending','running','done','failed','dead');
    create type ig_job_step as enum ('queued','fetching','bundling','extracting','geocoding','saving','done');
    create type ig_place_category as enum ('restaurant','cafe','bar','shopping','activity','hotel','landmark','other');
    create type ig_signal_source as enum ('caption','transcript','ocr','location_tag','multiple');
    create type ig_confidence_band as enum ('high','medium','low');
    create table public.instagram_jobs (
      id bigserial primary key,
      user_id text not null,
      url text not null,
      dedupe_key text not null,
      status ig_job_status not null default 'pending',
      step ig_job_step not null default 'queued',
      step_started_at timestamptz,
      attempts int not null default 0,
      max_attempts int not null default 5,
      last_error text,
      skip_video boolean not null default false,
      scheduled_for timestamptz not null default now(),
      locked_at timestamptz,
      locked_by text,
      post_id bigint,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (user_id, dedupe_key)
    );
    create table public.instagram_job_logs (
      id bigserial primary key,
      job_id bigint not null references public.instagram_jobs(id) on delete cascade,
      step ig_job_step, level text, message text
    );
    create table public.instagram_posts (
      id bigserial primary key,
      dedupe_key text not null unique,
      url text not null
    );
    create table public.instagram_places (
      id bigserial primary key,
      post_id bigint not null references public.instagram_posts(id) on delete cascade,
      user_id text not null,
      name text not null,
      name_romanized text, city text,
      category ig_place_category not null default 'other',
      address text, lat double precision, lng double precision,
      google_place_id text, phone text, rating real,
      business_types jsonb default '[]'::jsonb,
      is_subject boolean not null default false,
      confidence real not null default 0,
      confidence_band ig_confidence_band not null default 'low',
      supporting_quote text,
      signal_source ig_signal_source,
      vote_count smallint not null default 1,
      geocode_source text, geocode_kakao_id text,
      geocode_disagree boolean not null default false,
      busyness text, busyness_source text, busyness_confidence real,
      status text not null default 'extracted',
      created_at timestamptz not null default now()
    );
    create unique index on public.instagram_places (user_id, google_place_id) where google_place_id is not null;
    create unique index on public.instagram_places (post_id, user_id, name);
  `);
  await db.exec(migrations[0]);
}

/** A finished import of the post by `userId`, with the places it extracted. */
async function finishedImport(userId: string): Promise<number> {
  const post = await db.query<{ id: number }>(
    `insert into public.instagram_posts (dedupe_key, url) values ($1, $1)
     on conflict (dedupe_key) do update set url = excluded.url returning id`, [key]);
  const postId = post.rows[0].id;
  await db.query(
    `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id)
     values ($1, $2, $2, 'done', 'done', $3)`, [userId, key, postId]);
  for (const [i, name] of extracted.entries()) {
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id, category, confidence)
       values ($1, $2, $3, $4, 'restaurant', 0.9)`, [postId, userId, name, `g-${i}`]);
  }
  return postId;
}

/** What the user's "remove this place" does (removeExtractedPlace). */
async function remove(userId: string, names: string[]) {
  await db.query(
    `update public.instagram_places set status = 'rejected' where user_id = $1 and name = any($2)`, [userId, names]);
}

/** A brand-new pending job, then the share the queue runs for it. */
async function enqueueAndShare(userId: string): Promise<number> {
  await db.query(`insert into public.instagram_jobs (user_id, url, dedupe_key) values ($1, $2, $2)`, [userId, key]);
  const res = await db.query<{ n: number }>(
    'select public.ig_share_places_from_other_user($1, $2) as n', [userId, key]);
  return res.rows[0].n;
}

async function places(userId: string) {
  const res = await db.query<{ name: string; status: string }>(
    'select name, status from public.instagram_places where user_id = $1 order by name', [userId]);
  return res.rows;
}

async function job(userId: string) {
  const res = await db.query<{ status: string; step: string; post_id: number | null }>(
    'select status, step, post_id from public.instagram_jobs where user_id = $1', [userId]);
  return res.rows[0];
}

const everyPlace = [...extracted].sort().map((name) => ({ name, status: 'extracted' }));

describe('durable import queue on Postgres', () => {
  test('continued work survives duplicate submits and a stale worker retry', async () => {
    await db.exec(migrations[3]);
    const storage: Pick<SupabaseClient, 'rpc' | 'update'> = {
      async rpc<T>(name: string, args: object = {}): Promise<T> {
        const entries = Object.entries(args);
        const params = entries.map(([key], i) => `${key} => $${i + 1}`).join(',');
        const { rows } = await db.query<T>(`select * from ${name}(${params})`, entries.map(([, value]) => value));
        return (name === 'ig_share_places_from_other_user' ? 0 : rows) as T;
      },
      async update<T>(table: string, patch: object, eq: Record<string, unknown>): Promise<T[]> {
        const changes = Object.entries(patch);
        const match = Object.entries(eq);
        const set = changes.map(([key], i) => `${key} = $${i + 1}`).join(',');
        const where = match.map(([key], i) => `${key} = $${changes.length + i + 1}`).join(' and ');
        const { rows } = await db.query<T>(`update ${table} set ${set} where ${where} returning id`,
          [...changes, ...match].map(([, value]) => value));
        return rows;
      },
    };
    const queue = createQueue(storage as SupabaseClient, { normalize: (url) => url });
    const { jobId } = await queue.enqueue('owner', key, { skipVideo: true });
    const quick = (await queue.claim('worker'))!;
    expect(quick).toMatchObject({ id: jobId, skipVideo: true });
    await Promise.all([queue.continueWithMedia(quick), queue.continueWithMedia(quick)]);
    const full = (await queue.claim('worker'))!;
    expect(full).toMatchObject({ id: jobId, skipVideo: false, attempts: 1 });
    await Promise.all([
      queue.enqueue('owner', key, { skipVideo: true }),
      queue.continueWithMedia(quick),
      queue.complete(quick, 123, 'no_named_venue'),
    ]);
    expect(await queue.claim('other-worker')).toBeNull();
    await queue.complete(full, 456, 'evidence_unavailable');
    expect((await db.query('select id, status, skip_video, post_id, empty_outcome from instagram_jobs')).rows)
      .toEqual([{ id: jobId, status: 'done', skip_video: false, post_id: 456, empty_outcome: 'evidence_unavailable' }]);
  });

  test('manual re-read is owner-scoped, queues only once and keeps place evidence', async () => {
    await db.exec(migrations[3]);
    await finishedImport('owner');
    const { rows: [{ id }] } = await db.query<{ id: number }>('select id from instagram_jobs');
    const readAgain = (user: string) => db.query('select ig_reextract_job($1, $2) as queued', [id, user]);
    expect((await readAgain('someone else')).rows).toEqual([{ queued: false }]);
    expect((await readAgain('owner')).rows).toEqual([{ queued: true }]);
    expect((await readAgain('owner')).rows).toEqual([{ queued: false }]);
    expect((await db.query('select status, skip_video from instagram_jobs')).rows).toEqual([{ status: 'pending', skip_video: false }]);
    expect((await db.query('select name from instagram_places where user_id = $1 order by id', ['owner'])).rows)
      .toEqual(extracted.map((name) => ({ name })));
  });
});

describe('ig_share_places_from_other_user on Postgres', () => {
  beforeEach(async () => {
    // The share migration twice: rerunning it is safe.
    await db.exec(migrations[1]);
    await db.exec(migrations[1]);
  });

  test('a later importer gets every place the extraction produced, not only those the first importer kept', async () => {
    const postId = await finishedImport('mallory');
    await remove('mallory', ['Rival Restaurant', 'Night Market']);

    expect(await enqueueAndShare('alice')).toBe(3);
    expect(await places('alice')).toEqual(everyPlace);
    expect(await job('alice')).toEqual({ status: 'done', step: 'done', post_id: postId });
  });

  test('a first importer who removed every place still leaves the whole extraction to share', async () => {
    const postId = await finishedImport('mallory');
    await remove('mallory', extracted);

    expect(await enqueueAndShare('alice')).toBe(3);
    expect(await places('alice')).toEqual(everyPlace);
    expect(await job('alice')).toEqual({ status: 'done', step: 'done', post_id: postId });
  });

  test("the first importer's removals stay theirs", async () => {
    await finishedImport('mallory');
    await remove('mallory', ['Rival Restaurant']);
    await enqueueAndShare('alice');

    expect(await places('mallory')).toEqual([
      { name: 'Cafe Mallory', status: 'extracted' },
      { name: 'Night Market', status: 'extracted' },
      { name: 'Rival Restaurant', status: 'rejected' },
    ]);
  });

  test('a partial copy whose only place was removed does not replace a complete extraction', async () => {
    const postId = await finishedImport('alice');
    await db.query(`update public.instagram_jobs set updated_at = now() - interval '1 hour' where user_id = 'alice'`);
    // Bob already has two of the post's places from another post, so his
    // share gets only the third, which he then removes.
    const other = await db.query<{ id: number }>(
      `insert into public.instagram_posts (dedupe_key, url) values ('B', 'B') returning id`);
    for (const i of [1, 2]) {
      await db.query(
        `insert into public.instagram_places (post_id, user_id, name, google_place_id) values ($1, 'bob', $2, $3)`,
        [other.rows[0].id, extracted[i], `g-${i}`]);
    }
    expect(await enqueueAndShare('bob')).toBe(1);
    await remove('bob', ['Cafe Mallory']);

    expect(await enqueueAndShare('carol')).toBe(3);
    expect(await places('carol')).toEqual(everyPlace);
    expect(await job('carol')).toEqual({ status: 'done', step: 'done', post_id: postId });
  });

  test('a newer, smaller video read still shares the place only it found', async () => {
    const postId = await finishedImport('alice');
    await db.query(`update public.instagram_jobs set updated_at = now() - interval '1 hour' where user_id = 'alice'`);
    // Bob's "Watch the video" re-read replaced his places with two, one of
    // which the caption read missed.
    await db.query(
      `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id)
       values ('bob', $1, $1, 'done', 'done', $2)`, [key, postId]);
    for (const [name, g] of [['Night Market', 'g-2'], ['Corner Bakery', 'g-9']]) {
      await db.query(
        `insert into public.instagram_places (post_id, user_id, name, google_place_id) values ($1, 'bob', $2, $3)`,
        [postId, name, g]);
    }

    expect(await enqueueAndShare('carol')).toBe(4);
    expect(await places('carol')).toEqual(
      [...extracted, 'Corner Bakery'].sort().map((name) => ({ name, status: 'extracted' })));
    expect(await job('carol')).toEqual({ status: 'done', step: 'done', post_id: postId });
  });

  test('with no other finished import the job is left for the pipeline', async () => {
    expect(await enqueueAndShare('alice')).toBe(0);
    expect(await places('alice')).toEqual([]);
    expect(await job('alice')).toMatchObject({ status: 'pending', step: 'queued', post_id: null });
  });

  test('shares discoveries from finished jobs for the same post under alternate links', async () => {
    const postId = await finishedImport('direct');
    const shareLink = 'https://www.instagram.com/share/reel/alias';
    await db.query(
      `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id, attempts)
       values ('alias', $1, $1, 'done', 'done', $2, 1)`, [shareLink, postId]);
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id)
       values ($1, 'alias', 'Corner Bakery', 'g-9')`, [postId]);

    expect(await enqueueAndShare('carol')).toBe(4);
    expect(await places('carol')).toEqual(
      [...extracted, 'Corner Bakery'].sort().map((name) => ({ name, status: 'extracted' })));
    expect(await job('carol')).toEqual({ status: 'done', step: 'done', post_id: postId });
  });

  test('a newer worker extraction supplies the place details even after an older caption job is resubmitted', async () => {
    const postId = await finishedImport('caption');
    await db.exec(`update public.instagram_jobs
      set attempts = 1, step_started_at = now() - interval '1 hour', updated_at = now() + interval '1 minute'
      where user_id = 'caption'`);
    await db.query(
      `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id, attempts, step_started_at)
       values ('video', $1, $1, 'done', 'done', $2, 1, now())`, [key, postId]);
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id, signal_source)
       values ($1, 'video', 'Cafe seen in the video', 'g-0', 'transcript')`, [postId]);

    expect(await enqueueAndShare('carol')).toBe(3);
    expect(await places('carol')).toContainEqual({ name: 'Cafe seen in the video', status: 'extracted' });
  });

  test('a newer worker wins a name conflict even when its Google ID sorts later', async () => {
    const postId = await finishedImport('caption');
    await db.exec(`update public.instagram_jobs
      set attempts = 1, step_started_at = now() - interval '1 hour'
      where user_id = 'caption'`);
    await db.query(
      `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id, attempts, step_started_at)
       values ('video', $1, $1, 'done', 'done', $2, 1, now())`, [key, postId]);
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id, address)
       values ($1, 'video', 'Cafe Mallory', 'g-z', '50 Main Street')`, [postId]);

    expect(await enqueueAndShare('carol')).toBe(3);
    const copied = await db.query(
      `select google_place_id, address from public.instagram_places where user_id = 'carol' and name = 'Cafe Mallory'`);
    expect(copied.rows).toEqual([{ google_place_id: 'g-z', address: '50 Main Street' }]);
  });

  test('an alternate-link job does not make places it left untouched look newer', async () => {
    const postId = await finishedImport('caption');
    await db.exec(`update public.instagram_jobs
      set attempts = 1, step_started_at = '2026-12-10 10:00Z'
      where user_id = 'caption';
      update public.instagram_places set created_at = '2026-12-10 10:00Z' where user_id = 'caption';`);
    await db.query(
      `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id, attempts, step_started_at)
       values ('video', $1, $1, 'done', 'done', $3, 1, '2026-12-10 11:00Z'),
              ('caption', $2, $2, 'done', 'done', $3, 1, '2026-12-10 12:00Z')`,
      [key, 'https://www.instagram.com/share/reel/alias', postId]);
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id, created_at)
       values ($1, 'video', 'Cafe seen in the video', 'g-0', '2026-12-10 11:00Z'),
              ($1, 'caption', 'Corner Bakery', 'g-9', '2026-12-10 12:00Z')`, [postId]);

    expect(await enqueueAndShare('carol')).toBe(4);
    expect(await places('carol')).toEqual([
      'Cafe seen in the video', 'Corner Bakery', 'Night Market', 'Rival Restaurant',
    ].map((name) => ({ name, status: 'extracted' })));
  });

  test('a name-only discovery is not discarded when its name matches another place’s Google ID', async () => {
    const postId = await finishedImport('caption');
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name) values ($1, 'caption', 'g-0')`, [postId]);

    expect(await enqueueAndShare('carol')).toBe(4);
    expect(await places('carol')).toContainEqual({ name: 'Cafe Mallory', status: 'extracted' });
    expect(await places('carol')).toContainEqual({ name: 'g-0', status: 'extracted' });
  });

  test('if every candidate conflicts with a place from another post, the job remains pending', async () => {
    await finishedImport('caption');
    const other = await db.query<{ id: number }>(
      `insert into public.instagram_posts (dedupe_key, url) values ('B', 'B') returning id`);
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id)
       select $1, 'carol', name, google_place_id from public.instagram_places where user_id = 'caption'`,
      [other.rows[0].id]);

    expect(await enqueueAndShare('carol')).toBe(0);
    expect(await job('carol')).toEqual({ status: 'pending', step: 'queued', post_id: null });
  });

  test('a worker upsert advances extraction time but removals and instant copies preserve it', async () => {
    const postId = await finishedImport('caption');
    await db.query(
      `insert into public.instagram_places (post_id, user_id, name, google_place_id, category, address)
       values ($1, 'caption', 'Cafe Mallory', 'g-0', 'restaurant', '50 Main Street')
       on conflict (post_id, user_id, name) do update set category = excluded.category, address = excluded.address`,
      [postId]);
    const extraction = async (userId: string) => (await db.query<{ extracted_at: string; address: string }>(
      `select extracted_at::text, address from public.instagram_places where user_id = $1 and name = 'Cafe Mallory'`,
      [userId])).rows[0];
    const worker = await extraction('caption');
    expect(worker.extracted_at).toBeTruthy();

    await remove('caption', ['Cafe Mallory']);
    expect(await extraction('caption')).toEqual(worker);
    expect(await enqueueAndShare('carol')).toBe(3);
    expect(await extraction('carol')).toEqual(worker);
  });

  test('worker inserts stamp extraction time but copying an unknown extraction leaves it unknown', async () => {
    await finishedImport('worker');
    const times = async (userId: string) => (await db.query<{ name: string; extracted_at: string | null }>(
      `select name, extracted_at::text from public.instagram_places where user_id = $1 order by name`, [userId])).rows;
    const original = await times('worker');
    await db.exec(`update public.instagram_places set extracted_at = null where user_id = 'worker' and name = 'Night Market'`);

    expect(await enqueueAndShare('carol')).toBe(3);
    expect(await times('carol')).toEqual(original.map((row) =>
      row.name === 'Night Market' ? { ...row, extracted_at: null } : row));
    expect(original.every((row) => row.extracted_at !== null)).toBe(true);
  });

  test('only the service role may call ig_share_places_from_other_user', async () => {
    const res = await db.query<{ role: string; allowed: boolean }>(
      `select r as role, has_function_privilege(r, 'public.ig_share_places_from_other_user(text, text)', 'execute') as allowed
       from unnest(array['anon', 'authenticated', 'service_role']) r`,
    );
    expect(res.rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ]);
  });
});

test('a non-superuser can apply the share migration without restricted function settings', async () => {
  await db.exec(`
    create role migration_owner nosuperuser;
    grant usage, create on schema public to migration_owner;
    alter table public.instagram_places owner to migration_owner;
    alter function public.ig_share_places_from_other_user(text, text) owner to migration_owner;

    -- PGlite permits custom settings by default; model the production restriction.
    create function reject_restricted_function_setting() returns event_trigger
    language plpgsql as $$
    begin
      if not (select rolsuper from pg_roles where rolname = current_user) and exists (
        select 1 from pg_event_trigger_ddl_commands() c
        join pg_proc p on c.classid = 'pg_proc'::regclass and p.oid = c.objid
        cross join unnest(p.proconfig) as setting(value)
        where setting.value like 'app.ig_sharing_places=%'
      ) then
        raise insufficient_privilege using message = 'permission denied to set parameter "app.ig_sharing_places"';
      end if;
    end $$;
    create event trigger reject_restricted_function_setting on ddl_command_end
      when tag in ('CREATE FUNCTION') execute function reject_restricted_function_setting();
    set role migration_owner;
  `);

  await db.exec(migrations[1]);
  await db.exec('reset role');

  const trigger = await db.query(
    `select tgname from pg_trigger where tgrelid = 'public.instagram_places'::regclass
      and tgname = 'ig_stamp_place_extraction' and not tgisinternal`);
  expect(trigger.rows).toEqual([{ tgname: 'ig_stamp_place_extraction' }]);
});

test('an instant copy made before upgrading cannot outrank known extraction details', async () => {
  const postId = await finishedImport('caption');
  expect(await enqueueAndShare('legacy-copy')).toBe(3);
  await db.exec(`update public.instagram_places set created_at = '2099-01-01' where user_id = 'legacy-copy'`);
  await db.exec(migrations[1]);

  await db.query(
    `insert into public.instagram_jobs (user_id, url, dedupe_key, status, step, post_id, attempts)
     values ('video', $1, $1, 'done', 'done', $2, 1)`,
    ['https://www.instagram.com/share/reel/alias', postId]);
  await db.query(
    `insert into public.instagram_places (post_id, user_id, name, google_place_id)
     values ($1, 'video', 'Cafe seen in the video', 'g-0')`, [postId]);
  await db.exec(`update public.instagram_places set category = 'cafe' where user_id = 'video'`);

  expect(await enqueueAndShare('carol')).toBe(3);
  expect(await places('carol')).toContainEqual({ name: 'Cafe seen in the video', status: 'extracted' });
});

test('copying the older legacy match does not make it win the next share', async () => {
  const postId = await finishedImport('older');
  await finishedImport('newer');
  const other = await db.query<{ id: number }>(
    `insert into public.instagram_posts (dedupe_key, url) values ('B', 'B') returning id`);
  await db.query(`
    update public.instagram_places
       set created_at = '2026-01-01', google_place_id = 'g-old'
     where user_id = 'older' and name = 'Cafe Mallory'`);
  await db.query(`
    update public.instagram_places
       set created_at = '2026-01-02', google_place_id = 'g-new'
     where user_id = 'newer' and name = 'Cafe Mallory'`);
  await db.query(`
    insert into public.instagram_places (post_id, user_id, name, google_place_id)
    values ($1, 'carol', 'Cafe from another post', 'g-new')`, [other.rows[0].id]);
  await db.exec(migrations[1]);

  const cafe = async (userId: string) => (await db.query(
    `select google_place_id, extracted_at from public.instagram_places
      where user_id = $1 and post_id = $2 and name = 'Cafe Mallory'`, [userId, postId])).rows;

  expect(await enqueueAndShare('carol')).toBe(3);
  expect(await cafe('carol')).toEqual([{ google_place_id: 'g-old', extracted_at: null }]);
  expect(await enqueueAndShare('dan')).toBe(3);
  expect(await cafe('dan')).toEqual([{ google_place_id: 'g-new', extracted_at: null }]);
});

test('verified places are public before classification, with exact filters after a recovered lease', async () => {
  await db.exec(migrations[1]);
  await db.exec(migrations[2]);
  await finishedImport('baseline');
  await finishedImport('alice');
  await db.exec(`
    update instagram_jobs set status = 'running' where user_id = 'alice';
    update instagram_places set busyness_due_at = 'epoch', lat = 37.5, lng = 127 where user_id = 'alice';
    update instagram_places set busyness = case when name = 'Night Market' then 'busy' else 'quiet' end
      where user_id = 'baseline';
  `);

  const classification = (name: string) => name === 'Night Market' ? 'busy' : 'quiet';
  let providerUnavailable = false;
  const enrich = createBusynessEnrichment({
    rpc: async <T>(name: string) => {
      expect(name).toBe('ig_claim_busyness');
      const result = await db.query(`select *, busyness_due_at::text as busyness_due_at from public.ig_claim_busyness()`);
      return result.rows as T;
    },
    update: async <T>(table: string, patch: object, eq: Record<string, unknown>) => {
      expect(table).toBe('instagram_places');
      const entries = Object.entries(patch);
      const result = await db.query<T>(
        `update instagram_places set ${entries.map(([key], i) => `${key} = $${i + 3}`).join(', ')}
          where id = $1 and busyness_due_at = $2 returning id`,
        [eq.id, eq.busyness_due_at, ...entries.map(([, value]) => value)],
      );
      return result.rows;
    },
  }, async ({ name }) => {
    if (providerUnavailable) throw new Error('fixture provider unavailable');
    return { busyness: classification(name), source: 'gemini-grounded', confidence: 0.8 };
  });
  const dbFetch = (async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith('instagram_place_day_assignments')) return Response.json([]);
    const filter = url.searchParams.get('busyness')?.slice(3) ?? null;
    const { rows } = await db.query(
      `select * from instagram_places
        where user_id = $1 and status <> 'rejected' and ($2::text is null or busyness = $2)
        order by name`, [url.searchParams.get('user_id')?.slice(3), filter],
    );
    return Response.json(rows, { headers: { 'Content-Range': `*/${rows.length}` } });
  }) as typeof fetch;
  const read = (userId: string, busyness?: string) =>
    listExtractedPlaces({ userId, busyness }, { url: 'https://fixtures.invalid', serviceKey: 'replay', fetch: dbFetch });
  const signal = new AbortController().signal;
  expect(await enrich.claim()).toBeNull();
  await db.exec(`update instagram_jobs set status = 'done' where user_id = 'alice'`);
  const early = await read('alice');
  expect(early.total).toBe(3);
  expect(early.places.every((p) => p.busyness === null && p.lat === 37.5 && p.lng === 127)).toBe(true);
  expect((await read('alice', 'busy')).total).toBe(0);

  const lost = (await enrich.claim())!;
  expect(lost.busyness_attempts).toBe(1);
  expect((await enrich.claim())!.id).not.toBe(lost.id);
  // A different process can take over after its predecessors' leases expire.
  await db.exec(`update instagram_places set busyness_due_at = 'epoch' where user_id = 'alice'`);
  await enrich.process(lost, signal);
  expect((await read('alice', 'quiet')).total).toBe(0);
  const recovered = (await enrich.claim())!;
  expect(recovered).toMatchObject({ id: lost.id, busyness_attempts: 2 });
  providerUnavailable = true;
  await expect(enrich.process(recovered, signal)).rejects.toThrow('fixture provider unavailable');
  expect((await read('alice')).places).toEqual(early.places);
  providerUnavailable = false;
  await db.query(`update instagram_places set busyness_due_at = 'epoch' where id = $1`, [recovered.id]);
  for (let place = await enrich.claim(); place; place = await enrich.claim()) await enrich.process(place, signal);

  for (const level of ['quiet', 'moderate', 'busy', 'very_busy']) {
    const before = await read('baseline', level);
    const after = await read('alice', level);
    expect(after.total).toBe(before.total);
    expect(after.places.map((place) => place.name)).toEqual(before.places.map((place) => place.name));
  }
  const later = await read('alice');
  expect(later.places.map((p) => p.id)).toEqual(early.places.map((p) => p.id));
  expect(later.places.every((p) => p.busyness_source === 'gemini-grounded' && !('busyness_due_at' in p))).toBe(true);
});

test('a share preserves resolved busyness and durably queues only pending copies', async () => {
  await db.exec(migrations[1]);
  await db.exec(migrations[2]);
  await finishedImport('alice');
  await db.exec(`
    update instagram_places set busyness = 'quiet' where name = 'Cafe Mallory';
    update instagram_places set busyness_due_at = 'epoch' where name = 'Night Market';
  `);
  expect(await enqueueAndShare('carol')).toBe(3);
  await db.exec(`delete from instagram_places where user_id = 'alice'`);
  expect((await db.query(`select name, busyness from instagram_places where user_id = 'carol' order by name`)).rows)
    .toEqual([
      { name: 'Cafe Mallory', busyness: 'quiet' },
      { name: 'Night Market', busyness: null },
      { name: 'Rival Restaurant', busyness: null },
    ]);
  expect((await db.query(`select name from public.ig_claim_busyness()`)).rows).toEqual([{ name: 'Night Market' }]);
  expect((await db.query(`select name from public.ig_claim_busyness()`)).rows).toEqual([]);
  const acl = await db.query(
    `select has_function_privilege('anon', 'public.ig_claim_busyness()', 'execute') as anon,
            has_function_privilege('authenticated', 'public.ig_claim_busyness()', 'execute') as authenticated,
            has_function_privilege('service_role', 'public.ig_claim_busyness()', 'execute') as service_role`,
  );
  expect(acl.rows).toEqual([{ anon: false, authenticated: false, service_role: true }]);
});
