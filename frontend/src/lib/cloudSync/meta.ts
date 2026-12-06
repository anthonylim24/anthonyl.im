import { STORAGE_KEYS } from '@/lib/constants'
import { writeLocal } from '@/lib/persistStorage'
import { isDateString, isNonNegativeNumber, isRecord } from '@/stores/sessionRecord'

/**
 * What this device remembers about its last sync, across reloads. Kept apart
 * from the stores so an export or import never carries it.
 *
 * - `ownerId`: the account the local stores belong to. Set on the first
 *   successful pull and kept after sign-out, so the data stays usable offline
 *   but is never merged into a different account: when another one signs in,
 *   the stores are emptied for it at once, before its pull.
 * - `xpBase`: the cloud legacy XP this device last agreed with (see
 *   `mergeLegacyXP`). Only an older version still adds to legacy XP, and it
 *   reads this as its own running total's base.
 * - `pushingXp`: the legacy XP a push that has not been answered was sending.
 *   A cloud that holds exactly this at the next pull got the push even though
 *   its answer was lost, so it is not counted twice.
 * - `dirty`: local changes have not reached the cloud yet. Decides whose copy
 *   wins a conflict on the next pull, even after a reload.
 * - `pushedResetAt`: the history erase the cloud has already applied, so the
 *   matching delete is sent once.
 * - `erasedAt`: when "Clear all data" was used here while signed out. Unlike
 *   "Clear history", which also moves the history's `resetAt`, it erased
 *   progress, badges and settings too, so those give way at the next sync.
 *
 * No record at all means data from before this existed: merged cautiously.
 */
export interface SyncMeta {
  ownerId: string
  xpBase: number
  pushingXp: number | null
  dirty: boolean
  pushedResetAt: string | null
  erasedAt: string | null
}

type MetaStorage = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): MetaStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    // Storage blocked (private mode, sandboxed frame): sync runs without memory.
    return null
  }
}

export function parseSyncMeta(raw: string | null): SyncMeta | null {
  if (raw === null) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.ownerId !== 'string' || value.ownerId.length === 0) return null
  return {
    ownerId: value.ownerId,
    xpBase: isNonNegativeNumber(value.xpBase) ? value.xpBase : 0,
    pushingXp: isNonNegativeNumber(value.pushingXp) ? value.pushingXp : null,
    dirty: value.dirty === true,
    pushedResetAt: isDateString(value.pushedResetAt) ? value.pushedResetAt : null,
    erasedAt: isDateString(value.erasedAt) ? value.erasedAt : null,
  }
}

/** The cloud legacy XP this device agrees with: what an unanswered push sent, when the cloud holds exactly that, or else `xpBase`. */
export function agreedXp(meta: SyncMeta, cloudXp: number): number {
  return meta.pushingXp === cloudXp ? cloudXp : meta.xpBase
}

export function readSyncMeta(storage: MetaStorage | null = browserStorage()): SyncMeta | null {
  return parseSyncMeta(storage?.getItem(STORAGE_KEYS.SYNC_META) ?? null)
}

function storedOwner(): string | null {
  return readSyncMeta()?.ownerId ?? null
}

/** Another tab has handed this device to a different account: the stores here are not `userId`'s. */
export function isDisplaced(userId: string): boolean {
  const owner = storedOwner()
  return owner !== null && owner !== userId
}

/** The account the stores in this tab hold data for: the stored owner when they loaded, or when this tab last named one. */
let ownerInThisTab = storedOwner()

export function writeSyncMeta(meta: SyncMeta, storage: MetaStorage | null = browserStorage()): void {
  ownerInThisTab = meta.ownerId
  if (storage) writeLocal(storage, STORAGE_KEYS.SYNC_META, JSON.stringify(meta))
}

/**
 * A persisted store's `merge` for following other tabs. Two copies of one
 * account's data are merged; once another tab has handed this device to a
 * different account (`claimDevice` there), this tab's copy is the previous
 * account's and is replaced by the stored one, never merged into it. That
 * other tab empties the stores before naming the new owner, so what is
 * stored by then is the new owner's.
 */
export function mergeWithinOwner<T>(
  merge: (persisted: unknown, current: T) => T,
  replace: (persisted: unknown, current: T) => T,
): (persisted: unknown, current: T) => T {
  return (persisted, current) => {
    const owner = storedOwner()
    if (owner === ownerInThisTab) return merge(persisted, current)
    ownerInThisTab = owner
    return replace(persisted, current)
  }
}

/**
 * Re-reads `store` when another tab hands this device to a different
 * account, for when that tab's store writes reached this one before its
 * ownership change did.
 */
export function followOwnerChange(store: { persist: { rehydrate: () => Promise<void> | void } }): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEYS.SYNC_META) return
    if (parseSyncMeta(event.oldValue)?.ownerId !== parseSyncMeta(event.newValue)?.ownerId) void store.persist.rehydrate()
  })
}

/** Records an unsynced local change for the account that owns this device's data. */
export function markSyncMetaDirty(storage: MetaStorage | null = browserStorage()): void {
  const meta = readSyncMeta(storage)
  if (meta && !meta.dirty) writeSyncMeta({ ...meta, dirty: true }, storage)
}
