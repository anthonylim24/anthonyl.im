import { beforeEach, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/lib/constants'
import { getEmptyHistoryState, useHistoryStore } from '../historyStore'
import type { CompletedSession } from '../sessionRecord'

function session(id: string, date: string): CompletedSession {
  return { id, techniqueId: 'box_breathing', date, durationSeconds: 120, rounds: 3, holdTimes: [], maxHoldTime: 0, avgHoldTime: 0 }
}

function metaFor(ownerId: string) {
  return JSON.stringify({ ownerId, xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
}

/** Another tab's write as this one sees it: the value lands, then a `storage` event fires. */
function writeFromOtherTab(key: string, value: string) {
  const oldValue = localStorage.getItem(key)
  localStorage.setItem(key, value)
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: value }))
}

function historyValue(sessions: CompletedSession[]) {
  return JSON.stringify({ state: { ...getEmptyHistoryState(), sessions }, version: 1 })
}

beforeEach(() => {
  localStorage.clear()
  useHistoryStore.setState(getEmptyHistoryState())
})

it("another tab's first sign-in keeps this tab's sessions, and a later change of account still replaces them", async () => {
  useHistoryStore.setState({ sessions: [session('only-here', '2026-05-01T10:00:00.000Z')] })

  // The other tab's first pull merged its own anonymous log with the cloud's, then named the account.
  localStorage.setItem(STORAGE_KEYS.SYNC_META, metaFor('user_x'))
  writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, historyValue([session('x-cloud', '2026-05-02T10:00:00.000Z')]))
  window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.SYNC_META, oldValue: null, newValue: metaFor('user_x') }))

  await expect.poll(() => useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['x-cloud', 'only-here'])

  localStorage.setItem(STORAGE_KEYS.SYNC_META, metaFor('user_y'))
  writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, historyValue([]))

  await expect.poll(() => useHistoryStore.getState().sessions).toEqual([])
})
