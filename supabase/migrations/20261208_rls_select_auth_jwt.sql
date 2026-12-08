-- Spell each policy's caller id as ((select auth.jwt()) ->> 'sub').
--
-- The policies already read the JWT once per statement: (select auth.jwt() ->> 'sub')
-- is an InitPlan, as EXPLAIN shows. But Supabase's advisor (auth_rls_initplan) only
-- recognises the call when `select` sits directly before `auth.jwt()`, so it warned
-- on all seven. This is the same check in the form the advisor reads; who can see
-- which row does not change.
--
-- trips and trip_enhancement_runs keep row level security on with no policy on
-- purpose: only the server's service role reads them.

begin;

alter policy "Users manage own profile" on public.profiles
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users manage own sessions" on public.sessions
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users manage own state" on public.user_state
  using (((select auth.jwt()) ->> 'sub') = user_id)
  with check (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users read own jobs" on public.instagram_jobs
  using (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users read own places" on public.instagram_places
  using (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users read own ig day assignments" on public.instagram_place_day_assignments
  using (((select auth.jwt()) ->> 'sub') = user_id);

alter policy "Users read logs of their jobs" on public.instagram_job_logs
  using (exists (
    select 1 from public.instagram_jobs j
     where j.id = job_id and j.user_id = ((select auth.jwt()) ->> 'sub')
  ));

commit;
