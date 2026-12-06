import { useEffect, useEffectEvent, useRef } from 'react'
import { useAuth, useSession, useUser } from '@clerk/clerk-react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClerkSupabaseClient } from '@/lib/supabase'
import { reportClientEvent } from '@/lib/telemetry'
import { mergeSnapshots } from '@/lib/cloudSync/merge'
import { adoptSyncMeta, agreedXp, isDisplaced, markSyncMetaDirty, onOwnerChange, readSyncMeta, writeSyncMeta } from '@/lib/cloudSync/meta'
import { markPushed, pullCloud, pushCloud, sessionsToPush, upsertProfile, type CloudRows } from '@/lib/cloudSync/remote'
import { applySnapshot, readLocalSnapshot, resetLocalStores, subscribeToStores } from '@/lib/cloudSync/snapshot'
import { dispatchSync, setSyncClient, useSyncStore } from '@/lib/cloudSync/store'

/** A burst of changes (a finished session writes three stores) goes up as one push. */
const PUSH_DELAY_MS = 2000

function isStill(userId: string, seq: number): boolean {
  const state = useSyncStore.getState().state
  return state.tag !== 'signedOut' && state.userId === userId && state.seq === seq
}

function report(step: 'pull' | 'push', error: unknown) {
  console.error(`[CloudSync] ${step} failed:`, error)
  reportClientEvent('cloud_sync', `${step} failed`, { message: error instanceof Error ? error.message : String(error) })
}

/**
 * This device's data belongs to another account: set it aside before this one
 * sees any of it, and before anything it does here is recorded, so a pull that
 * lands later has nothing of the other account's to clear.
 */
function claimDevice(userId: string) {
  const meta = readSyncMeta()
  if (!meta || meta.ownerId === userId) return
  resetLocalStores(null)
  adoptSyncMeta({ ownerId: userId, xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
}

/**
 * Pulls the cloud copy and merges it into the stores. Runs once per `seq`.
 * The local copy is read after the network answers and written back in the
 * same tick, so a change made while the request was out is merged, not lost.
 */
async function pull(client: SupabaseClient, userId: string, seq: number): Promise<CloudRows | null> {
  try {
    const cloud = await pullCloud(client, userId)
    if (!isStill(userId, seq)) return null

    // Claimed at sign-in; again here in case another tab has claimed it since.
    claimDevice(userId)
    const meta = readSyncMeta()
    const own = meta !== null && meta.ownerId === userId
    const merged = mergeSnapshots(readLocalSnapshot(), cloud.snapshot, {
      legacyXpBase: meta === null ? null : own ? agreedXp(meta, cloud.snapshot.gamification.legacyXp) : 0,
      prefer: own && meta.dirty ? 'local' : 'cloud',
      localIsOwn: own,
      erasedAt: own ? meta.erasedAt : null,
    })
    // Named first, so what the stores write is stamped with this account (`StoredSessionXp`).
    adoptSyncMeta({
      ownerId: userId,
      xpBase: cloud.snapshot.gamification.legacyXp,
      pushingXp: null,
      dirty: true,
      pushedResetAt: cloud.snapshot.history.resetAt,
      // Kept until a push has carried the erase up, in case this one fails.
      erasedAt: own ? meta.erasedAt : null,
    })
    applySnapshot(merged)
    dispatchSync({ type: 'PULL_OK', seq, version: cloud.version })
    return cloud.rows
  } catch (error) {
    report('pull', error)
    if (isStill(userId, seq)) dispatchSync({ type: 'PULL_FAIL', seq, now: Date.now() })
    return null
  }
}

async function push(client: SupabaseClient, userId: string, seq: number, cloudRows: CloudRows): Promise<void> {
  const before = useSyncStore.getState().state
  // Left dirty, so it shows unsynced until this tab signs in as the device's owner, or the device is this account's again (`OWNER_RETURNED`).
  if (before.tag !== 'ready' || !before.dirty || before.pushing || isDisplaced(userId)) return
  dispatchSync({ type: 'PUSH_START' })

  const snapshot = readLocalSnapshot()
  const meta = readSyncMeta()
  const resetAt = snapshot.history.resetAt
  const sessions = sessionsToPush(snapshot, cloudRows)
  try {
    if (meta?.ownerId === userId) writeSyncMeta({ ...meta, pushingXp: snapshot.gamification.legacyXp })
    const version = await pushCloud(client, userId, {
      snapshot,
      sessions,
      eraseSessionsUpTo: resetAt !== null && resetAt !== meta?.pushedResetAt ? resetAt : null,
      legacyXpBase: meta?.ownerId === userId ? meta.xpBase : null,
      version: before.version,
    })
    if (!isStill(userId, seq)) return
    if (version === 'conflict') {
      // Nothing landed, so the cloud's legacy XP is never this push's even when it happens to match.
      const current = readSyncMeta()
      if (current?.ownerId === userId) writeSyncMeta({ ...current, pushingXp: null })
      dispatchSync({ type: 'PUSH_CONFLICT', now: Date.now() })
      return
    }
    markPushed(cloudRows, sessions, snapshot.gamification.sessionXp)
    const after = dispatchSync({ type: 'PUSH_OK', version })
    if (isDisplaced(userId)) return
    writeSyncMeta({
      ownerId: userId,
      xpBase: snapshot.gamification.legacyXp,
      pushingXp: null,
      dirty: after.tag === 'ready' && after.dirty,
      pushedResetAt: resetAt,
      erasedAt: null,
    })
  } catch (error) {
    report('push', error)
    if (isStill(userId, seq)) dispatchSync({ type: 'PUSH_FAIL', now: Date.now() })
  }
}

/**
 * Keeps the BreathFlow stores and the signed-in person's cloud copy in step.
 * The lifecycle is `lib/cloudSync/machine.ts`; this hook only feeds it events
 * and performs the pull or push its state calls for. localStorage stays the
 * offline cache throughout: nothing here deletes it.
 */
export function useCloudSync() {
  const { isSignedIn } = useAuth()
  const { user } = useUser()
  const { session } = useSession()
  const sync = useSyncStore((store) => store.state)
  const client = useSyncStore((store) => store.client)
  const cloudRowsRef = useRef<CloudRows>({ ids: new Set(), idsWithXp: new Set() })
  const pulledSeqRef = useRef(-1)

  useEffect(() => {
    setSyncClient(session ? createClerkSupabaseClient(session) : null)
  }, [session])

  // Without a client (Supabase not configured) there is nothing to sync with.
  const userId = isSignedIn && user && client ? user.id : null
  useEffect(() => {
    if (userId) claimDevice(userId)
    dispatchSync(userId ? { type: 'SIGNED_IN', userId } : { type: 'SIGNED_OUT' })
  }, [userId])

  useEffect(() => {
    if (!userId) return
    return onOwnerChange((owner) => {
      if (owner === userId) dispatchSync({ type: 'OWNER_RETURNED' })
    })
  }, [userId])

  const saveProfile = useEffectEvent(() => {
    if (!client || !user) return
    upsertProfile(client, {
      id: user.id,
      email: user.primaryEmailAddress?.emailAddress ?? null,
      name: user.fullName ?? null,
      avatarUrl: user.imageUrl ?? null,
    }).catch((error: unknown) => console.error('[CloudSync] Failed to save profile:', error))
  })
  useEffect(() => {
    if (userId) saveProfile()
  }, [userId])

  // Pull when the machine asks for one.
  useEffect(() => {
    if (sync.tag !== 'pulling' || !client || pulledSeqRef.current === sync.seq) return
    pulledSeqRef.current = sync.seq
    void pull(client, sync.userId, sync.seq).then((rows) => {
      if (rows) cloudRowsRef.current = rows
    })
  }, [sync, client])

  const pushNow = useEffectEvent(() => {
    const state = useSyncStore.getState().state
    if (state.tag !== 'ready' || !state.dirty || state.pushing || !client) return
    void push(client, state.userId, state.seq, cloudRowsRef.current)
  })

  // Push once the stores have unsynced changes and nothing else is in flight.
  useEffect(() => {
    if (sync.tag !== 'ready' || !sync.dirty || sync.pushing) return
    const timer = setTimeout(() => pushNow(), PUSH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [sync])

  // Retry after the backoff, or as soon as the browser is back online.
  useEffect(() => {
    if (sync.tag !== 'error') return
    const timer = setTimeout(() => dispatchSync({ type: 'RETRY', now: Date.now() }), Math.max(0, sync.retryAt - Date.now()))
    return () => clearTimeout(timer)
  }, [sync])

  useEffect(() => {
    const online = () => dispatchSync({ type: 'ONLINE' })
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [])

  // Every store change is a local change. Signed out, it is still remembered
  // as unsynced for the account that owns this device's data.
  useEffect(() => subscribeToStores(() => {
    markSyncMetaDirty()
    dispatchSync({ type: 'LOCAL_CHANGE' })
  }), [])

  // Leaving the page (or this hook unmounting) sends what is waiting rather than dropping it.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') pushNow()
    }
    const onPageHide = () => pushNow()
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onHidden)
      pushNow()
    }
  }, [])
}
