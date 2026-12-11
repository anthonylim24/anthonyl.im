-- Sharing an Instagram import copies the post's whole extraction, not what
-- the source user kept. A place a user removes is marked 'rejected' on their
-- own row; until now ig_share_places_from_other_user copied only the source
-- user's non-rejected places (and only chose a source that kept one), so the
-- first importer of a post decided which places every later importer got,
-- and the later importer learned which ones they had kept.
--
-- Now the source is the other user's finished job for the post with the most
-- places, whatever their status (newest first on a tie), and every one of
-- them is copied as 'extracted'. A share skips places the receiver already
-- has from another post (one row per Google place per user), so a shared
-- copy can be partial; ranking by size keeps a complete extraction ahead of
-- it. Status is the only column a user can change on a place, so the
-- copy no longer depends on any user's edits; the source user's own rows are
-- untouched. Same signature and return value; no server change depends on it,
-- so it can be applied before or after deploy, and is safe to rerun.
-- Mirrored in supabase/schema.sql.
begin;

set local lock_timeout = '5s';

create or replace function public.ig_share_places_from_other_user(
  p_user_id text, p_dedupe_key text
) returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  this_job_id bigint;
  source_user_id text;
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

  -- One source: the most recent other user who finished this post with at
  -- least one place. What they removed since does not count.
  select j.user_id, j.post_id into source_user_id, source_post_id
    from public.instagram_jobs j
   where j.dedupe_key = p_dedupe_key
     and j.user_id <> p_user_id
     and j.status = 'done'::ig_job_status
     and j.post_id is not null
     and exists (
       select 1 from public.instagram_places ip
        where ip.post_id = j.post_id and ip.user_id = j.user_id
     )
   order by (select count(*) from public.instagram_places ip
              where ip.post_id = j.post_id and ip.user_id = j.user_id) desc,
            j.updated_at desc
   limit 1;
  if not found then return 0; end if;

  -- Every place the extraction produced, whatever the source user did to it.
  insert into public.instagram_places
    (post_id, user_id, name, name_romanized, city, category, address,
     lat, lng, google_place_id, phone, rating, business_types,
     is_subject, confidence, confidence_band, supporting_quote,
     signal_source, vote_count, geocode_source, geocode_kakao_id,
     geocode_disagree, busyness, busyness_source, busyness_confidence, status)
  select source_post_id, p_user_id, name, name_romanized, city, category, address,
         lat, lng, google_place_id, phone, rating, business_types,
         is_subject, confidence, confidence_band, supporting_quote,
         signal_source, vote_count, geocode_source, geocode_kakao_id,
         geocode_disagree, busyness, busyness_source, busyness_confidence, 'extracted'
    from public.instagram_places
   where post_id = source_post_id
     and user_id = source_user_id
  on conflict do nothing;

  update public.instagram_jobs
     set status='done'::ig_job_status,
         step='done'::ig_job_step,
         post_id=source_post_id,
         locked_at=null, locked_by=null, last_error=null,
         updated_at=now()
   where id = this_job_id and status = 'pending'::ig_job_status;

  -- What the user now has from this post (copied now or already theirs).
  select count(*) into shared
    from public.instagram_places
   where post_id = source_post_id and user_id = p_user_id and status <> 'rejected';
  return shared;
end $$;

-- create or replace keeps existing grants; restate them so this file is
-- correct on its own.
revoke execute on function public.ig_share_places_from_other_user(text, text) from public, anon, authenticated;
grant execute on function public.ig_share_places_from_other_user(text, text) to service_role;

commit;
