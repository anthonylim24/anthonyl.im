import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reportClientEvent } from '@/lib/telemetry'
import { getInitialProgressState, totalXP, useGamificationStore } from '@/stores/gamificationStore'
import { useHistoryStore } from '@/stores/historyStore'
import { completeSession } from '../completeSession'

vi.mock('@/lib/telemetry', () => ({ reportClientEvent: vi.fn() }))

describe('completeSession persistence bridge', () => {
  beforeEach(() => {
    localStorage.clear()
    useHistoryStore.getState().clearHistory()
    useGamificationStore.setState(getInitialProgressState())
  })

  it('saves the session, awards XP and first_session, and returns the summary data', () => {
    const result = completeSession({
      techniqueId: 'cyclic_sighing',
      rounds: 30,
      holdTimes: [],
    })

    expect(result.session.techniqueId).toBe('cyclic_sighing')
    expect(result.session.durationSeconds).toBe(300) // planned, not wall-clock
    expect(result.session.rounds).toBe(30)
    expect(result.streak).toBe(1)
    expect(result.xpEarned).toBe(Math.round(55 * 1.1)) // streak 1 after today
    expect(result.newBadgeIds).toContain('first_session')

    const history = useHistoryStore.getState()
    expect(history.sessions).toHaveLength(1)
    const gamification = useGamificationStore.getState()
    expect(gamification.sessionXp).toEqual({ [result.session.id]: result.xpEarned })
    expect(gamification.earnedBadges).toContain('first_session')
  })

  it('records hold stats and personal bests', () => {
    const first = completeSession({
      techniqueId: 'co2_tolerance',
      rounds: 2,
      holdTimes: [15, 20],
    })
    expect(first.session.maxHoldTime).toBe(20)
    expect(first.session.avgHoldTime).toBe(17.5)
    expect(first.isPersonalBest).toBe(true)

    const worse = completeSession({
      techniqueId: 'co2_tolerance',
      rounds: 1,
      holdTimes: [15],
    })
    expect(worse.isPersonalBest).toBe(false)

    const best = useHistoryStore.getState().personalBests.co2_tolerance
    expect(best?.maxHoldTime).toBe(20)
  })

  it('persists custom cadence and mood-before onto the history record', () => {
    const result = completeSession({
      techniqueId: 'box_breathing',
      rounds: 10,
      customDurations: { inhale: 5, hold_in: 5, exhale: 5, hold_out: 5 },
      holdTimes: Array.from({ length: 20 }, () => 5),
      moodBefore: 2,
    })
    expect(result.session.customPhaseDurations).toEqual({
      inhale: 5, hold_in: 5, exhale: 5, hold_out: 5,
    })
    expect(result.session.durationSeconds).toBe(200)
    expect(result.session.moodBefore).toBe(2)
  })

  it('includes the CO2 ladder in the planned duration', () => {
    const result = completeSession({
      techniqueId: 'co2_tolerance',
      rounds: 8,
      holdTimes: [15, 20, 25, 30, 35, 40, 45, 45],
    })
    // Hold is clamped at 45s, so the last two rounds share the same hold.
    const expected = Array.from({ length: 8 }, (_, i) => 16 + Math.min(15 + 5 * i, 45))
      .reduce((a, b) => a + b, 0)
    expect(result.session.durationSeconds).toBe(expected)
  })

  it('does not re-award already-earned badges', () => {
    completeSession({ techniqueId: 'cyclic_sighing', rounds: 30, holdTimes: [] })
    const second = completeSession({ techniqueId: 'cyclic_sighing', rounds: 30, holdTimes: [] })
    expect(second.newBadgeIds).not.toContain('first_session')
  })

  it('awards First Breath ("Complete your first session") only for a session breathed to the end', () => {
    const early = completeSession({ techniqueId: 'box_breathing', rounds: 2, plannedRounds: 6, holdTimes: [] })
    expect(early.newBadgeIds).not.toContain('first_session')
    expect(useGamificationStore.getState().earnedBadges).not.toContain('first_session')

    const full = completeSession({ techniqueId: 'box_breathing', rounds: 6, plannedRounds: 6, holdTimes: [] })
    expect(full.newBadgeIds).toContain('first_session')
  })

  it('never takes First Breath back from someone who holds it', () => {
    useGamificationStore.getState().unlockBadges(['first_session'])
    completeSession({ techniqueId: 'box_breathing', rounds: 2, plannedRounds: 6, holdTimes: [] })
    expect(useGamificationStore.getState().earnedBadges).toContain('first_session')
  })

  it('applies the streak multiplier from consecutive local days', () => {
    const now = new Date()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    useHistoryStore.getState().addSession({
      techniqueId: 'box_breathing',
      date: yesterday.toISOString(),
      durationSeconds: 304,
      rounds: 19,
      holdTimes: [],
      maxHoldTime: 0,
      avgHoldTime: 0,
    })

    const result = completeSession({ techniqueId: 'box_breathing', rounds: 19, holdTimes: [], now })
    expect(result.streak).toBe(2)
    expect(result.xpEarned).toBe(Math.round(50 * 1.2))
  })

  it('a full storage loses only the copy on disk: the session still counts, and the failure is reported', () => {
    const full = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    try {
      const result = completeSession({ techniqueId: 'box_breathing', rounds: 4, holdTimes: [] })
      expect(useHistoryStore.getState().sessions).toEqual([result.session])
      expect(totalXP(useGamificationStore.getState())).toBe(result.xpEarned)
      expect(reportClientEvent).toHaveBeenCalledWith('storage_write_failed', expect.stringContaining('QuotaExceededError'), { key: 'breathwork-session-history' })
    } finally {
      full.mockRestore()
    }
  })
})
