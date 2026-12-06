import type { SupabaseClient } from '@supabase/supabase-js'
import { isRecord, type CompletedSession } from '@/stores/sessionRecord'
import { MAX_CONFLICT_RETRIES } from './machine'
import { emptySnapshot, type Snapshot } from './snapshot'
import { parseCloudSnapshot, parseStateVersion, rowLacksXp, sessionToRow, snapshotToStateRow } from './rows'

/**
 * The Supabase calls, and nothing else. Promise-based on purpose: BreathFlow's
 * cloud sync stays on Supabase's own client, not Effect (AGENTS.md).
 */

/** Long enough for a slow phone network, short enough that a hang becomes a retry. */
const REQUEST_TIMEOUT_MS = 15_000

/** Sessions sent with every push even when the cloud already has them, so a rating changed after the fact follows. */
export const RECENT_SESSIONS_RESENT = 50

export class CloudSyncError extends Error {
  readonly cause: unknown

  constructor(step: string, cause: unknown) {
    super(`Cloud sync failed to ${step}`)
    this.name = 'CloudSyncError'
    this.cause = cause
  }
}

type Result<T> = { data?: T | null; error: unknown }

async function run<T>(step: string, request: PromiseLike<Result<T>>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), REQUEST_TIMEOUT_MS)
  })
  try {
    const { data, error } = await Promise.race([request, deadline])
    if (error) throw error
    return data ?? null
  } catch (cause) {
    throw new CloudSyncError(step, cause)
  } finally {
    clearTimeout(timer)
  }
}

/** The session rows the cloud holds, by id, and those of them that carry XP. Updated as pushes land. */
export interface CloudRows {
  ids: Set<string>
  idsWithXp: Set<string>
}

export interface CloudCopy {
  snapshot: Snapshot
  rows: CloudRows
  /** The progress row's version (`parseStateVersion`). */
  version: number | null
}

/**
 * Rows asked for per request. Supabase answers at most its API's max rows (1000
 * unless the project raises it) and says nothing about the rest, so a shorter
 * page is the only sign the read is complete.
 */
const SESSIONS_PAGE = 1000

async function readSessions(supabase: SupabaseClient, userId: string): Promise<unknown[]> {
  const rows: unknown[] = []
  for (let from = 0; ; from += SESSIONS_PAGE) {
    const page = await run<unknown[]>('read your sessions', supabase.from('sessions').select('*').eq('user_id', userId)
      .order('date', { ascending: false })
      .order('id')
      .range(from, from + SESSIONS_PAGE - 1))
    rows.push(...(page ?? []))
    if ((page?.length ?? 0) < SESSIONS_PAGE) return rows
  }
}

export async function pullCloud(supabase: SupabaseClient, userId: string): Promise<CloudCopy> {
  const [stateRow, sessionRows] = await Promise.all([
    run('read your progress', supabase.from('user_state').select('*').eq('user_id', userId).maybeSingle()),
    readSessions(supabase, userId),
  ])
  const { snapshot, idsWithXp } = parseCloudSnapshot(stateRow, sessionRows)
  return {
    snapshot,
    rows: { ids: new Set(snapshot.history.sessions.map((session) => session.id)), idsWithXp },
    version: parseStateVersion(stateRow),
  }
}

/** Postgres's unique_violation: the row a first write meant to create is already there. */
const DUPLICATE_KEY = '23505'

type StateRow = ReturnType<typeof snapshotToStateRow>

/**
 * Writes the progress row only if it is still at `version` (null: there is no
 * row yet), as the next version. 'conflict' when another write got there
 * first, in which case nothing was written.
 */
async function writeState(supabase: SupabaseClient, userId: string, row: StateRow, version: number | null): Promise<number | 'conflict'> {
  if (version === null) {
    try {
      await run('save your progress', supabase.from('user_state').insert({ ...row, version: 1 }))
      return 1
    } catch (error) {
      if (error instanceof CloudSyncError && isRecord(error.cause) && error.cause.code === DUPLICATE_KEY) return 'conflict'
      throw error
    }
  }
  const written = await run<unknown[]>('save your progress', supabase.from('user_state')
    .update({ ...row, version: version + 1 })
    .eq('user_id', userId)
    .eq('version', version)
    .select('version'))
  return written && written.length > 0 ? version + 1 : 'conflict'
}

async function readStateVersion(supabase: SupabaseClient, userId: string): Promise<number | null> {
  return parseStateVersion(await run('read your progress', supabase.from('user_state').select('version').eq('user_id', userId).maybeSingle()))
}

/** The sessions a push sends: any the cloud does not have yet or holds without their XP, plus the most recent few. */
export function sessionsToPush(snapshot: Snapshot, rows: CloudRows): CompletedSession[] {
  const { sessionXp } = snapshot.gamification
  return snapshot.history.sessions.filter((session, index) =>
    index < RECENT_SESSIONS_RESENT || !rows.ids.has(session.id) || rowLacksXp(session, sessionXp, rows.idsWithXp))
}

/** Records the sessions a push landed. */
export function markPushed(rows: CloudRows, sessions: readonly CompletedSession[], sessionXp: Readonly<Record<string, number>>): void {
  for (const session of sessions) {
    if (rowLacksXp(session, sessionXp, rows.idsWithXp)) rows.idsWithXp.add(session.id)
    rows.ids.add(session.id)
  }
}

export interface PushRequest {
  snapshot: Snapshot
  sessions: readonly CompletedSession[]
  /** History was erased here at this instant and the cloud has not yet dropped its older rows. */
  eraseSessionsUpTo: string | null
  /** The cloud legacy XP this device last agreed with (`SyncMeta.xpBase`), or null when it has none. Legacy XP equal to it is not sent. */
  legacyXpBase: number | null
  /** The progress row's version the snapshot was merged with or last written as. */
  version: number | null
}

/**
 * The progress row goes first, and the session rows only once it has landed,
 * so a device that has not merged the latest copy writes nothing at all.
 * Returns the version written, or 'conflict'.
 */
export async function pushCloud(supabase: SupabaseClient, userId: string, request: PushRequest): Promise<number | 'conflict'> {
  const withLegacyXp = request.snapshot.gamification.legacyXp !== request.legacyXpBase
  const version = await writeState(supabase, userId, snapshotToStateRow(request.snapshot, userId, { withLegacyXp }), request.version)
  if (version === 'conflict') return version
  if (request.eraseSessionsUpTo !== null) {
    await deleteSessionsUpTo(supabase, userId, request.eraseSessionsUpTo)
  }
  // A batch's columns are the union of its rows' keys, and a row missing one sends null: rows without XP go on their own.
  const rows = request.sessions.map((session) => sessionToRow(session, userId, request.snapshot.gamification.sessionXp[session.id]))
  for (const batch of [rows.filter((row) => 'xp' in row), rows.filter((row) => !('xp' in row))]) {
    if (batch.length > 0) await run('save your sessions', supabase.from('sessions').upsert(batch, { onConflict: 'id' }))
  }
  return version
}

function deleteSessionsUpTo(supabase: SupabaseClient, userId: string, upTo: string) {
  return run('erase old sessions', supabase.from('sessions').delete().eq('user_id', userId).lte('date', upTo))
}

/**
 * Resets the progress row to a first run marked as erased at `resetAt`, then
 * deletes the session rows. The reset goes first because it is the commit
 * point: once the marker is written every device drops older sessions, so a
 * failed delete is reported (`sessionsErased: false`) for the next push to
 * retry rather than thrown. A failed reset throws and nothing has changed.
 *
 * The erase is the newest intent and keeps nothing of the row it replaces, so
 * when another device wrote since `version` it reads the new version and
 * writes again rather than merging. Devices that wrote before it then find a
 * newer `resetAt` at their next merge.
 */
export async function eraseCloud(
  supabase: SupabaseClient,
  userId: string,
  resetAt: string,
  version: number | null,
): Promise<{ sessionsErased: boolean; version: number }> {
  const row = snapshotToStateRow(emptySnapshot(resetAt), userId)
  let written = await writeState(supabase, userId, row, version)
  for (let retry = 0; written === 'conflict'; retry++) {
    if (retry === MAX_CONFLICT_RETRIES) throw new CloudSyncError('reset your progress', new Error('the progress row kept changing'))
    written = await writeState(supabase, userId, row, await readStateVersion(supabase, userId))
  }
  try {
    await deleteSessionsUpTo(supabase, userId, resetAt)
    return { sessionsErased: true, version: written }
  } catch (error) {
    console.error('[CloudSync] Session rows will be erased on the next sync:', error)
    return { sessionsErased: false, version: written }
  }
}

export interface Profile {
  id: string
  email: string | null
  name: string | null
  avatarUrl: string | null
}

export async function upsertProfile(supabase: SupabaseClient, profile: Profile): Promise<void> {
  await run('save your profile', supabase.from('profiles').upsert({
    user_id: profile.id,
    email: profile.email,
    name: profile.name,
    avatar_url: profile.avatarUrl,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' }))
}
