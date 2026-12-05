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
 * Keeps a persisted store in step with the same app open in another tab: when
 * that tab writes `key`, this one re-reads it through the store's own `merge`
 * (which cleans it and, for history, unions sessions by id). Without this the
 * next write from either tab silently replaces the other's.
 */
export function followOtherTabs(store: { persist: { rehydrate: () => Promise<void> | void } }, key: string): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) void store.persist.rehydrate()
  })
}
