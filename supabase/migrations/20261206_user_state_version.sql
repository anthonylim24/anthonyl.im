-- BreathFlow: a version on the progress row, so a device writes it only over
-- the copy it last merged (compare-and-set from the client) and merges again
-- when another device wrote first. Builds from before it upsert without the
-- column and leave it as it was.
alter table public.user_state
  add column if not exists version integer not null default 0;
