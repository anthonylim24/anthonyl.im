import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/lib/constants'
import { replaceBreathFlowStorageData } from '@/lib/dataExport'
import { totalXP, useGamificationStore } from '../gamificationStore'
import { getEmptyHistoryState, useHistoryStore } from '../historyStore'
import { getDefaultPracticeState, usePracticeStore } from '../practiceStore'
import type { CompletedSession } from '../sessionRecord'
import { DEFAULT_SETTINGS_STATE, useSettingsStore } from '../settingsStore'

function session(id: string, date: string): CompletedSession {
  return { id, techniqueId: 'box_breathing', date, durationSeconds: 120, rounds: 3, holdTimes: [], maxHoldTime: 0, avgHoldTime: 0 }
}

/** What another tab's write looks like to this one: the value lands in storage, then a `storage` event fires. */
function writeFromOtherTab(key: string, state: unknown, version = 1) {
  const value = JSON.stringify({ state, version })
  localStorage.setItem(key, value)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }))
}

/**
 * Another tab's import, as this tab sees it: the import's own writes to storage,
 * each followed by the `storage` event the browser fires here, in order.
 */
function importInOtherTab(data: Parameters<typeof replaceBreathFlowStorageData>[1]) {
  const otherTab = {
    setItem(key: string, value: string) {
      const oldValue = localStorage.getItem(key)
      localStorage.setItem(key, value)
      window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: value }))
    },
    removeItem(key: string) {
      const oldValue = localStorage.getItem(key)
      if (oldValue === null) return
      localStorage.removeItem(key)
      window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: null }))
    },
  }
  replaceBreathFlowStorageData(otherTab, data)
}

function persist(key: string, state: unknown, version = 1) {
  localStorage.setItem(key, JSON.stringify({ state, version }))
}

/** A new page load: nothing in memory, everything read from storage. */
async function reload() {
  const stored = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((key) => [key, localStorage.getItem(key)!] as const)
  resetAll()
  localStorage.clear()
  for (const [key, value] of stored) localStorage.setItem(key, value)
  await useGamificationStore.persist.rehydrate()
}

function resetAll() {
  useHistoryStore.setState(getEmptyHistoryState())
  useGamificationStore.setState({ sessionXp: {}, legacyXp: 0, earnedBadges: [], selectedTheme: 'default' })
  useSettingsStore.setState({ ...DEFAULT_SETTINGS_STATE })
  usePracticeStore.setState(getDefaultPracticeState())
}

beforeEach(() => {
  resetAll()
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
})

describe('same-version persisted data is cleaned on load', () => {
  // zustand runs `migrate` only when the version differs, so these all carry
  // the current version: before, they were shallow-merged raw and threw in render.
  it('history: wrong-shaped fields fall back and bad sessions are dropped one by one', async () => {
    persist(STORAGE_KEYS.SESSION_HISTORY, {
      sessions: [session('ok', '2026-05-01T10:00:00.000Z'), { id: 7 }, null, { ...session('nan', '2026-05-01T10:00:00.000Z'), durationSeconds: null }],
      personalBests: 'nope',
      vo2MaxHistory: [{ value: 'x' }],
    })
    await useHistoryStore.persist.rehydrate()
    const state = useHistoryStore.getState()
    expect(state.sessions.map((s) => s.id)).toEqual(['ok'])
    expect(state.personalBests).toEqual({})
    expect(state.vo2MaxHistory).toEqual([])
  })

  it('history: `sessions: null` becomes an empty log', async () => {
    persist(STORAGE_KEYS.SESSION_HISTORY, { sessions: null })
    await useHistoryStore.persist.rehydrate()
    expect(useHistoryStore.getState().sessions).toEqual([])
  })

  it('gamification: a string XP is not trusted', async () => {
    persist(STORAGE_KEYS.GAMIFICATION, { xp: '120', earnedBadges: 'first_session', selectedTheme: 3 })
    await useGamificationStore.persist.rehydrate()
    expect(useGamificationStore.getState()).toMatchObject({ legacyXp: 0, sessionXp: {}, earnedBadges: [], selectedTheme: 'default' })
  })

  it('settings and practice fall back to defaults field by field', async () => {
    persist(STORAGE_KEYS.SETTINGS, { theme: 'purple', soundVolume: 'loud', hapticsEnabled: false })
    persist(STORAGE_KEYS.PRACTICE, { dailyGoalMinutes: 7, journeys: 'x', activeJourneyId: 'nope' })
    await useSettingsStore.persist.rehydrate()
    await usePracticeStore.persist.rehydrate()
    expect(useSettingsStore.getState()).toMatchObject({ ...DEFAULT_SETTINGS_STATE, hapticsEnabled: false })
    expect(usePracticeStore.getState()).toMatchObject(getDefaultPracticeState())
  })

  it('actions survive a rehydrate', async () => {
    persist(STORAGE_KEYS.GAMIFICATION, { xp: 10 })
    await useGamificationStore.persist.rehydrate()
    useGamificationStore.getState().awardSessionXP('s1', 5)
    expect(totalXP(useGamificationStore.getState())).toBe(15)
  })
})

describe('two tabs', () => {
  it("a session saved in another tab joins this tab's log instead of replacing it", async () => {
    useHistoryStore.getState().addSession({
      techniqueId: 'box_breathing', date: '2026-05-02T10:00:00.000Z', durationSeconds: 120, rounds: 3,
      holdTimes: [], maxHoldTime: 0, avgHoldTime: 0,
    })
    const mine = useHistoryStore.getState().sessions[0]

    writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, { ...getEmptyHistoryState(), sessions: [session('theirs', '2026-05-03T10:00:00.000Z')] })

    await expect.poll(() => useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['theirs', mine.id])
  })

  it("an import in another tab replaces this tab's data instead of merging into it", async () => {
    useHistoryStore.setState({ sessions: [session('mine', '2026-05-01T10:00:00.000Z')] })
    usePracticeStore.setState({ dailyGoalMinutes: 10 })
    const imported = { ...getEmptyHistoryState(), sessions: [session('imported', '2026-04-01T10:00:00.000Z')] }

    // The backup holds history only, so the import removes the other keys.
    importInOtherTab({ [STORAGE_KEYS.SESSION_HISTORY]: JSON.stringify({ state: imported, version: 1 }) })

    await expect.poll(() => useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['imported'])
    await expect.poll(() => usePracticeStore.getState().dailyGoalMinutes).toBe(getDefaultPracticeState().dailyGoalMinutes)

    // Writes after the import merge as usual: a session saved in the other tab joins the imported log.
    writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, { ...imported, sessions: [session('later', '2026-05-03T10:00:00.000Z'), ...imported.sessions] })
    await expect.poll(() => useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['later', 'imported'])
  })

  it('a clear in another tab clears this one too', async () => {
    useHistoryStore.setState({ sessions: [session('old', '2026-05-01T10:00:00.000Z')] })
    writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, { ...getEmptyHistoryState(), resetAt: '2026-05-02T00:00:00.000Z' })
    await expect.poll(() => useHistoryStore.getState().sessions).toEqual([])
  })

  it('a theme saved before the system default loads as it was saved', async () => {
    for (const theme of ['light', 'dark'] as const) {
      useSettingsStore.setState({ ...DEFAULT_SETTINGS_STATE })
      persist(STORAGE_KEYS.SETTINGS, { theme, soundEnabled: true, soundVolume: 0.3, hapticsEnabled: true, updatedAt: 0 })
      await useSettingsStore.persist.rehydrate()
      expect(useSettingsStore.getState().theme).toBe(theme)
    }
  })

  it('settings, progress and practice follow the other tab', async () => {
    writeFromOtherTab(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS_STATE, theme: 'dark', updatedAt: 5 })
    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 90, earnedBadges: ['first_session'], selectedTheme: 'default' })
    writeFromOtherTab(STORAGE_KEYS.PRACTICE, { ...getDefaultPracticeState(), dailyGoalMinutes: 10 })
    await expect.poll(() => useSettingsStore.getState().theme).toBe('dark')
    await expect.poll(() => totalXP(useGamificationStore.getState())).toBe(90)
    await expect.poll(() => usePracticeStore.getState().dailyGoalMinutes).toBe(10)
  })

  it('a tab still on a version from before per-session XP adds to the legacy XP and the XP each session earned survives it', async () => {
    persist(STORAGE_KEYS.GAMIFICATION, { xp: 100, earnedBadges: ['first_session'], selectedTheme: 'default' })
    await useGamificationStore.persist.rehydrate()
    useGamificationStore.getState().awardSessionXP('s1', 30)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.GAMIFICATION)!).state).toEqual({ xp: 100, earnedBadges: ['first_session'], selectedTheme: 'default', ledger: true })

    // That version read `xp` as its total, earned 20 and wrote back the record it knows.
    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 120, earnedBadges: ['first_session'], selectedTheme: 'default' })
    await expect.poll(() => totalXP(useGamificationStore.getState())).toBe(150)

    await reload()
    expect(totalXP(useGamificationStore.getState())).toBe(150)
  })

  it('the XP of a first session ended early, which earns no badge, is still there after a reload', async () => {
    useGamificationStore.getState().awardSessionXP('ended-early', 5)
    expect(useGamificationStore.getState().earnedBadges).toEqual([])

    await reload()
    expect(totalXP(useGamificationStore.getState())).toBe(5)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.SESSION_XP)!).state.sessionXp).toEqual({ 'ended-early': 5 })
  })

  it('"Clear all data" in a tab from before per-session XP takes the XP each session earned with it', async () => {
    useGamificationStore.setState({ legacyXp: 100, earnedBadges: ['first_session'] })
    useGamificationStore.getState().awardSessionXP('s1', 30)

    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 0, earnedBadges: [], selectedTheme: 'default' })
    await expect.poll(() => totalXP(useGamificationStore.getState())).toBe(0)

    await reload()
    expect(useGamificationStore.getState().legacyXp).toBe(0)
    expect(useGamificationStore.getState().sessionXp).toEqual({})
  })

  it('a tab from before per-session XP that hands the device to another account leaves none of the XP each session earned here', async () => {
    localStorage.setItem(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_a', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null }))
    useGamificationStore.setState({ legacyXp: 0, earnedBadges: ['first_session'] })
    useGamificationStore.getState().awardSessionXP('a-session', 30)

    // Its sign-in as user_b emptied the stores, named user_b, and pulled user_b's progress.
    localStorage.setItem(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_b', xpBase: 500, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null }))
    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 500, earnedBadges: ['first_session', 'streak_7'], selectedTheme: 'default' })

    await reload()
    expect(useGamificationStore.getState().legacyXp).toBe(500)
    expect(useGamificationStore.getState().sessionXp).toEqual({})
  })

  it('an older tab that writes before it has caught up with a badge earned here keeps the XP each session earned', async () => {
    persist(STORAGE_KEYS.GAMIFICATION, { xp: 100, earnedBadges: ['first_session'], selectedTheme: 'default' })
    await useGamificationStore.persist.rehydrate()
    useGamificationStore.getState().awardSessionXP('s1', 30)
    useGamificationStore.getState().unlockBadges(['streak_7'])

    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 100, earnedBadges: ['first_session'], selectedTheme: 'aurora' })

    await reload()
    expect(totalXP(useGamificationStore.getState())).toBe(130)
  })

  it('an erase in an older tab stays erased once this tab has seen it, even after that tab earns again', async () => {
    useGamificationStore.setState({ legacyXp: 100, earnedBadges: ['first_session'] })
    useGamificationStore.getState().awardSessionXP('s1', 30)

    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 0, earnedBadges: [], selectedTheme: 'default' })
    await expect.poll(() => useGamificationStore.getState().sessionXp).toEqual({})
    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 20, earnedBadges: ['first_session'], selectedTheme: 'default' })

    await reload()
    expect(totalXP(useGamificationStore.getState())).toBe(20)
  })

  it('"Clear all data" in another tab empties the XP each session earned here', async () => {
    useGamificationStore.setState({ legacyXp: 100, earnedBadges: ['first_session'] })
    useGamificationStore.getState().awardSessionXP('s1', 30)

    writeFromOtherTab(STORAGE_KEYS.GAMIFICATION, { xp: 0, earnedBadges: [], selectedTheme: 'default' })
    writeFromOtherTab(STORAGE_KEYS.SESSION_XP, { sessionXp: {}, ownerId: null })

    await expect.poll(() => useGamificationStore.getState().sessionXp).toEqual({})
  })

  it('ignores keys that are not its own', async () => {
    useSettingsStore.getState().setTheme('dark')
    writeFromOtherTab('someone-else', { theme: 'light' })
    await Promise.resolve()
    expect(useSettingsStore.getState().theme).toBe('dark')
  })
})
