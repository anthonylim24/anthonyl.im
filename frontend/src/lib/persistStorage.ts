import { createJSONStorage, type StateStorage } from 'zustand/middleware'
import { reportClientEvent } from '@/lib/telemetry'

/**
 * Writes one key, and never throws. A full or blocked storage loses only this
 * copy on disk: the state in memory, and whatever is using it (a session being
 * saved, a sync), carries on. The failure is reported.
 */
export function writeLocal(storage: Pick<Storage, 'setItem'>, key: string, value: string): void {
  try {
    storage.setItem(key, value)
  } catch (error) {
    reportClientEvent('storage_write_failed', error instanceof Error ? `${error.name}: ${error.message}` : String(error), { key })
  }
}

function getBrowserLocalStorage(): StateStorage {
  if (
    typeof window === 'undefined'
    || typeof document === 'undefined'
    || window.document !== document
  ) {
    throw new Error('Browser localStorage is unavailable')
  }

  const storage = window.localStorage
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => writeLocal(storage, key, value),
    removeItem: (key) => storage.removeItem(key),
  }
}

export function createBrowserJSONStorage<State>() {
  return createJSONStorage<State>(getBrowserLocalStorage)
}

/**
 * Set by a tab while it replaces the stored data whole (an import), and
 * removed once it is done. Never exported or read on load: it only tells the
 * other tabs that the writes between its two `storage` events replace their
 * copy rather than add to it.
 */
const REPLACING_KEY = 'breathwork-replacing'
/** A marker this old is a tab that died mid-import, not one still writing. */
const REPLACING_MAX_MS = 5000

/** Writes `write` as one replacement of the stored data, as the other open tabs will see it. */
export function replaceInStorage(storage: Pick<Storage, 'setItem' | 'removeItem'>, write: () => void): void {
  storage.setItem(REPLACING_KEY, String(Date.now()))
  try {
    write()
  } finally {
    storage.removeItem(REPLACING_KEY)
  }
}

/** When another tab began replacing the stored data, while it is still at it. */
let replacingSince: number | null = null
let watchingReplace = false

/**
 * True while this tab is reading another tab's replacement of the stored
 * data: a store's `merge` then takes the stored copy as it is (or its empty
 * state, for a key the replacement removed) instead of merging it into its own.
 */
export function isReplacingFromOtherTab(): boolean {
  return replacingSince !== null && Date.now() - replacingSince < REPLACING_MAX_MS
}

/**
 * Keeps a persisted store in step with the same app open in another tab: when
 * that tab writes `key`, this one re-reads it through the store's own `merge`
 * (which cleans it and, for history, unions sessions by id). Without this the
 * next write from either tab silently replaces the other's.
 */
export function followOtherTabs(store: { persist: { rehydrate: () => Promise<void> | void } }, key: string): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  if (!watchingReplace) {
    watchingReplace = true
    // Storage events arrive in the order the other tab wrote, so the data keys land between these two.
    window.addEventListener('storage', (event) => {
      if (event.key === REPLACING_KEY) replacingSince = event.newValue === null ? null : Date.now()
      else if (event.key === null) replacingSince = null
    })
  }
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) void store.persist.rehydrate()
  })
}
