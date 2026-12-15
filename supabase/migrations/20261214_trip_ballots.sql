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
