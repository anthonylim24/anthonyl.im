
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
