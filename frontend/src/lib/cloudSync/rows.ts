import { migratePersistedGamificationState } from '@/stores/gamificationStore'
import { migratePersistedHistoryState } from '@/stores/historyStore'
import { migratePersistedPracticeState } from '@/stores/practiceStore'
import { migratePersistedSettingsState } from '@/stores/settingsStore'
import { isNonNegativeNumber, isRecord, parseSession, type CompletedSession } from '@/stores/sessionRecord'
import type { Snapshot } from './snapshot'

/**
 * The edge between the stores and Supabase's `sessions` and `user_state`
 * tables (`supabase/schema.sql`). Rows are untrusted: each goes through the
 * same cleaner as localStorage, so a null column or a stray type is dropped
 * here and never reaches a render.
 *
 * Two values ride inside the `settings` jsonb column because the schema has
 * no column for them: `updatedAt` (which copy of the preferences is newer)
 * and `resetAt` (when history was last erased). The `xp` column holds the
 * legacy XP only, as localStorage does (`StoredGamification`): older versions
 * read it as their total.
 *
 * `user_state` is one row written whole, so every write is a compare-and-set
 * on its `version`: a device writes only over the version it last merged or
 * wrote, as that plus one, and merges again when another device wrote first.
 * Builds from before the column write it without the check and leave
 * `version` as it was, so a device of this build cannot see their writes.
 *
 * The XP each session earned lives on its own session row (`sessions.xp`), so
 * a build that rewrites `user_state` without the ledger cannot lose it. The
 * whole ledger is also kept in `settings.sessionXp`, for the sessions whose
 * rows "Clear history" deleted and for the version that read it only from
 * there. The cloud's ledger is the two merged by session id, the row winning.
 */

/** Whether `amount` fits `sessions.xp` (a Postgres integer). Any other amount stays in `settings.sessionXp` only. */
function fitsXpColumn(amount: number | undefined): amount is number {
  return amount !== undefined && Number.isInteger(amount) && amount <= 2_147_483_647
}

/** The row for `session`, with `xp` only when there is an amount to store: a row sent without the key leaves the stored value alone. */
export function sessionToRow(session: CompletedSession, userId: string, xp?: number) {
  const row = {
    id: session.id,
    user_id: userId,
    technique_id: session.techniqueId,
    date: session.date,
    duration_seconds: session.durationSeconds,
    rounds: session.rounds,
    hold_times: session.holdTimes,
    custom_phase_durations: session.customPhaseDurations ?? null,
    max_hold_time: session.maxHoldTime,
    avg_hold_time: session.avgHoldTime,
    mood_before: session.moodBefore ?? null,
    mood_after: session.moodAfter ?? null,
  }
  return fitsXpColumn(xp) ? { ...row, xp } : row
}

/** Whether pushing `session` would store an XP amount its cloud row lacks. */
export function rowLacksXp(session: CompletedSession, sessionXp: Readonly<Record<string, number>>, idsWithXp: ReadonlySet<string>): boolean {
  return fitsXpColumn(sessionXp[session.id]) && !idsWithXp.has(session.id)
}

/** A clean session, or null for a row that is not one. */
export function rowToSession(row: unknown): CompletedSession | null {
  if (!isRecord(row)) return null
  return parseSession({
    id: row.id,
    techniqueId: row.technique_id,
    date: row.date,
    durationSeconds: row.duration_seconds,
    rounds: row.rounds,
    holdTimes: row.hold_times ?? [],
    customPhaseDurations: row.custom_phase_durations,
    maxHoldTime: row.max_hold_time,
    avgHoldTime: row.avg_hold_time,
    moodBefore: row.mood_before,
    moodAfter: row.mood_after,
  })
}

/**
 * The progress row. `withLegacyXp: false` leaves the stored `xp` as it is:
 * a device with no legacy XP of its own to add must not write back an older
 * total over what a version from before per-session XP has added since.
 */
export function snapshotToStateRow(snapshot: Snapshot, userId: string, { withLegacyXp = true } = {}) {
  return {
    user_id: userId,
    ...(withLegacyXp ? { xp: snapshot.gamification.legacyXp } : {}),
    earned_badges: snapshot.gamification.earnedBadges,
    selected_theme: snapshot.gamification.selectedTheme,
    personal_bests: snapshot.history.personalBests,
    vo2_max_manual: snapshot.history.vo2MaxManual,
    vo2_max_history: snapshot.history.vo2MaxHistory,
    settings: { ...snapshot.settings, resetAt: snapshot.history.resetAt, sessionXp: snapshot.gamification.sessionXp },
    practice: snapshot.practice,
    updated_at: new Date().toISOString(),
  }
}

/** The progress row's version, or null when there is no row. A row from before the column reads as its default, 0. */
export function parseStateVersion(stateRow: unknown): number | null {
  if (!isRecord(stateRow)) return null
  return Number.isInteger(stateRow.version) ? stateRow.version as number : 0
}

/**
 * The cloud copy as a snapshot, and which of its session rows carry XP. A
 * missing `user_state` row reads as a first run. A row from before the last
 * erase is left out: it outlived an erase whose delete failed, and a history
 * marked with `resetAt` holds nothing from before it (`mergeHistoryStates`
 * trusts that and does not filter it again).
 */
export function parseCloudSnapshot(stateRow: unknown, sessionRows: readonly unknown[]): { snapshot: Snapshot; idsWithXp: Set<string> } {
  const state = isRecord(stateRow) ? stateRow : {}
  const settings = isRecord(state.settings) ? state.settings : {}
  const history = migratePersistedHistoryState({
    personalBests: state.personal_bests,
    vo2MaxManual: state.vo2_max_manual,
    vo2MaxHistory: state.vo2_max_history,
    resetAt: settings.resetAt,
  })
  const resetTime = history.resetAt === null ? -Infinity : Date.parse(history.resetAt)
  const sessions: CompletedSession[] = []
  const rowXp: Record<string, number> = {}
  const idsWithXp = new Set<string>()
  for (const row of sessionRows) {
    const session = rowToSession(row)
    if (!session || Date.parse(session.date) <= resetTime) continue
    sessions.push(session)
    if (!isRecord(row) || !isNonNegativeNumber(row.xp)) continue
    idsWithXp.add(session.id)
    rowXp[session.id] = row.xp
  }
  return {
    snapshot: {
      history: { ...history, sessions },
      gamification: migratePersistedGamificationState({
        xp: state.xp,
        sessionXp: { ...(isRecord(settings.sessionXp) ? settings.sessionXp : {}), ...rowXp },
        earnedBadges: state.earned_badges,
        selectedTheme: state.selected_theme,
      }),
      settings: migratePersistedSettingsState(settings),
      practice: migratePersistedPracticeState(state.practice),
    },
    idsWithXp,
  }
}
