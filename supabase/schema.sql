-- ============================================================
-- Breathwork App Schema
-- Run this in the Supabase Dashboard SQL Editor
-- The full schema: every migration in supabase/migrations/ is mirrored here,
-- its revokes and grants included, so a new database needs only this file.
-- ============================================================

-- Profiles: stores Clerk user info
create table if not exists public.profiles (
  user_id    text primary key,
  email      text,
  name       text,
  avatar_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.profiles enable row level security;

create policy "Users manage own profile"
  on public.profiles for all to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

-- Sessions: one row per completed breathing session
create table if not exists public.sessions (
  id               text primary key,
  user_id          text not null,
  technique_id     text not null,
  date             timestamptz not null,
  duration_seconds integer not null,
  rounds           integer not null,
  hold_times       jsonb default '[]',
  custom_phase_durations jsonb,
  max_hold_time    real not null,
  avg_hold_time    real not null,
  created_at       timestamptz default now()
);

alter table if exists public.sessions
  add column if not exists custom_phase_durations jsonb;

-- Optional calm rating before / after the session (1 = tense, 5 = calm).
alter table if exists public.sessions
  add column if not exists mood_before smallint check (mood_before between 1 and 5),
  add column if not exists mood_after  smallint check (mood_after between 1 and 5);

-- The XP the session earned. Null before per-session XP (that XP is in user_state.xp).
alter table if exists public.sessions
  add column if not exists xp integer check (xp >= 0);

alter table public.sessions enable row level security;

create policy "Users manage own sessions"
  on public.sessions for all to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

-- User state: single row per user combining gamification + settings
create table if not exists public.user_state (
  user_id              text primary key,
  xp                   integer default 0,
  earned_badges        jsonb default '[]',
  selected_theme       text default 'default',
  daily_session_count  integer default 0,
  weekly_session_count integer default 0,
  last_daily_reset     text,
  last_weekly_reset    text,
  personal_bests       jsonb default '{}',
  vo2_max_manual       real,
  vo2_max_history      jsonb default '[]',
  settings             jsonb default '{}',
  updated_at           timestamptz default now()
);

-- Daily goal and journey progress (the client's practice store).
alter table if exists public.user_state
  add column if not exists practice jsonb default '{}'::jsonb;

-- Bumped by every write from the client, which writes only over the version it last merged.
alter table if exists public.user_state
  add column if not exists version integer not null default 0;

alter table public.user_state enable row level security;

create policy "Users manage own state"
  on public.user_state for all to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

-- ============================================================
-- Korea entity-about cache
-- Shared read-mostly cache backing the /api/entity/about popover.
-- The server writes new descriptions on first lookup; subsequent
-- visits across the trip planner read straight from this table so
-- we only pay the LLM cost once per unique (type, name, city).
-- ============================================================
create table if not exists public.korea_entity_about (
  key         text primary key,
  description text,
  created_at  timestamptz default now()
);

alter table public.korea_entity_about enable row level security;

-- Only the server (service-role key) writes. Reads are open to the
-- authenticated app so we could front-load descriptions client-side
-- in the future without re-hitting the server.
create policy "Anyone signed in can read entity cache"
  on public.korea_entity_about for select to authenticated
  using (true);

-- ============================================================
-- Instagram → Korea trip place extractor
-- See server/src/igPlaces/README.md
-- ============================================================

create type ig_job_status        as enum ('pending','running','done','failed','dead');
create type ig_place_category    as enum (
  'restaurant','cafe','bar','shopping','activity',
  'hotel','landmark','other'
);
create type ig_signal_source     as enum ('caption','transcript','ocr','location_tag','multiple');
create type ig_confidence_band   as enum ('high','medium','low');

create table if not exists public.instagram_jobs (
  id            bigserial primary key,
  user_id       text not null,
  url           text not null,
  dedupe_key    text not null unique,
  status        ig_job_status not null default 'pending',
  attempts      int not null default 0,
  max_attempts  int not null default 5,
  last_error    text,
  scheduled_for timestamptz not null default now(),
  locked_at     timestamptz,
  locked_by     text,
  post_id       bigint,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists instagram_jobs_ready_idx
  on public.instagram_jobs (scheduled_for) where status = 'pending';
create index if not exists instagram_jobs_watchdog_idx
  on public.instagram_jobs (locked_at) where status = 'running';

create table if not exists public.instagram_posts (
  id             bigserial primary key,
  dedupe_key     text not null unique,
  url            text not null,
  shortcode      text,
  owner_username text,
  caption        text,
  transcript     text,
  ocr_text       text,
  media_urls     jsonb not null default '[]'::jsonb,
  location_tag   jsonb,
  raw            jsonb,
  source         text not null,
  fetched_at     timestamptz not null default now()
);
create table if not exists public.instagram_places (
  id                bigserial primary key,
  post_id           bigint not null references public.instagram_posts(id) on delete cascade,
  user_id           text not null,
  name              text not null,
  name_romanized    text,
  city              text,
  category          ig_place_category not null default 'other',
  address           text,
  lat               double precision,
  lng               double precision,
  google_place_id   text,
  phone             text,
  rating            real,
  business_types    jsonb default '[]'::jsonb,
  is_subject        boolean not null default false,
  confidence        real not null default 0,
  confidence_band   ig_confidence_band not null default 'low',
  supporting_quote  text,
  signal_source     ig_signal_source,
  vote_count        smallint not null default 1,
  geocode_source    text,
  geocode_kakao_id  text,
  geocode_disagree  boolean not null default false,
  status            text not null default 'extracted',
  created_at        timestamptz not null default now()
);
create index if not exists instagram_places_post_idx
  on public.instagram_places (post_id);
create index if not exists instagram_places_user_idx
  on public.instagram_places (user_id, created_at desc);
create unique index if not exists instagram_places_user_google_uq
  on public.instagram_places (user_id, google_place_id)
  where google_place_id is not null;
create unique index if not exists instagram_places_post_user_name_uq
  on public.instagram_places (post_id, user_id, name);

alter table public.instagram_jobs   enable row level security;
alter table public.instagram_posts  enable row level security;
alter table public.instagram_places enable row level security;

create policy "Users read own jobs"
  on public.instagram_jobs for select to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id);
create policy "Users read own places"
  on public.instagram_places for select to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id);
create policy "Any authed read posts"
  on public.instagram_posts for select to authenticated
  using (true);

-- ============================================================
-- IG worker queue helpers (server uses these via PostgREST /rpc/)
-- ============================================================

create or replace function public.ig_enqueue_job(
  p_user_id text, p_url text, p_dedupe_key text
) returns table (id bigint, status ig_job_status, inserted boolean)
language sql security definer as $$
  insert into public.instagram_jobs (user_id, url, dedupe_key)
  values (p_user_id, p_url, p_dedupe_key)
  on conflict (dedupe_key) do update set updated_at = now()
  returning instagram_jobs.id, instagram_jobs.status, (xmax = 0) as inserted;
$$;

create or replace function public.ig_claim_job(p_worker text)
returns setof public.instagram_jobs
language sql security definer set search_path = public, extensions, pg_temp as $$
  with claimed as (
    select id from public.instagram_jobs
     where status = 'pending' and scheduled_for <= now()
       and attempts < max_attempts
     order by scheduled_for
     for update skip locked
     limit 1
  )
  update public.instagram_jobs j
     set status='running', attempts=attempts+1,
         locked_at=now(), locked_by=p_worker, updated_at=now()
    from claimed
   where j.id = claimed.id
  returning j.*;
$$;

create or replace function public.ig_fail_job(
  p_job_id bigint, p_error text, p_retryable boolean
) returns void
language sql security definer set search_path = public, extensions, pg_temp as $$
  update public.instagram_jobs
     set status = case
                    when attempts >= max_attempts then 'dead'::ig_job_status
                    when p_retryable = false      then 'dead'::ig_job_status
                    else 'pending'::ig_job_status
                  end,
         scheduled_for = now() + (interval '1 second'
                                  * power(2, attempts) * 30 * (0.5 + random())),
         last_error = p_error,
         locked_at = null, locked_by = null,
         updated_at = now()
   where id = p_job_id
     and status = 'running';
$$;

create or replace function public.ig_reap_stale(p_threshold_sec int)
returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  reaped int;
  stranded int;
begin
  update public.instagram_jobs
     set status = case when attempts >= max_attempts
                       then 'dead'::ig_job_status
                       else 'pending'::ig_job_status end,
         locked_at=null, locked_by=null,
         last_error='reaped: stale lock', updated_at=now()
   where status='running' and locked_at < now() - (p_threshold_sec * interval '1 second');
  get diagnostics reaped = row_count;

  update public.instagram_jobs
     set status='dead'::ig_job_status,
         last_error=coalesce(last_error, 'out of attempts'),
         updated_at=now()
   where status='pending' and attempts >= max_attempts;
  get diagnostics stranded = row_count;

  return reaped + stranded;
end $$;

-- ============================================================
-- IG job step tracking (per-stage progress for the live UI)
-- ============================================================

do $$ begin
  create type ig_job_step as enum
    ('queued','fetching','bundling','extracting','geocoding','saving','done');
exception when duplicate_object then null;
end $$;

alter table public.instagram_jobs
  add column if not exists step ig_job_step not null default 'queued';

-- ============================================================
-- IG retry: reset a dead/failed job back to pending so the worker
-- picks it up again. Scoped by user_id so the caller can only
-- retry their own jobs (defense-in-depth on top of RLS, since the
-- server uses the service-role key which bypasses RLS).
-- Returns true if the row was matched + updated, false otherwise.
-- ============================================================

create or replace function public.ig_retry_job(p_id bigint, p_user_id text)
returns boolean language plpgsql security definer as $$
declare matched int;
begin
  update public.instagram_jobs
     set status        = 'pending'::ig_job_status,
         step          = 'queued'::ig_job_step,
         attempts      = 0,
         last_error    = null,
         locked_at     = null,
         locked_by     = null,
         scheduled_for = now(),
         updated_at    = now()
   where id = p_id
     and user_id = p_user_id
     and status in ('dead'::ig_job_status, 'failed'::ig_job_status);
  get diagnostics matched = row_count;
  return matched > 0;
end $$;

-- ============================================================
-- IG job per-step logs + step-start timestamp
-- ============================================================

do $$ begin
  create type ig_log_level as enum ('info','warn','error');
exception when duplicate_object then null;
end $$;

create table if not exists public.instagram_job_logs (
  id         bigserial primary key,
  job_id     bigint not null references public.instagram_jobs(id) on delete cascade,
  step       ig_job_step not null,
  level      ig_log_level not null default 'info',
  message    text not null,
  created_at timestamptz not null default now()
);
create index if not exists instagram_job_logs_job_idx
  on public.instagram_job_logs (job_id, id);

alter table public.instagram_job_logs enable row level security;
create policy "Users read logs of their jobs"
  on public.instagram_job_logs for select to authenticated
  using (exists (
    select 1 from public.instagram_jobs j
     where j.id = job_id and j.user_id = ((select auth.jwt()) ->> 'sub')
  ));

create or replace function public.ig_log_job(
  p_job_id bigint, p_step ig_job_step, p_level ig_log_level, p_message text
) returns void language sql security definer as $$
  insert into public.instagram_job_logs (job_id, step, level, message)
  values (p_job_id, p_step, p_level, p_message);
$$;

-- step_started_at: bumped each time step changes; used for ETA on the UI.
alter table public.instagram_jobs
  add column if not exists step_started_at timestamptz;

create or replace function public.ig_set_job_step(
  p_job_id bigint, p_step ig_job_step
) returns void
language sql security definer set search_path = public, extensions, pg_temp as $$
  update public.instagram_jobs
     set step = p_step, step_started_at = now(), locked_at = now(), updated_at = now()
   where id = p_job_id
     and status = 'running';
$$;

-- ============================================================
-- Allow multi-tenant jobs per URL.
-- Was: instagram_jobs.dedupe_key UNIQUE globally
-- Now: UNIQUE (user_id, dedupe_key) — each user gets their own job row.
-- ============================================================
do $$ begin
  alter table public.instagram_jobs drop constraint instagram_jobs_dedupe_key_key;
exception when undefined_object then null;
end $$;

create unique index if not exists instagram_jobs_user_dedupe_key_uq
  on public.instagram_jobs (user_id, dedupe_key);

-- Update enqueue to honor the new per-user uniqueness.
create or replace function public.ig_enqueue_job(
  p_user_id text, p_url text, p_dedupe_key text
) returns table (id bigint, status ig_job_status, inserted boolean)
language sql security definer as $$
  insert into public.instagram_jobs (user_id, url, dedupe_key)
  values (p_user_id, p_url, p_dedupe_key)
  on conflict (user_id, dedupe_key) do update set updated_at = now()
  returning instagram_jobs.id, instagram_jobs.status, (xmax = 0) as inserted;
$$;

alter table public.instagram_jobs add column if not exists empty_outcome text
  check (empty_outcome in ('no_named_venue', 'evidence_unavailable'));

-- Queue a full read without clearing the results already available for review.
create or replace function public.ig_reextract_job(p_id bigint, p_user_id text)
returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  update public.instagram_jobs
     set status='pending', step='queued', skip_video=false, step_started_at=null,
         attempts=0, last_error=null, empty_outcome=null, locked_at=null, locked_by=null,
         scheduled_for=now(), updated_at=now()
   where id=p_id and user_id=p_user_id
     and status in ('done', 'dead', 'failed');
  return found;
end $$;

-- Set the insert default separately so existing rows keep unknown provenance.
-- Shares supply their source timestamp explicitly, including NULL.
alter table public.instagram_places
  add column if not exists extracted_at timestamptz,
  add column if not exists legacy_rank_at timestamptz;

alter table public.instagram_places
  alter column extracted_at set default clock_timestamp();

-- A worker upsert always writes category; a user's status-only edit doesn't.
create or replace function public.ig_stamp_place_extraction()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.extracted_at := clock_timestamp();
  return new;
end $$;

revoke execute on function public.ig_stamp_place_extraction() from public, anon, authenticated;

create or replace trigger ig_stamp_place_extraction
before update of category on public.instagram_places
for each row execute function public.ig_stamp_place_extraction();

-- Cross-user place sharing.
-- Called after enqueue. If another user has a done job for this same
-- dedupe_key with places, copy every distinct place other users' finished
-- imports of it saved (whatever their status, so not only those kept) to the calling user and mark the calling user's
-- (still pending) job as done so the pipeline doesn't re-run. Returns how
-- many of the post's places the caller now has (0 = nothing shared, do the
-- normal pipeline run).
create or replace function public.ig_share_places_from_other_user(
  p_user_id text, p_dedupe_key text
) returns int
language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  this_job_id bigint;
  source_post_id bigint;
  shared int := 0;
begin
  -- Only a job still waiting to run can be finished by sharing.
  select id into this_job_id
    from public.instagram_jobs
   where user_id = p_user_id and dedupe_key = p_dedupe_key
     and status = 'pending'::ig_job_status
   for update;
  if not found then return 0; end if;

  -- Prefer real worker runs (a claim increments attempts) to instant copies.
  -- Rank by the last pipeline step, not updated_at, which a resubmit bumps.
  select j.post_id into source_post_id
    from public.instagram_jobs j
   where j.dedupe_key = p_dedupe_key
     and j.user_id <> p_user_id
     and j.status = 'done'::ig_job_status
     and j.post_id is not null
     and exists (
       select 1 from public.instagram_places ip
        where ip.post_id = j.post_id and ip.user_id = j.user_id
     )
   order by (j.attempts > 0) desc, coalesce(j.step_started_at, j.created_at) desc, j.id desc
   limit 1;
  if not found then return 0; end if;

  -- Every distinct place any other user's finished import of the post saved,
  -- whatever they did to it since, including imports from alternate links.
  -- Newest saved details go first; the unique indexes dedupe names and Google IDs.
  insert into public.instagram_places
    (post_id, user_id, name, name_romanized, city, category, address,
     lat, lng, google_place_id, phone, rating, business_types,
     is_subject, confidence, confidence_band, supporting_quote,
     signal_source, vote_count, geocode_source, geocode_kakao_id,
     geocode_disagree, busyness, busyness_source, busyness_confidence, status, extracted_at, legacy_rank_at,
     busyness_due_at)
  select source_post_id, p_user_id, name, name_romanized, city, category, address,
         lat, lng, google_place_id, phone, rating, business_types,
         is_subject, confidence, confidence_band, supporting_quote,
         signal_source, vote_count, geocode_source, geocode_kakao_id,
         geocode_disagree, busyness, busyness_source, busyness_confidence, 'extracted',
         ip.extracted_at,
         case when ip.extracted_at is null then coalesce(ip.legacy_rank_at, ip.created_at) end,
         case when ip.busyness_due_at is not null then 'epoch'::timestamptz end
    from public.instagram_places ip
   where ip.post_id = source_post_id
     and ip.user_id <> p_user_id
     and exists (
       select 1 from public.instagram_jobs j
        where j.user_id = ip.user_id and j.post_id = ip.post_id
          and j.status = 'done'::ig_job_status
     )
   order by ip.extracted_at desc nulls last,
            case when ip.extracted_at is null then coalesce(ip.legacy_rank_at, ip.created_at) end desc,
            ip.id
  on conflict do nothing;

  -- Without a usable place the queue should still run the pipeline.
  select count(*) into shared
    from public.instagram_places
   where post_id = source_post_id and user_id = p_user_id and status <> 'rejected';
  if shared = 0 then return 0; end if;

  update public.instagram_jobs
     set status='done'::ig_job_status,
         step='done'::ig_job_step,
         post_id=source_post_id,
         locked_at=null, locked_by=null, last_error=null,
         updated_at=now()
   where id = this_job_id and status = 'pending'::ig_job_status;

  return shared;
end $$;

-- ============================================================
-- Migration: add 'comment' to ig_signal_source enum
-- ============================================================
-- NOTE: `alter type … add value` cannot run inside a transaction block
-- alongside data DML. Run this statement in the Supabase SQL editor as a
-- standalone one-time step BEFORE deploying the matching server code.
-- Safe to re-run (the `if not exists` guard is a no-op on subsequent runs).
do $$ begin
  alter type ig_signal_source add value if not exists 'comment';
exception when undefined_object then null; end $$;

-- ============================================================
-- Migration: skip_video column + updated ig_enqueue_job
-- ============================================================
-- Allow the submitter to skip the video pipeline. When true, the worker
-- skips downloadVideo + transcribe + frame extraction + OCR. Cuts job
-- runtime from ~90s to ~10s when the location is already in caption +
-- comments, at the cost of dropping ~15% of extractions whose only
-- signal is audio transcript or burned-in frame text.
alter table public.instagram_jobs
  add column if not exists skip_video boolean not null default false;

-- Update ig_enqueue_job to accept skip_video.
create or replace function public.ig_enqueue_job(
  p_user_id text, p_url text, p_dedupe_key text, p_skip_video boolean default false
) returns table (id bigint, status ig_job_status, inserted boolean)
language sql security definer as $$
  insert into public.instagram_jobs (user_id, url, dedupe_key, skip_video)
  values (p_user_id, p_url, p_dedupe_key, p_skip_video)
  on conflict (user_id, dedupe_key) do update set url = instagram_jobs.url
  returning instagram_jobs.id, instagram_jobs.status, (xmax = 0) as inserted;
$$;

-- ============================================================
-- IG place busyness enrichment
-- busyness: how crowded this place typically is (fetched post-geocode
--   via Gemini 3.1 Flash Lite with Google Maps grounding; Kakao inferred
--   as fallback when Gemini confidence is low).
-- busyness_source: which system produced the value.
-- busyness_confidence: 0..1 confidence score from the source model.
-- ============================================================

alter table public.instagram_places
  add column if not exists busyness text
    check (busyness in ('quiet', 'moderate', 'busy', 'very_busy'))
    default null;

alter table public.instagram_places
  add column if not exists busyness_source text
    check (busyness_source in ('gemini-grounded', 'kakao', 'inferred'))
    default null;

alter table public.instagram_places
  add column if not exists busyness_confidence real default null;

alter table public.instagram_places
  add column if not exists busyness_due_at timestamptz,
  add column if not exists busyness_attempts int not null default 0;

create index if not exists instagram_places_busyness_due_idx
  on public.instagram_places (busyness_due_at, id)
  where busyness_due_at is not null;

-- The due time is also the lease token. A retry or a re-extraction
-- invalidates it, so an obsolete worker can never annotate a newer row.
create or replace function public.ig_claim_busyness()
returns table (
  id bigint, name text, name_romanized text, city text, category public.ig_place_category,
  lat double precision, lng double precision, geocode_kakao_id text,
  busyness_due_at timestamptz, busyness_attempts int
)
language sql
set search_path = '' as $$
  update public.instagram_places ip
     set busyness_due_at = clock_timestamp() + interval '2 minutes',
         busyness_attempts = ip.busyness_attempts + 1
   where ip.id = (
     select p.id from public.instagram_places p
      where p.busyness_due_at <= now()
        and exists (
          select 1 from public.instagram_jobs j
           where j.user_id = p.user_id and j.post_id = p.post_id and j.status = 'done'
        )
      order by p.busyness_due_at, p.id
      limit 1
      for update of p skip locked
   )
  returning ip.id, ip.name, ip.name_romanized, ip.city, ip.category, ip.lat, ip.lng,
            ip.geocode_kakao_id, ip.busyness_due_at, ip.busyness_attempts;
$$;

revoke execute on function public.ig_claim_busyness() from public, anon, authenticated;
grant execute on function public.ig_claim_busyness() to service_role;

-- ============================================================
-- IG place → itinerary day assignment
-- Allows a user to assign their extracted IG places to one or
-- more specific days of the Korea trip (day_n: 1-12).
-- ============================================================

create table if not exists public.instagram_place_day_assignments (
  id          bigserial primary key,
  place_id    bigint not null references public.instagram_places(id) on delete cascade,
  user_id     text   not null,
  day_n       smallint not null check (day_n between 1 and 12),
  created_at  timestamptz not null default now()
);

create unique index if not exists instagram_place_day_assignments_uq
  on public.instagram_place_day_assignments (place_id, user_id, day_n);

create index if not exists instagram_place_day_assignments_user_day_idx
  on public.instagram_place_day_assignments (user_id, day_n);

alter table public.instagram_place_day_assignments enable row level security;

create policy "Users read own ig day assignments"
  on public.instagram_place_day_assignments for select to authenticated
  using (((select auth.jwt()) ->> 'sub') = user_id);

-- Replace the day set for a place. Empty array = unassign all.
create or replace function public.ig_set_place_days(
  p_user_id text, p_place_id bigint, p_days smallint[]
) returns void language plpgsql security definer as $$
begin
  -- Guard: place must belong to the user.
  if not exists (
    select 1 from public.instagram_places
     where id = p_place_id and user_id = p_user_id
  ) then
    raise exception 'place not found or not owned by user';
  end if;
  delete from public.instagram_place_day_assignments
   where user_id = p_user_id and place_id = p_place_id;
  if array_length(p_days, 1) is not null then
    insert into public.instagram_place_day_assignments (place_id, user_id, day_n)
    select p_place_id, p_user_id, unnest(p_days);
  end if;
end $$;

-- ── Multi-trip travel planner ───────────────────────────────────────────
--
-- Trips are stored as whole documents (doc jsonb = the Trip object: metadata,
-- collaborators, days[].items[] with structured locations). All reads/writes
-- go through the server with the service-role key; permission checks (owner /
-- collaborator / shared) are enforced in server/src/routes/trips.ts.

create table if not exists public.trips (
  id          text primary key,
  owner_id    text not null,
  doc         jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists trips_owner_idx on public.trips (owner_id);

alter table public.trips enable row level security;
-- No anon/authenticated policies: service-role only.

create table if not exists public.trip_enhancement_runs (
  id          text primary key,
  trip_id     text not null references public.trips(id) on delete cascade,
  doc         jsonb not null,
  created_at  timestamptz not null default now()
);

create index if not exists trip_enhancement_runs_trip_idx
  on public.trip_enhancement_runs (trip_id, created_at desc);

alter table public.trip_enhancement_runs enable row level security;

-- ── Durable AI review queue ─────────────────────────────────────────────
--
-- A review is a row here that a worker claims with a lease; the why is in
-- supabase/migrations/20261121_trip_review_queue.sql. Rows with queue_state
-- null are runs from before the queue, which it leaves alone. Every function
-- keeps doc->'queue' (RunQueueInfo in server/src/trips/types.ts) in step
-- with the columns; MemoryTripStore in server/src/trips/store.ts holds the
-- reference semantics.

alter table public.trip_enhancement_runs
  add column if not exists queue_state  text check (queue_state in ('queued', 'working', 'done')),
  add column if not exists attempts     int not null default 0,
  add column if not exists max_attempts int not null default 3,
  add column if not exists run_after    timestamptz not null default now(),
  add column if not exists locked_by    text,
  add column if not exists locked_until timestamptz,
  add column if not exists last_error   text,
  add column if not exists request      jsonb,
  add column if not exists updated_at   timestamptz not null default now();

-- At most one live review per trip. trip_review_enqueue relies on it.
create unique index if not exists trip_enhancement_runs_live_trip_uq
  on public.trip_enhancement_runs (trip_id) where queue_state in ('queued', 'working');
-- What a claim scans: queued runs coming due, and leases that lapsed.
create index if not exists trip_enhancement_runs_queued_idx
  on public.trip_enhancement_runs (run_after) where queue_state = 'queued';
create index if not exists trip_enhancement_runs_working_idx
  on public.trip_enhancement_runs (locked_until) where queue_state = 'working';

-- doc->'queue' for a row: RunQueueInfo, camelCase. nextAttemptAt only while
-- queued, lastError only once an attempt failed. Timestamps in the same
-- ISO form as JavaScript's toISOString().
create or replace function public.trip_review_queue_info(r public.trip_enhancement_runs)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  return jsonb_build_object('state', r.queue_state, 'attempt', r.attempts, 'maxAttempts', r.max_attempts)
    || case when r.queue_state = 'queued'
            then jsonb_build_object('nextAttemptAt',
                   to_char(r.run_after at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
            else '{}'::jsonb end
    || case when r.last_error is not null
            then jsonb_build_object('lastError', r.last_error)
            else '{}'::jsonb end;
end $$;

-- The one write path for a queued run: the caller changes the row it read,
-- and this stores the queue columns and r.doc with doc->'queue' rebuilt from
-- the new values (an inline SET doc = ... would see the old columns).
create or replace function public.trip_review_save(r public.trip_enhancement_runs)
returns public.trip_enhancement_runs
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  saved public.trip_enhancement_runs;
begin
  update public.trip_enhancement_runs t
     set queue_state  = r.queue_state,
         attempts     = r.attempts,
         max_attempts = r.max_attempts,
         run_after    = r.run_after,
         locked_by    = r.locked_by,
         locked_until = r.locked_until,
         last_error   = r.last_error,
         doc          = r.doc || jsonb_build_object('queue', public.trip_review_queue_info(r)),
         updated_at   = now()
   where t.id = r.id
  returning t.* into saved;
  return saved;
end $$;

-- The run, locked, if this claim still holds it; null otherwise. Every
-- lease check goes through here, so a worker whose lease lapsed and was
-- claimed again (attempts moved on) can no longer write the run.
create or replace function public.trip_review_held(p_id text, p_worker text, p_attempt int)
returns public.trip_enhancement_runs
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  select t.* into r
    from public.trip_enhancement_runs t
   where t.id = p_id
     and t.queue_state = 'working'
     and t.locked_by = p_worker
     and t.attempts = p_attempt
     for update;
  if not found then return null; end if;
  return r;
end $$;

-- Queue a review. When the trip already has a live (queued or working)
-- review, nothing is inserted and that run comes back instead.
-- Returns {"inserted": bool, "doc": run}.
create or replace function public.trip_review_enqueue(
  p_id text, p_trip_id text, p_doc jsonb, p_request jsonb, p_max_attempts int
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  -- A live review older than QUEUED_RUN_MAX_MS (types.ts) already reads as
  -- failed to every reader; it must not keep blocking new ones (no worker
  -- ever took it). Fail it for good, as settleStaleRun shows it.
  for r in
    select t.* from public.trip_enhancement_runs t
     where t.trip_id = p_trip_id
       and t.queue_state in ('queued', 'working')
       and t.created_at < now() - interval '30 minutes'
     for update
  loop
    r.queue_state := 'done';
    r.locked_by := null;
    r.locked_until := null;
    r.doc := r.doc || jsonb_build_object(
      'status', 'error',
      'error', coalesce(r.last_error, 'The AI review was interrupted. Nothing in your itinerary changed, so you can run it again.'),
      'outcome', 'no_adds_possible',
      'outcomeReason', 'The AI review failed before it could add places.');
    perform public.trip_review_save(r);
  end loop;

  -- The live run that blocked the insert can finish before the select below
  -- reads it; then the next insert goes through. Bounded so it cannot spin.
  for i in 1..3 loop
    insert into public.trip_enhancement_runs as t
      (id, trip_id, created_at, doc, queue_state, attempts, max_attempts, run_after, request)
    values
      (p_id, p_trip_id, coalesce((p_doc->>'createdAt')::timestamptz, now()), p_doc,
       'queued', 0, p_max_attempts, now(), p_request)
    on conflict (trip_id) where queue_state in ('queued', 'working') do nothing
    returning t.* into r;
    if found then
      r := public.trip_review_save(r);
      return jsonb_build_object('inserted', true, 'doc', r.doc);
    end if;

    select t.* into r
      from public.trip_enhancement_runs t
     where t.trip_id = p_trip_id and t.queue_state in ('queued', 'working');
    if found then
      return jsonb_build_object('inserted', false, 'doc', r.doc);
    end if;
  end loop;
  raise exception 'trip_review_enqueue: trip % kept changing; could not queue a review', p_trip_id;
end $$;

-- Claim one due review for p_worker, leased for p_lease_sec. Returns 0 or 1
-- row. A due review is queued with run_after passed, or working with a lapsed
-- lease (its worker died). A review out of attempts, or too old to finish
-- before readers call it failed (REVIEW_CLAIM_MAX_AGE_MS), is failed instead.
-- p_run_id claims only that run. Legacy rows (queue_state null) and runs
-- whose doc is no longer 'running' are left alone.
create or replace function public.trip_review_claim(p_worker text, p_lease_sec int, p_run_id text default null)
returns setof public.trip_enhancement_runs
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  -- Out of attempts: the last one died with its lease. Fail it for good.
  for r in
    select t.* from public.trip_enhancement_runs t
     where (p_run_id is null or t.id = p_run_id)
       and t.queue_state is not null
       and t.doc->>'status' = 'running'
       and (t.attempts >= t.max_attempts
            -- REVIEW_CLAIM_MAX_AGE_MS: too old to finish before readers call it failed.
            or t.created_at < now() - interval '25 minutes')
       and (t.queue_state = 'queued' or (t.queue_state = 'working' and t.locked_until < now()))
     for update skip locked
  loop
    r.queue_state := 'done';
    r.locked_by := null;
    r.locked_until := null;
    r.doc := r.doc || jsonb_build_object(
      'status', 'error',
      'error', coalesce(r.last_error,
                        case when r.attempts >= r.max_attempts
                             then 'The AI review stopped before it finished.'
                             else 'The AI review was interrupted. Nothing in your itinerary changed, so you can run it again.' end),
      'outcome', 'no_adds_possible',
      'outcomeReason', 'The AI review failed before it could add places.');
    perform public.trip_review_save(r);
  end loop;

  select t.* into r
    from public.trip_enhancement_runs t
   where (p_run_id is null or t.id = p_run_id)
     and t.queue_state is not null
     and t.doc->>'status' = 'running'
     and t.attempts < t.max_attempts
     and t.created_at >= now() - interval '25 minutes'
     and ((t.queue_state = 'queued' and t.run_after <= now())
          or (t.queue_state = 'working' and t.locked_until < now()))
   order by t.run_after
   limit 1
   for update skip locked;
  if not found then return; end if;

  r.queue_state := 'working';
  r.attempts := r.attempts + 1;
  r.locked_by := p_worker;
  r.locked_until := now() + p_lease_sec * interval '1 second';
  r := public.trip_review_save(r);
  return next r;
end $$;

-- Renew the lease. False when the claim no longer holds the run.
create or replace function public.trip_review_heartbeat(p_id text, p_worker text, p_attempt int, p_lease_sec int)
returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  r := public.trip_review_held(p_id, p_worker, p_attempt);
  if r.id is null then return false; end if;
  r.locked_until := now() + p_lease_sec * interval '1 second';
  perform public.trip_review_save(r);
  return true;
end $$;

-- Hand a claimed run back without spending its attempt (shutdown).
create or replace function public.trip_review_release(p_id text, p_worker text, p_attempt int)
returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  r := public.trip_review_held(p_id, p_worker, p_attempt);
  if r.id is null then return; end if;
  r.queue_state := 'queued';
  r.attempts := r.attempts - 1;
  r.run_after := now();
  r.locked_by := null;
  r.locked_until := null;
  perform public.trip_review_save(r);
end $$;

-- End an attempt that failed. With p_retry_in_ms and attempts left the run
-- is queued again after that delay; otherwise it is saved as p_failed_doc.
-- Returns 'requeued', 'failed', or 'lost' (claim no longer held, nothing
-- written).
create or replace function public.trip_review_fail(
  p_id text, p_worker text, p_attempt int, p_error text, p_retry_in_ms int, p_failed_doc jsonb
) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  r := public.trip_review_held(p_id, p_worker, p_attempt);
  if r.id is null then return 'lost'; end if;
  r.locked_by := null;
  r.locked_until := null;
  r.last_error := p_error;
  if p_retry_in_ms is not null and r.attempts < r.max_attempts then
    r.queue_state := 'queued';
    r.run_after := now() + p_retry_in_ms * interval '1 millisecond';
    perform public.trip_review_save(r);
    return 'requeued';
  end if;
  r.queue_state := 'done';
  r.doc := p_failed_doc;
  perform public.trip_review_save(r);
  return 'failed';
end $$;

-- Finish a claimed run, in one transaction. With p_trip_doc, the trip is
-- written only if its updated_at is still p_expected_updated_at, and the run
-- and trip are saved together or not at all. Returns 'ok', 'trip_changed'
-- (the trip moved on; nothing written, the claim still holds) or 'lost'.
create or replace function public.trip_review_complete(
  p_id text, p_worker text, p_attempt int, p_run_doc jsonb,
  p_trip_id text, p_trip_doc jsonb, p_expected_updated_at timestamptz, p_trip_updated_at timestamptz
) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.trip_enhancement_runs;
begin
  r := public.trip_review_held(p_id, p_worker, p_attempt);
  if r.id is null then return 'lost'; end if;
  if p_trip_doc is not null then
    update public.trips
       set doc = p_trip_doc, updated_at = p_trip_updated_at
     where id = p_trip_id and updated_at = p_expected_updated_at;
    if not found then return 'trip_changed'; end if;
  end if;
  r.queue_state := 'done';
  r.locked_by := null;
  r.locked_until := null;
  r.doc := p_run_doc;
  perform public.trip_review_save(r);
  return 'ok';
end $$;

-- Only the server calls these, with the service-role key (see
-- 20261114_lock_down_security_definer_functions.sql). The three helpers are
-- only called from inside the functions above, which run as their owner, so
-- no API role keeps them (Supabase's default privileges would hand them to
-- service_role too).
revoke execute on function public.trip_review_queue_info(public.trip_enhancement_runs) from public, anon, authenticated, service_role;
revoke execute on function public.trip_review_save(public.trip_enhancement_runs) from public, anon, authenticated, service_role;
revoke execute on function public.trip_review_held(text, text, int) from public, anon, authenticated, service_role;
revoke execute on function public.trip_review_enqueue(text, text, jsonb, jsonb, int) from public, anon, authenticated;
revoke execute on function public.trip_review_claim(text, int, text) from public, anon, authenticated;
revoke execute on function public.trip_review_heartbeat(text, text, int, int) from public, anon, authenticated;
revoke execute on function public.trip_review_release(text, text, int) from public, anon, authenticated;
revoke execute on function public.trip_review_fail(text, text, int, text, int, jsonb) from public, anon, authenticated;
revoke execute on function public.trip_review_complete(text, text, int, jsonb, text, jsonb, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.trip_review_enqueue(text, text, jsonb, jsonb, int) to service_role;
grant execute on function public.trip_review_claim(text, int, text) to service_role;
grant execute on function public.trip_review_heartbeat(text, text, int, int) to service_role;
grant execute on function public.trip_review_release(text, text, int) to service_role;
grant execute on function public.trip_review_fail(text, text, int, text, int, jsonb) to service_role;
grant execute on function public.trip_review_complete(text, text, int, jsonb, text, jsonb, timestamptz, timestamptz) to service_role;


-- ============================================================
-- Instagram import: kept media and deleting an import
-- (supabase/migrations/20261208_ig_media_and_delete.sql)
-- instagram_posts.media lists the pictures copied into the private
-- `ig-media` bucket, each { n, type } at `<shortcode>/<n>.jpg`.
-- ig_delete_job removes one import and the places it gave its user;
-- a running job is refused.
-- ============================================================

alter table public.instagram_posts
  add column if not exists media jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public)
values ('ig-media', 'ig-media', false)
on conflict (id) do nothing;

create or replace function public.ig_delete_job(p_id bigint, p_user_id text)
returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  job public.instagram_jobs;
begin
  select * into job
    from public.instagram_jobs
   where id = p_id and user_id = p_user_id
   for update;
  if not found then return 'missing'; end if;
  if job.status = 'running'::ig_job_status then return 'busy'; end if;

  if job.post_id is not null then
    delete from public.instagram_places
     where user_id = p_user_id and post_id = job.post_id;
  end if;
  -- The job's log lines go with it (on delete cascade).
  delete from public.instagram_jobs where id = p_id;
  return 'deleted';
end $$;

revoke execute on function public.ig_delete_job(bigint, text) from public, anon, authenticated;
grant execute on function public.ig_delete_job(bigint, text) to service_role;

-- ============================================================
-- Lock down the Instagram queue functions
-- (supabase/migrations/20261114_lock_down_security_definer_functions.sql)
-- They run as their owner (SECURITY DEFINER) and trust their p_user_id
-- argument, so only the server may call them, with the service-role key.
-- PostgreSQL grants EXECUTE to public by default and PostgREST serves
-- public functions at /rest/v1/rpc: revoke it from every API role but
-- service_role, and pin search_path. server/src/supabaseSchema.test.ts
-- fails when a SECURITY DEFINER function here misses this.
-- ============================================================

revoke execute on function public.ig_enqueue_job(text, text, text) from public, anon, authenticated;
revoke execute on function public.ig_enqueue_job(text, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.ig_claim_job(text) from public, anon, authenticated;
revoke execute on function public.ig_fail_job(bigint, text, boolean) from public, anon, authenticated;
revoke execute on function public.ig_reap_stale(int) from public, anon, authenticated;
revoke execute on function public.ig_retry_job(bigint, text) from public, anon, authenticated;
revoke execute on function public.ig_log_job(bigint, ig_job_step, ig_log_level, text) from public, anon, authenticated;
revoke execute on function public.ig_set_job_step(bigint, ig_job_step) from public, anon, authenticated;
revoke execute on function public.ig_reextract_job(bigint, text) from public, anon, authenticated;
revoke execute on function public.ig_share_places_from_other_user(text, text) from public, anon, authenticated;
revoke execute on function public.ig_set_place_days(text, bigint, smallint[]) from public, anon, authenticated;
grant execute on function public.ig_enqueue_job(text, text, text) to service_role;
grant execute on function public.ig_enqueue_job(text, text, text, boolean) to service_role;
grant execute on function public.ig_claim_job(text) to service_role;
grant execute on function public.ig_fail_job(bigint, text, boolean) to service_role;
grant execute on function public.ig_reap_stale(int) to service_role;
grant execute on function public.ig_retry_job(bigint, text) to service_role;
grant execute on function public.ig_log_job(bigint, ig_job_step, ig_log_level, text) to service_role;
grant execute on function public.ig_set_job_step(bigint, ig_job_step) to service_role;
grant execute on function public.ig_reextract_job(bigint, text) to service_role;
grant execute on function public.ig_share_places_from_other_user(text, text) to service_role;
grant execute on function public.ig_set_place_days(text, bigint, smallint[]) to service_role;
alter function public.ig_enqueue_job(text, text, text) set search_path = public, extensions, pg_temp;
alter function public.ig_enqueue_job(text, text, text, boolean) set search_path = public, extensions, pg_temp;
alter function public.ig_retry_job(bigint, text) set search_path = public, extensions, pg_temp;
alter function public.ig_log_job(bigint, ig_job_step, ig_log_level, text) set search_path = public, extensions, pg_temp;
alter function public.ig_set_place_days(text, bigint, smallint[]) set search_path = public, extensions, pg_temp;

-- Public API privileges (supabase/migrations/20261211_least_privilege_grants.sql).
begin;

set local lock_timeout = '5s';

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select, insert, update on table public.profiles, public.user_state to authenticated;
grant select, insert, update, delete on table public.sessions to authenticated;

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from public, anon, authenticated;
-- PostgreSQL's built-in PUBLIC execute grant cannot be revoked per schema.
alter default privileges for role postgres revoke execute on functions from public;

create index if not exists sessions_user_date_id_idx on public.sessions (user_id, date desc, id);
drop index if exists public.instagram_posts_owner_idx;

comment on table public.trips is 'Service-role only; RLS denies client access by design.';
comment on table public.trip_enhancement_runs is 'Service-role only; RLS denies client access by design.';

commit;

-- Canonical Instagram addresses (supabase/migrations/20261211_ig_canonical_post_urls.sql).
begin;

set local lock_timeout = '5s';

create function pg_temp.ig_canonical_url(dedupe_key text, url text) returns text
language sql immutable as $$
  select coalesce(
    case when 'https://www.instagram.com/' || share_of_url = post_of_key
      then 'https://www.instagram.com/share/' || share_of_url end,
    share_of_key, post_of_key, dedupe_key)
  from (select
    substring(url from '(?i)^https://(?:www\.|m\.)?instagram\.com/share/((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as share_of_url,
    'https://www.instagram.com/' || substring(dedupe_key from '^https://www\.instagram\.com/(share/(?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as share_of_key,
    'https://www.instagram.com/' || substring(dedupe_key from '^https://www\.instagram\.com/(?:[A-Za-z0-9._]+/)?((?:p|reel|reels|tv)/[A-Za-z0-9_-]+)') as post_of_key
  ) parts
$$;

update public.instagram_posts set url = pg_temp.ig_canonical_url(dedupe_key, url)
where url is distinct from pg_temp.ig_canonical_url(dedupe_key, url);

update public.instagram_jobs set url = pg_temp.ig_canonical_url(dedupe_key, url)
where url is distinct from pg_temp.ig_canonical_url(dedupe_key, url);

drop function pg_temp.ig_canonical_url(text, text);

comment on column public.instagram_posts.url is 'Canonical post or share-link address (https://www.instagram.com/[share/]{kind}/{code}), never the link as pasted.';
comment on column public.instagram_jobs.url is 'Canonical post or share-link address (https://www.instagram.com/[share/]{kind}/{code}), never the link as pasted.';

commit;

-- Upserting an imported post (supabase/migrations/20261211_ig_upsert_post.sql).
begin;

set local lock_timeout = '5s';

create or replace function public.ig_upsert_post(
  p_dedupe_key text, p_url text, p_shortcode text, p_owner_username text,
  p_caption text, p_transcript text, p_ocr_text text, p_media_urls jsonb,
  p_location_tag jsonb, p_raw jsonb, p_source text, p_media jsonb
) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.instagram_posts as p (
    dedupe_key, url, shortcode, owner_username, caption, transcript, ocr_text,
    media_urls, location_tag, raw, source, fetched_at, media
  ) values (
    p_dedupe_key, p_url, p_shortcode, p_owner_username, p_caption, p_transcript, p_ocr_text,
    coalesce(p_media_urls, '[]'::jsonb), p_location_tag, p_raw, p_source, now(),
    coalesce(p_media, '[]'::jsonb)
  )
  on conflict (dedupe_key) do update set
    url = excluded.url,
    shortcode = excluded.shortcode,
    caption = excluded.caption,
    media_urls = excluded.media_urls,
    raw = excluded.raw,
    source = excluded.source,
    fetched_at = excluded.fetched_at,
    owner_username = case when p_owner_username is not null then p_owner_username
      when p.shortcode is not distinct from excluded.shortcode then p.owner_username end,
    transcript = case when p_transcript is not null then p_transcript
      when p.shortcode is not distinct from excluded.shortcode then p.transcript end,
    ocr_text = case when p_ocr_text is not null then p_ocr_text
      when p.shortcode is not distinct from excluded.shortcode then p.ocr_text end,
    location_tag = case when p_location_tag is not null then p_location_tag
      when p.shortcode is not distinct from excluded.shortcode then p.location_tag end,
    media = case when p_media is not null then p_media
      when p.shortcode is not distinct from excluded.shortcode then p.media
      else '[]'::jsonb end
  returning id
$$;

revoke execute on function public.ig_upsert_post(text, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.ig_upsert_post(text, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, jsonb) to service_role;

commit;

-- Together ballots are private to the server. They never enter a trip
-- document, its autosave revision, exports, analytics or AI context.
create table if not exists public.trip_ballots (
  trip_id text not null references public.trips(id) on delete cascade,
  voter text not null,
  picks text[] not null default '{}' check (cardinality(picks) <= 100),
  focus text,
  seen_at timestamptz not null default now(),
  primary key (trip_id, voter)
);
alter table public.trip_ballots enable row level security;
comment on table public.trip_ballots is 'Service-role only; RLS denies client access by design.';
revoke all on public.trip_ballots from public, anon, authenticated;
grant select, insert, update, delete on public.trip_ballots to service_role;

-- Serialize writes per voter. A presence poll never replaces a ballot.
-- A single-place vote is idempotent and keeps changes made on other devices.
create or replace function public.trip_room(
  p_trip text, p_user text, p_focus text, p_picks text[], p_place text, p_heart boolean
) returns table (voter text, picks text[], focus text, active boolean)
language plpgsql security invoker set search_path = '' as $$
declare
  members text[];
  trip_doc jsonb;
  choices text[];
  valid_places text[];
begin
  select t.doc, array[t.owner_id] || array(
    select m->>'userId' from jsonb_array_elements(t.doc->'collaborators') m
  ) into trip_doc, members from public.trips t where t.id = p_trip for share;
  if not found or not (p_user = any(members)) then return; end if;

  delete from public.trip_ballots b where b.trip_id = p_trip and not (b.voter = any(members));
  insert into public.trip_ballots (trip_id, voter, focus) values (p_trip, p_user, p_focus)
    on conflict on constraint trip_ballots_pkey do update set seen_at = now(), focus = excluded.focus
    returning trip_ballots.picks into choices;

  if p_place is not null or p_picks is not null then
    select array(
      select a.item->>'id' from (
        select idea as item from jsonb_array_elements(trip_doc->'ideas') idea
        union all
        select stop from jsonb_array_elements(trip_doc->'days') d, jsonb_array_elements(d->'items') stop
      ) a where a.item->>'kind' = 'place'
    ) into valid_places;

    choices := array(select id from unnest(coalesce(p_picks,choices)) id where id = any(valid_places));
    if p_place is not null then
      if p_heart and p_place = any(valid_places) and not (p_place = any(choices)) and cardinality(choices) < 100 then
        choices := array_append(choices,p_place);
      elsif not p_heart then
        choices := array_remove(choices,p_place);
      end if;
    end if;
    update public.trip_ballots b set picks = choices where b.trip_id = p_trip and b.voter = p_user;
  end if;

  return query select b.voter, b.picks, b.focus, b.seen_at > now() - interval '25 seconds'
    from public.trip_ballots b where b.trip_id = p_trip;
end;
$$;

revoke execute on function public.trip_room(text,text,text,text[],text,boolean) from public, anon, authenticated;
grant execute on function public.trip_room(text,text,text,text[],text,boolean) to service_role;

-- Private journal copies never enter trips.doc, the trip list, exports or model prompts.
create table if not exists public.trip_journal_photos (
  trip_id text not null references public.trips(id) on delete cascade,
  user_id text not null,
  day_id text not null,
  revision uuid not null default gen_random_uuid(),
  jpeg text not null check (length(jpeg) between 1 and 819200),
  primary key (trip_id, user_id, day_id)
);
alter table public.trip_journal_photos enable row level security;
revoke all on public.trip_journal_photos from public, anon, authenticated;
grant select, insert, update, delete on public.trip_journal_photos to service_role;

-- Serialize with membership and itinerary changes. A stale client can neither
-- overwrite nor delete a revision it never saw.
create or replace function public.save_journal_photo(
  p_trip text, p_user text, p_day text, p_expected uuid, p_jpeg text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_revision uuid;
begin
  perform 1 from public.trips t where t.id = p_trip
    and (t.owner_id = p_user or t.doc->'collaborators' @> jsonb_build_array(jsonb_build_object('userId', p_user)))
    and t.doc->'days' @> jsonb_build_array(jsonb_build_object('id', p_day))
    for update;
  if not found then return 'missing'; end if;
  select revision into v_revision from public.trip_journal_photos
    where trip_id = p_trip and user_id = p_user and day_id = p_day;
  if v_revision is distinct from p_expected then return 'conflict'; end if;
  if p_jpeg is null then
    delete from public.trip_journal_photos where trip_id = p_trip and user_id = p_user and day_id = p_day;
    return 'deleted';
  end if;
  insert into public.trip_journal_photos(trip_id, user_id, day_id, jpeg)
    values (p_trip, p_user, p_day, p_jpeg)
    on conflict (trip_id, user_id, day_id) do update
      set jpeg = excluded.jpeg, revision = excluded.revision
    returning revision into v_revision;
  return v_revision::text;
end;
$$;
revoke execute on function public.save_journal_photo(text,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.save_journal_photo(text,text,text,uuid,text) to service_role;

create or replace function public.prune_journal_photos() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.trip_journal_photos p
    where p.trip_id = new.id and (
      (p.user_id <> new.owner_id and not coalesce(new.doc->'collaborators' @> jsonb_build_array(jsonb_build_object('userId', p.user_id)), false))
      or not coalesce(new.doc->'days' @> jsonb_build_array(jsonb_build_object('id', p.day_id)), false)
    );
  return new;
end;
$$;
revoke execute on function public.prune_journal_photos() from public, anon, authenticated;
grant execute on function public.prune_journal_photos() to service_role;
create or replace trigger prune_journal_photos after update of doc, owner_id on public.trips
  for each row execute function public.prune_journal_photos();

-- Orbit preferences belong to one Clerk account, never to a shared trip.
create table if not exists public.orbit_preferences (
  user_id text primary key,
  choices jsonb not null check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) <= 12 and octet_length(choices::text) < 512)
);
alter table public.orbit_preferences enable row level security;
revoke all on public.orbit_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.orbit_preferences to service_role;
