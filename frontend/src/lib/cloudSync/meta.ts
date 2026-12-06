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
 *   its answer was lost, so it is not counted twice. A push refused by the
 *   version check landed nothing, so it clears this.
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

/**
 * A record storage refused (full, or blocked), and what storage held instead.
 * This tab goes by the refused record while storage still holds that, so its
 * own failed write is never taken for another tab's claim on the device.
 */
let unstored: { meta: SyncMeta; stored: string | null } | null = null

export function readSyncMeta(storage: MetaStorage | null = browserStorage()): SyncMeta | null {
  const stored = storage?.getItem(STORAGE_KEYS.SYNC_META) ?? null
  if (unstored?.stored === stored) return unstored.meta
  unstored = null
  return parseSyncMeta(stored)
}

/** The account this device's data belongs to, or null before any has signed in. */
export function storedOwner(): string | null {
  return readSyncMeta()?.ownerId ?? null
}

/** Another tab has handed this device to a different account: the stores here are not `userId`'s. */
export function isDisplaced(userId: string): boolean {
  const owner = storedOwner()
  return owner !== null && owner !== userId
}

/** The account the stores in this tab hold data for: the stored owner when they loaded, or since this tab loaded another's. */
let ownerInThisTab = storedOwner()

/** Records `meta`. Whose data this tab holds is unchanged: see `adoptSyncMeta`. */
export function writeSyncMeta(meta: SyncMeta, storage: MetaStorage | null = browserStorage()): void {
  const value = JSON.stringify(meta)
  if (storage) writeLocal(storage, STORAGE_KEYS.SYNC_META, value)
  const stored = storage?.getItem(STORAGE_KEYS.SYNC_META) ?? null
  unstored = stored === value ? null : { meta, stored }
}

/** Records `meta` once this tab's stores hold its owner's data: emptied for that account, or merged with its cloud copy. */
export function adoptSyncMeta(meta: SyncMeta): void {
  writeSyncMeta(meta)
  ownerInThisTab = meta.ownerId
}

/**
 * A persisted store's `merge` for following other tabs. Two copies of one
 * account's data are merged, and so is this tab's data from before any
 * account once another tab names the first one, as that tab's own pull
 * merged its copy. Once another tab has handed this device from one account
 * to another (`claimDevice` there), this tab's copy is the previous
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
    const previous = ownerInThisTab
    ownerInThisTab = owner
    return previous === owner || previous === null ? merge(persisted, current) : replace(persisted, current)
  }
}

/** Calls `listener` with the new owner when another tab changes whose device this is. Returns the unsubscribe. */
export function onOwnerChange(listener: (owner: string | null) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEYS.SYNC_META) return
    const owner = parseSyncMeta(event.newValue)?.ownerId ?? null
    if ((parseSyncMeta(event.oldValue)?.ownerId ?? null) !== owner) listener(owner)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/** Records an unsynced local change for the account that owns this device's data, when the change was to that account's data. */
export function markSyncMetaDirty(storage: MetaStorage | null = browserStorage()): void {
  const meta = readSyncMeta(storage)
  if (meta && !meta.dirty && meta.ownerId === ownerInThisTab) writeSyncMeta({ ...meta, dirty: true }, storage)
}
