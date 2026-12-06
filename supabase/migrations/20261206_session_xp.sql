-- BreathFlow: the XP each session earned, on that session's own row, so two
-- devices pushing at once can no longer overwrite each other's copy of the
-- per-session ledger in user_state.settings.sessionXp. Null for sessions from
-- before per-session XP (their XP is in user_state.xp) and for rows written by
-- clients that do not send the column, which leave it untouched.
alter table public.sessions
  add column if not exists xp integer check (xp >= 0);
