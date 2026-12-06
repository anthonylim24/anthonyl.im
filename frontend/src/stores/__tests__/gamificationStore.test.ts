// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import {
  GAMIFICATION_STORAGE_VERSION,
  migratePersistedGamificationState,
  totalXP,
  useGamificationStore,
} from '../gamificationStore'

describe('gamificationStore', () => {
  beforeEach(() => {
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 0, earnedBadges: [], selectedTheme: 'default' })
  })

  it('starts at 0 XP', () => {
    expect(totalXP(useGamificationStore.getState())).toBe(0)
  })

  it('totals the legacy XP and what each session earned, counting a session once', () => {
    useGamificationStore.setState({ legacyXp: 40 })
    const { awardSessionXP } = useGamificationStore.getState()
    awardSessionXP('a', 100)
    awardSessionXP('b', 50)
    awardSessionXP('a', 100)
    expect(totalXP(useGamificationStore.getState())).toBe(190)
  })

  it('tracks badges without duplicates', () => {
    const { unlockBadges } = useGamificationStore.getState()
    unlockBadges(['first_session', 'streak_7'])
    expect(useGamificationStore.getState().earnedBadges).toEqual([
      'first_session',
      'streak_7',
    ])

    // Unlock same badges again - should not duplicate
    unlockBadges(['first_session', 'night_owl'])
    expect(useGamificationStore.getState().earnedBadges).toEqual([
      'first_session',
      'streak_7',
      'night_owl',
    ])
  })

  it('sets selected theme', () => {
    const { setSelectedTheme } = useGamificationStore.getState()
    setSelectedTheme('aurora')
    expect(useGamificationStore.getState().selectedTheme).toBe('aurora')
  })

  it('versions and migrates persisted gamification state, ignoring the retired session counters', () => {
    const migrated = migratePersistedGamificationState({
      xp: 240,
      earnedBadges: ['first_session', 7, 'first_session'],
      selectedTheme: 'tidal',
      dailySessionCount: 2,
      weeklySessionCount: 5,
      lastDailyReset: '2026-05-01',
      lastWeeklyReset: 'not-a-date',
    })

    expect(GAMIFICATION_STORAGE_VERSION).toBeGreaterThan(0)
    expect(migrated).toEqual({ legacyXp: 240, sessionXp: {}, earnedBadges: ['first_session'], selectedTheme: 'tidal' })
    expect(migratePersistedGamificationState(null)).toEqual({ legacyXp: 0, sessionXp: {}, earnedBadges: [], selectedTheme: 'default' })
    expect(migratePersistedGamificationState({ xp: '120' }).legacyXp).toBe(0)
  })

  it('a copy that keeps XP per session is read as such, dropping entries that are not amounts', () => {
    expect(migratePersistedGamificationState({ xp: 40, sessionXp: { a: 30, b: -1, c: 'x' } }))
      .toMatchObject({ legacyXp: 40, sessionXp: { a: 30 } })
  })
})
