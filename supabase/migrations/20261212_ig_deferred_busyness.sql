-- Persist deferred busyness on new place rows. Existing rows are not queued.
-- Apply before deploying the importer; old workers can still save as before.
-- Mirrored in supabase/schema.sql.
begin;

set local lock_timeout = '5s';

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

-- A share of a pending place must also be enriched, even if the importer
-- later removes their own copy. Resolved copies retain the source's result.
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

revoke execute on function public.ig_share_places_from_other_user(text, text) from public, anon, authenticated;
grant execute on function public.ig_share_places_from_other_user(text, text) to service_role;

commit;
