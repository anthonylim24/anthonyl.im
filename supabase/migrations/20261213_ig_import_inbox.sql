alter table public.instagram_jobs add column if not exists empty_outcome text
  check (empty_outcome in ('no_named_venue', 'evidence_unavailable'));

create or replace function public.ig_enqueue_job(
  p_user_id text, p_url text, p_dedupe_key text, p_skip_video boolean default false
) returns table (id bigint, status ig_job_status, inserted boolean)
language sql security definer set search_path = public, extensions, pg_temp as $$
  insert into public.instagram_jobs (user_id, url, dedupe_key, skip_video)
  values (p_user_id, p_url, p_dedupe_key, p_skip_video)
  on conflict (user_id, dedupe_key) do update set url = instagram_jobs.url
  returning instagram_jobs.id, instagram_jobs.status, (xmax = 0) as inserted;
$$;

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

revoke execute on function public.ig_enqueue_job(text, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.ig_reextract_job(bigint, text) from public, anon, authenticated;
grant execute on function public.ig_enqueue_job(text, text, text, boolean) to service_role;
grant execute on function public.ig_reextract_job(bigint, text) to service_role;
