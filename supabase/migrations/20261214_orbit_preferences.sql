-- Orbit preferences belong to one Clerk account, never to a shared trip.
create table if not exists public.orbit_preferences (
  user_id text primary key,
  choices jsonb not null check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) <= 12 and octet_length(choices::text) < 512)
);
alter table public.orbit_preferences enable row level security;
revoke all on public.orbit_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.orbit_preferences to service_role;
