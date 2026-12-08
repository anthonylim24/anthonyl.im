-- Instagram import: kept media and deleting an import.
--
-- Additive: the server before this change works against the database after
-- it. Mirrored in supabase/schema.sql.
--
-- 1. instagram_posts.media lists the post's pictures the server copied into
--    the private `ig-media` storage bucket (Instagram's own addresses stop
--    working within hours). One entry per kept picture: { n, type }, where
--    the object is `<shortcode>/<n>.jpg` and `type` is what the post held
--    there ('image', or 'video' for a video's cover frame).
-- 2. ig_delete_job removes one of a user's imports with the places it gave
--    them. A running job is refused, so a worker never saves places for a
--    job that is gone. The post itself is a shared scrape and stays.

begin;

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

commit;
