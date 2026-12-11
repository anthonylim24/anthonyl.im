-- Sharing an Instagram import copies the post's whole extraction, not what
-- the source user kept. A place a user removes is marked 'rejected' on their
-- own row; until now ig_share_places_from_other_user copied only the source
-- user's non-rejected places (and only chose a source that kept one), so the
-- first importer of a post decided which places every later importer got,
-- and the later importer learned which ones they had kept.
--
-- Now the copy is every distinct place (by Google place, else by name) that
-- any other user's finished import of the post saved, whatever its status,
-- taking the newest saved details for each. No one user's import is the whole
-- extraction: a share skips places the receiver already has from another
-- post (one row per Google place per user), and a "Watch the video" re-read
-- replaces the caption read's places for that user only. Status is the only
-- column a user can change on a place, so the copy no longer depends on any
-- user's edits; a user can only withdraw their own import. The source rows are
-- untouched. Same signature and return value; no server change depends on it,
-- so it can be applied before or after deploy, and is safe to rerun.
-- Mirrored in supabase/schema.sql.
begin;

set local lock_timeout = '5s';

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
     geocode_disagree, busyness, busyness_source, busyness_confidence, status, extracted_at, legacy_rank_at)
  select source_post_id, p_user_id, name, name_romanized, city, category, address,
         lat, lng, google_place_id, phone, rating, business_types,
         is_subject, confidence, confidence_band, supporting_quote,
         signal_source, vote_count, geocode_source, geocode_kakao_id,
         geocode_disagree, busyness, busyness_source, busyness_confidence, 'extracted',
         ip.extracted_at,
         case when ip.extracted_at is null then coalesce(ip.legacy_rank_at, ip.created_at) end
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

-- create or replace keeps existing grants; restate them so this file is
-- correct on its own.
revoke execute on function public.ig_share_places_from_other_user(text, text) from public, anon, authenticated;
grant execute on function public.ig_share_places_from_other_user(text, text) to service_role;

commit;
