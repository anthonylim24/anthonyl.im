import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { STORAGE_KEYS } from '@/lib/constants'
import { createBrowserJSONStorage, followOtherTabs } from '@/lib/persistStorage'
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
 * How progress is written to localStorage and export files. Older versions
 * read and write `xp` as their running total, so it holds the legacy XP only:
 * what such a version adds to it is legacy too, and the per-session XP rides
 * beside it where that version neither reads nor keeps it.
 */
export interface StoredGamification {
  xp: number
  sessionXp: Record<string, number>
  earnedBadges: string[]
  selectedTheme: string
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

/** Reads a `StoredGamification`, or a copy an older version wrote (no `sessionXp`). */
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
  return { xp: state.legacyXp, sessionXp: state.sessionXp, earnedBadges: state.earnedBadges, selectedTheme: state.selectedTheme }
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
      storage: createBrowserJSONStorage<StoredGamification>(),
      version: GAMIFICATION_STORAGE_VERSION,
      partialize: (state) => toStoredGamification(state),
      migrate: (persistedState) => toStoredGamification(migratePersistedGamificationState(persistedState)),
      // zustand calls `migrate` only on a version change; same-version data is cleaned here.
      // A tab on an older version writes no `sessionXp`; it never saw the per-session XP, so this tab's stands.
      merge: (persisted, current) => {
        if (persisted === undefined) return current
        const stored = migratePersistedGamificationState(persisted)
        return { ...current, ...stored, sessionXp: isRecord(persisted) && 'sessionXp' in persisted ? stored.sessionXp : current.sessionXp }
      },
    },
  ),
)

followOtherTabs(useGamificationStore, STORAGE_KEYS.GAMIFICATION)
