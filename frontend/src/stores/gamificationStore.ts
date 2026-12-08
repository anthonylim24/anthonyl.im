import { create } from 'zustand'
import { persist, type PersistStorage } from 'zustand/middleware'
import { storedOwner } from '@/lib/cloudSync/meta'
import { STORAGE_KEYS } from '@/lib/constants'
import { followOtherTabs, isReplacingFromOtherTab, writeLocal } from '@/lib/persistStorage'
import { DEFAULT_ORB_THEME_ID } from '@/breathflow/gamify/orbThemes'
import { isNonNegativeNumber, isRecord } from './sessionRecord'

// Sessions per day / week are derived from the history log; they are not stored
// here. Older persisted and cloud copies may still carry `dailySessionCount`
// and friends: the cleaner below ignores them.

/**
 * XP is kept per session rather than as one running total, so two devices
 * that each earn before hearing of the other merge as a union of sessions:
 * nothing is lost and nothing is counted twice, whoever writes last.
 */
interface GamificationState {
  /** XP earned before it was kept per session (the old running total). Nothing adds to it. */
  legacyXp: number
  /** XP each session earned, by session id. Only grows: "Clear history" leaves it. */
  sessionXp: Record<string, number>
  earnedBadges: string[]
  selectedTheme: string

  awardSessionXP: (sessionId: string, amount: number) => void
  unlockBadges: (badgeIds: string[]) => void
  setSelectedTheme: (id: string) => void
}

export type PersistedGamificationState = Pick<GamificationState, 'legacyXp' | 'sessionXp' | 'earnedBadges' | 'selectedTheme'>

/**
 * The progress record under `breathwork-gamification`, in the shape versions
 * from before per-session XP read and rewrite whole. They take `xp` as their
 * running total, so it holds the legacy XP only, and what they add to it is
 * legacy too.
 */
export interface StoredGamification {
  xp: number
  earnedBadges: string[]
  selectedTheme: string
  /** Written by every version that keeps the ledger; one from before it rewrites the record without this. */
  ledger: true
}

/**
 * The XP each session earned, under `breathwork-session-xp`, a key those
 * versions never write: kept inside the record, their next write would drop
 * it. `ownerId` is the account the device's data belonged to when it was
 * written, or null before any had signed in.
 */
export interface StoredSessionXp {
  sessionXp: Record<string, number>
  ownerId: string | null
}

export const GAMIFICATION_STORAGE_VERSION = 1

export function totalXP(state: Pick<PersistedGamificationState, 'legacyXp' | 'sessionXp'>): number {
  let total = state.legacyXp
  for (const amount of Object.values(state.sessionXp)) total += amount
  return total
}

export function getInitialProgressState(): PersistedGamificationState {
  return { legacyXp: 0, sessionXp: {}, earnedBadges: [], selectedTheme: DEFAULT_ORB_THEME_ID }
}

function parseSessionXp(value: unknown): Record<string, number> {
  const sessionXp: Record<string, number> = {}
  if (!isRecord(value)) return sessionXp
  for (const [id, amount] of Object.entries(value)) {
    if (isNonNegativeNumber(amount)) sessionXp[id] = amount
  }
  return sessionXp
}

/** Reads a progress copy with the legacy XP in `xp`: a `StoredGamification`, an older version's, or the cloud's (with `sessionXp`). */
export function migratePersistedGamificationState(
  persistedState: unknown
): PersistedGamificationState {
  const defaults = getInitialProgressState()
  if (!isRecord(persistedState)) {
    return defaults
  }

  return {
    legacyXp: isNonNegativeNumber(persistedState.xp) ? persistedState.xp : defaults.legacyXp,
    sessionXp: parseSessionXp(persistedState.sessionXp),
    earnedBadges: Array.isArray(persistedState.earnedBadges)
      ? [...new Set(persistedState.earnedBadges.filter((badge): badge is string => typeof badge === 'string'))]
      : defaults.earnedBadges,
    selectedTheme: typeof persistedState.selectedTheme === 'string'
      ? persistedState.selectedTheme
      : defaults.selectedTheme,
  }
}

export function pickPersistedGamification(state: PersistedGamificationState): PersistedGamificationState {
  return { legacyXp: state.legacyXp, sessionXp: state.sessionXp, earnedBadges: state.earnedBadges, selectedTheme: state.selectedTheme }
}

export function toStoredGamification(state: PersistedGamificationState): StoredGamification {
  return { xp: state.legacyXp, earnedBadges: state.earnedBadges, selectedTheme: state.selectedTheme, ledger: true }
}

export function toStoredSessionXp(state: PersistedGamificationState, ownerId: string | null): StoredSessionXp {
  return { sessionXp: state.sessionXp, ownerId }
}

/**
 * A record as an older version's erase or switch of account leaves it: they
 * rewrite the record whole, without `ledger`, and leave the ledger's key
 * alone. A record this version wrote is never one, however empty: a first
 * session ended early earns XP and no badge. A record from before `ledger`
 * was written is told by its badges, as its first entry came with `first_session`.
 */
function isErasedByOlderVersion(record: unknown, progress: PersistedGamificationState): boolean {
  if (isRecord(record) && record.ledger === true) return false
  return progress.legacyXp === 0 && progress.earnedBadges.length === 0
}

/**
 * The progress the two stored values describe (each the untrusted `state` of
 * its key), on a device whose data now belongs to `ownerId`. The XP each
 * session earned counts for the account it was written for, or for the first
 * to sign in when it was written before any had, and not after an erase.
 */
export function readStoredProgress(record: unknown, ledger: unknown, ownerId: string | null): PersistedGamificationState {
  const progress = { ...migratePersistedGamificationState(record), sessionXp: {} }
  if (!isRecord(ledger) || isErasedByOlderVersion(record, progress)) return progress
  return ledger.ownerId === null || ledger.ownerId === ownerId ? { ...progress, sessionXp: parseSessionXp(ledger.sessionXp) } : progress
}

function browserLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function readStoredState(storage: Storage, key: string): { state: unknown } | null {
  const raw = storage.getItem(key)
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    return isRecord(value) ? { state: value.state } : null
  } catch {
    return null
  }
}

/** One store over two keys: `StoredGamification` and `StoredSessionXp`. Reads any version's record into the current shape. */
function progressStorage(): PersistStorage<PersistedGamificationState> | undefined {
  const storage = browserLocalStorage()
  if (!storage) return undefined
  return {
    getItem: (name) => {
      const record = readStoredState(storage, name)
      if (!record) return null
      const progress = readStoredProgress(record.state, readStoredState(storage, STORAGE_KEYS.SESSION_XP)?.state, storedOwner())
      // An older version's erase, forgotten for good: once that version earns again the record no longer shows it.
      if (isErasedByOlderVersion(record.state, progress)) storage.removeItem(STORAGE_KEYS.SESSION_XP)
      return { state: progress, version: GAMIFICATION_STORAGE_VERSION }
    },
    setItem: (name, { state }) => {
      writeLocal(storage, name, JSON.stringify({ state: toStoredGamification(state), version: GAMIFICATION_STORAGE_VERSION }))
      writeLocal(storage, STORAGE_KEYS.SESSION_XP, JSON.stringify({ state: toStoredSessionXp(state, storedOwner()), version: GAMIFICATION_STORAGE_VERSION }))
    },
    removeItem: (name) => {
      storage.removeItem(name)
      storage.removeItem(STORAGE_KEYS.SESSION_XP)
    },
  }
}

export const useGamificationStore = create<GamificationState>()(
  persist(
    (set) => ({
      ...getInitialProgressState(),

      awardSessionXP: (sessionId, amount) => {
        set((state) => ({ sessionXp: { ...state.sessionXp, [sessionId]: amount } }))
      },

      unlockBadges: (badgeIds) => {
        set((state) => {
          const newBadges = badgeIds.filter(
            (id) => !state.earnedBadges.includes(id),
          )
          if (newBadges.length === 0) return state
          return { earnedBadges: [...state.earnedBadges, ...newBadges] }
        })
      },

      setSelectedTheme: (id) => {
        set({ selectedTheme: id })
      },
    }),
    {
      name: STORAGE_KEYS.GAMIFICATION,
      storage: progressStorage(),
      version: GAMIFICATION_STORAGE_VERSION,
      partialize: (state) => pickPersistedGamification(state),
      // `progressStorage` has already cleaned it. Another tab's copy replaces this one's, as their erase must win.
      // A key another tab's import removed is a first run.
      merge: (persisted, current) => persisted === undefined
        ? (isReplacingFromOtherTab() ? { ...current, ...getInitialProgressState() } : current)
        : { ...current, ...pickPersistedGamification(persisted as PersistedGamificationState) },
    },
  ),
)

followOtherTabs(useGamificationStore, STORAGE_KEYS.GAMIFICATION)
followOtherTabs(useGamificationStore, STORAGE_KEYS.SESSION_XP)
