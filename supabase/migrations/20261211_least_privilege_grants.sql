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
