// server/src/igPlaces/sharePlaces.pg.test.ts
// ig_share_places_from_other_user against a real Postgres (PGlite), defined
// by the migrations in the order production applied them.
import { test, expect, describe, beforeEach } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';

const migration = (name: string) =>
  Bun.file(new URL(`../../../supabase/migrations/${name}`, import.meta.url)).text();
const migrations = await Promise.all([
  migration('20261114_ig_job_lifecycle.sql'),
  migration('20261211_ig_share_whole_extraction.sql'),
]);

const key = 'https://www.instagram.com/p/A';
const extracted = ['Cafe Mallory', 'Rival Restaurant', 'Night Market'];

let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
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
});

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
