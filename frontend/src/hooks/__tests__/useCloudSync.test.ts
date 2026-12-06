import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BREATH_PHASES, STORAGE_KEYS } from '@/lib/constants'
import { INITIAL_SYNC_STATE } from '@/lib/cloudSync/machine'
import { adoptSyncMeta, readSyncMeta, writeSyncMeta } from '@/lib/cloudSync/meta'
import { eraseAllData, useSyncStore } from '@/lib/cloudSync/store'
import { reportClientEvent } from '@/lib/telemetry'
import { completeSession } from '@/breathflow/session/completeSession'
import { totalXP, useGamificationStore } from '@/stores/gamificationStore'
import { getEmptyHistoryState, useHistoryStore, type CompletedSession } from '@/stores/historyStore'
import { getDefaultPracticeState, usePracticeStore } from '@/stores/practiceStore'
import { DEFAULT_SETTINGS_STATE, useSettingsStore } from '@/stores/settingsStore'

const clerkMock = vi.hoisted(() => ({
  auth: { isSignedIn: false },
  user: {
    user: null as null | {
      id: string
      primaryEmailAddress: { emailAddress: string } | null
      fullName: string | null
      imageUrl: string | null
    },
  },
  session: { session: null as null | { id: string } },
}))

const supabaseMock = vi.hoisted(() => ({ createClerkSupabaseClient: vi.fn() }))

vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => clerkMock.auth,
  useUser: () => clerkMock.user,
  useSession: () => clerkMock.session,
}))
vi.mock('@/lib/supabase', () => ({ createClerkSupabaseClient: supabaseMock.createClerkSupabaseClient }))
vi.mock('@/lib/telemetry', () => ({ reportClientEvent: vi.fn() }))

import { useCloudSync } from '../useCloudSync'

type Row = Record<string, unknown>

/** Supabase's default cap on the rows one request answers with. */
const MAX_ROWS = 1000

/**
 * An in-memory stand-in for the two tables, with the query shapes the sync
 * uses. `hold` makes the next request of a kind wait until released, to put
 * a change in the middle of a pull or push.
 */
function createCloud(initial: { state?: Row | null; sessions?: Row[] } = {}) {
  const tables = { state: initial.state ?? null, sessions: [...(initial.sessions ?? [])] }
  const fail = { pull: 0, push: 0 }
  const gates: Partial<Record<'pull' | 'push', () => void>> = {}
  const pending: Partial<Record<'pull' | 'push', Promise<void>>> = {}

  const pass = async (kind: 'pull' | 'push') => {
    if (pending[kind]) await pending[kind]
    if (fail[kind] > 0) {
      fail[kind]--
      return { data: null, error: new Error(`${kind} refused`) }
    }
    return null
  }

  const stateUpserts = vi.fn(async (row: Row) => {
    const refused = await pass('push')
    if (refused) return refused
    tables.state = { ...row }
    return { error: null }
  })
  const sessionUpserts = vi.fn(async (rows: Row[]) => {
    const refused = await pass('push')
    if (refused) return refused
    for (const row of rows) {
      tables.sessions = [...tables.sessions.filter((existing) => existing.id !== row.id), row]
    }
    return { error: null }
  })
  const sessionDeletes = vi.fn()

  /** Like PostgREST: newest first, and never more than the API's max rows in one answer. */
  const readSessions = () => {
    let from = 0
    let to = Infinity
    const query = {
      eq: () => query,
      order: () => query,
      range: (start: number, end: number) => {
        from = start
        to = end
        return query
      },
      then<T>(resolve: (value: { data: Row[] | null; error: unknown }) => T, reject: (reason: unknown) => T) {
        const sorted = [...tables.sessions].sort((a, b) => Date.parse(b.date as string) - Date.parse(a.date as string) || String(a.id).localeCompare(String(b.id)))
        return (async () => (await pass('pull')) ?? { data: sorted.slice(from, Math.min(to + 1, from + MAX_ROWS)), error: null })().then(resolve, reject)
      },
    }
    return query
  }

  const client = {
    from: vi.fn((table: string) => {
      if (table === 'profiles') return { upsert: vi.fn(async () => ({ error: null })) }
      if (table === 'user_state') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => (await pass('pull')) ?? { data: tables.state, error: null } }) }),
          upsert: stateUpserts,
        }
      }
      return {
        select: readSessions,
        upsert: sessionUpserts,
        delete: () => ({
          eq: () => ({
            lte: async (_column: string, upTo: string) => {
              sessionDeletes(upTo)
              tables.sessions = tables.sessions.filter((row) => Date.parse(row.date as string) > Date.parse(upTo))
              return { error: null }
            },
          }),
        }),
      }
    }),
  }

  return {
    client,
    tables,
    fail,
    stateUpserts,
    sessionUpserts,
    sessionDeletes,
    hold(kind: 'pull' | 'push') {
      pending[kind] = new Promise((resolve) => {
        gates[kind] = () => {
          delete pending[kind]
          resolve()
        }
      })
    },
    release(kind: 'pull' | 'push') {
      gates[kind]?.()
    },
  }
}

function session(id: string, date = '2026-05-01T12:00:00.000Z', extra: Partial<CompletedSession> = {}): CompletedSession {
  return { id, techniqueId: 'box_breathing', date, durationSeconds: 240, rounds: 4, holdTimes: [], maxHoldTime: 0, avgHoldTime: 0, ...extra }
}

function sessionRow(id: string, extra: Row = {}): Row {
  return {
    id, technique_id: 'box_breathing', date: '2026-04-20T12:00:00.000Z', duration_seconds: 240, rounds: 4,
    hold_times: [], custom_phase_durations: null, max_hold_time: 0, avg_hold_time: 0, mood_before: null, mood_after: null, ...extra,
  }
}

function signInAs(userId: string) {
  clerkMock.auth.isSignedIn = true
  clerkMock.user.user = { id: userId, primaryEmailAddress: { emailAddress: `${userId}@example.com` }, fullName: 'Breath', imageUrl: null }
  clerkMock.session.session = { id: `${userId}_session` }
}

function signOut() {
  clerkMock.auth.isSignedIn = false
  clerkMock.user.user = null
  clerkMock.session.session = null
}

/** Lets timers and the promises they start run, inside act so React sees the updates. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function resetStores() {
  useHistoryStore.setState(getEmptyHistoryState())
  useGamificationStore.setState({ sessionXp: {}, legacyXp: 0, earnedBadges: [], selectedTheme: 'default' })
  useSettingsStore.setState({ ...DEFAULT_SETTINGS_STATE })
  usePracticeStore.setState(getDefaultPracticeState())
}

const tag = () => useSyncStore.getState().state.tag

beforeEach(() => {
  vi.useFakeTimers()
  signOut()
  supabaseMock.createClerkSupabaseClient.mockReset()
  useSyncStore.setState({ state: INITIAL_SYNC_STATE, client: null })
  resetStores()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useCloudSync lifecycle', () => {
  it('never pushes before the pull has landed', async () => {
    const cloud = createCloud({ state: { xp: 900, earned_badges: ['streak_7'], settings: {} }, sessions: [sessionRow('cloud-1')] })
    cloud.hold('pull')
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(0)
    useHistoryStore.setState({ sessions: [session('local-1')] })
    await advance(10_000)

    expect(tag()).toBe('pulling')
    expect(cloud.stateUpserts).not.toHaveBeenCalled()
    expect(cloud.sessionUpserts).not.toHaveBeenCalled()

    cloud.release('pull')
    await advance(3_000)

    expect(cloud.tables.state).toMatchObject({ user_id: 'user_1', xp: 900, earned_badges: ['streak_7'] })
    expect(useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['local-1', 'cloud-1'])
    expect(tag()).toBe('ready')
  })

  it('a failed pull writes nothing, shows offline, and retries with backoff', async () => {
    const cloud = createCloud({ state: { xp: 900, settings: {} } })
    cloud.fail.pull = 2 // both halves of the first pull
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(100)
    expect(tag()).toBe('error')
    expect(cloud.stateUpserts).not.toHaveBeenCalled()

    await advance(5_000)
    expect(cloud.tables.state).toMatchObject({ xp: 900 })
    expect(totalXP(useGamificationStore.getState())).toBe(900)
  })

  it('retries at once when the browser comes back online', async () => {
    const cloud = createCloud({ state: { xp: 10, settings: {} } })
    cloud.fail.pull = 2
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(100)
    expect(tag()).toBe('error')

    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await advance(100)
    expect(totalXP(useGamificationStore.getState())).toBe(10)
  })

  it('a change made while a push is in flight is pushed next, not dropped', async () => {
    const cloud = createCloud()
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(100)
    cloud.hold('push')
    await advance(2_500) // the post-pull push starts and waits
    expect(useSyncStore.getState().state).toMatchObject({ tag: 'ready', pushing: true })

    useHistoryStore.getState().addSession({
      techniqueId: 'cyclic_sighing', date: '2026-05-02T08:00:00.000Z', durationSeconds: 300, rounds: 30,
      holdTimes: [], maxHoldTime: 0, avgHoldTime: 0,
    })
    cloud.release('push')
    await advance(5_000)

    expect(cloud.tables.sessions.map((row) => row.technique_id)).toEqual(['cyclic_sighing'])
    expect(useSyncStore.getState().state).toMatchObject({ tag: 'ready', dirty: false, pushing: false })
  })

  it('a failed push backs off and the change still arrives', async () => {
    const cloud = createCloud()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    useHistoryStore.setState({ sessions: [session('local-1')] })

    renderHook(() => useCloudSync())
    await advance(100)
    cloud.fail.push = 1
    await advance(2_100)
    expect(tag()).toBe('error')

    await advance(10_000)
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['local-1'])
    expect(tag()).toBe('ready')
  })
})

describe('useCloudSync merging', () => {
  it('a reload with default local settings keeps the synced ones (and keeps localStorage)', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    const cloud = createCloud({ state: { xp: 0, settings: { ...DEFAULT_SETTINGS_STATE, theme: 'dark', soundVolume: 0.8 } } })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem')

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark', soundVolume: 0.8 })
    expect(cloud.tables.state).toMatchObject({ settings: expect.objectContaining({ theme: 'dark', soundVolume: 0.8 }) })
    expect(removeItem).not.toHaveBeenCalled()
    expect(localStorage.getItem(STORAGE_KEYS.SETTINGS)).toContain('"dark"')
  })

  it('an upgrade keeps the XP an older version earned here and had not synced, on top of the cloud total', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 100, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 130 })
    const cloud = createCloud({ state: { xp: 150, settings: {} } })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(totalXP(useGamificationStore.getState())).toBe(180)
    expect(cloud.tables.state).toMatchObject({ xp: 180 })
    expect(readSyncMeta()).toMatchObject({ ownerId: 'user_1', xpBase: 180, dirty: false })
  })

  it('a push whose progress landed but whose answer was lost does not count its XP twice', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 100, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 150 })
    useHistoryStore.setState({ sessions: [session('earned-here')] })
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    cloud.sessionUpserts.mockImplementationOnce(async () => ({ data: null, error: new Error('connection reset') }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(2_100)
    expect(cloud.tables.state).toMatchObject({ xp: 150 })
    expect(tag()).toBe('error')

    await advance(10_000)
    expect(totalXP(useGamificationStore.getState())).toBe(150)
    expect(cloud.tables.state).toMatchObject({ xp: 150 })
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['earned-here'])
  })

  it("another account's data on this device is set aside, never merged into this account", async () => {
    writeSyncMeta({ ownerId: 'user_a', xpBase: 300, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useHistoryStore.setState({ sessions: [session('a-private')] })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 300, earnedBadges: ['first_session'] })
    const cloud = createCloud({ state: { xp: 20, settings: {} } })
    signInAs('user_b')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(useGamificationStore.getState()).toMatchObject({ legacyXp: 20, earnedBadges: [] })
    expect(cloud.tables.sessions).toEqual([])
    expect(cloud.tables.state).toMatchObject({ user_id: 'user_b', xp: 20 })
    expect(readSyncMeta()?.ownerId).toBe('user_b')
  })

  it("another account's data is gone the moment this one signs in, before the cloud answers", async () => {
    writeSyncMeta({ ownerId: 'user_a', xpBase: 300, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    useHistoryStore.setState({ sessions: [session('a-private')] })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 300, earnedBadges: ['first_session'] })
    const cloud = createCloud({ state: { xp: 20, settings: {} } })
    cloud.hold('pull')
    signInAs('user_b')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(1_000)

    expect(tag()).toBe('pulling')
    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(useGamificationStore.getState()).toMatchObject({ legacyXp: 0, earnedBadges: [] })
  })

  it('a session made while the first pull keeps failing survives the pull that lands', async () => {
    writeSyncMeta({ ownerId: 'user_a', xpBase: 300, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    useHistoryStore.setState({ sessions: [session('a-private')] })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 300 })
    const cloud = createCloud({ state: { xp: 20, settings: {} } })
    cloud.fail.pull = 4 // both halves of the first two pulls
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInAs('user_b')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(100)
    expect(tag()).toBe('error')
    act(() => {
      useHistoryStore.setState({ sessions: [session('b-made-offline'), ...useHistoryStore.getState().sessions] })
      useGamificationStore.getState().awardSessionXP('b-made-offline', 40)
    })
    await advance(30_000)

    expect(tag()).toBe('ready')
    expect(useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['b-made-offline'])
    expect(totalXP(useGamificationStore.getState())).toBe(60)
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['b-made-offline'])
    expect(cloud.tables.state).toMatchObject({ user_id: 'user_b', xp: 20, settings: expect.objectContaining({ sessionXp: { 'b-made-offline': 40 } }) })
  })

  it('signing out keeps the data usable offline and remembers whose it is', async () => {
    const cloud = createCloud({ sessions: [sessionRow('cloud-1')] })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    const { rerender } = renderHook(() => useCloudSync())
    await advance(3_000)
    signOut()
    rerender()
    await advance(100)

    expect(tag()).toBe('signedOut')
    expect(useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['cloud-1'])
    expect(readSyncMeta()?.ownerId).toBe('user_1')
  })

  it('anonymous local sessions are uploaded on the first sign-in, cadence included', async () => {
    const cloud = createCloud()
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    useHistoryStore.setState({
      sessions: [session('custom-session', '2026-05-01T12:00:00.000Z', {
        techniqueId: 'resonance_breathing',
        customPhaseDurations: { [BREATH_PHASES.INHALE]: 6, [BREATH_PHASES.EXHALE]: 5 },
      })],
    })

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(cloud.tables.sessions).toEqual([
      expect.objectContaining({ id: 'custom-session', custom_phase_durations: { [BREATH_PHASES.INHALE]: 6, [BREATH_PHASES.EXHALE]: 5 } }),
    ])
  })

  it('cloud rows are cleaned: custom cadence and mood kept, broken rows dropped', async () => {
    const cloud = createCloud({
      sessions: [
        sessionRow('good', { custom_phase_durations: { [BREATH_PHASES.INHALE]: 6 }, mood_before: 2, mood_after: 9 }),
        sessionRow('no-duration', { duration_seconds: null }),
        sessionRow('bad-technique', { technique_id: 'yoga' }),
      ],
    })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(100)

    const sessions = useHistoryStore.getState().sessions
    expect(sessions.map((s) => s.id)).toEqual(['good'])
    expect(sessions[0]).toMatchObject({ customPhaseDurations: { [BREATH_PHASES.INHALE]: 6 }, moodBefore: 2 })
    expect(sessions[0]).not.toHaveProperty('moodAfter')
    expect(Number.isNaN(sessions[0].durationSeconds)).toBe(false)
  })

  it('a history erase made here deletes the older cloud rows on the next push', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    const cloud = createCloud({ sessions: [sessionRow('old')] })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)
    expect(useHistoryStore.getState().sessions).toHaveLength(1)

    useHistoryStore.getState().clearHistory('2026-05-10T00:00:00.000Z')
    await advance(3_000)

    expect(cloud.sessionDeletes).toHaveBeenCalledWith('2026-05-10T00:00:00.000Z')
    expect(cloud.tables.sessions).toEqual([])
    expect(cloud.tables.state).toMatchObject({ settings: expect.objectContaining({ resetAt: '2026-05-10T00:00:00.000Z' }) })
  })

  it('Clear all data used signed out reaches the account whole at the next sign-in', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 5000, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 5000, earnedBadges: ['first_session', 'streak_7'] })
    useSettingsStore.setState({ theme: 'dark', updatedAt: 5 })
    const cloud = createCloud({
      state: { xp: 5000, earned_badges: ['first_session', 'streak_7'], settings: { ...DEFAULT_SETTINGS_STATE, theme: 'dark', updatedAt: 5 } },
      sessions: [sessionRow('old')],
    })
    await eraseAllData(new Date('2026-05-10T00:00:00.000Z'))
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(useGamificationStore.getState()).toMatchObject({ legacyXp: 0, earnedBadges: [] })
    expect(useSettingsStore.getState().theme).toBe('light')
    expect(cloud.tables.state).toMatchObject({ xp: 0, earned_badges: [], settings: expect.objectContaining({ theme: 'light' }) })
    expect(cloud.tables.sessions).toEqual([])
  })

  it('reads every session, past the rows one request can answer with', async () => {
    const start = Date.parse('2020-01-01T00:00:00.000Z')
    const rows = Array.from({ length: 2345 }, (_, i) => sessionRow(`cloud-${i}`, { date: new Date(start + i * 3_600_000).toISOString() }))
    const cloud = createCloud({ state: { xp: 0, settings: {} }, sessions: rows })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(useHistoryStore.getState().sessions).toHaveLength(2345)
    expect(cloud.sessionUpserts).toHaveBeenCalledTimes(1)
    expect(cloud.sessionUpserts.mock.calls[0][0]).toHaveLength(50)
  })

  it('a full storage costs only the copy on disk: a change made signed out still lands', async () => {
    adoptSyncMeta({ ownerId: 'user_1', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    renderHook(() => useCloudSync())
    await advance(0)
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })

    expect(() => useGamificationStore.setState({ sessionXp: {}, legacyXp: 40 })).not.toThrow()
    expect(totalXP(useGamificationStore.getState())).toBe(40)
    expect(reportClientEvent).toHaveBeenCalledWith('storage_write_failed', expect.stringContaining('QuotaExceededError'), { key: STORAGE_KEYS.SYNC_META })
  })
})

/** One device: what its localStorage holds and where its sync stands, so two can take turns in this one realm. */
interface Device {
  storage: [string, string][]
  sync: ReturnType<typeof useSyncStore.getState>['state']
}

function saveDevice(): Device {
  const storage: [string, string][] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    storage.push([key, localStorage.getItem(key)!])
  }
  return { storage, sync: useSyncStore.getState().state }
}

async function loadDevice(device: Device, { reload = false } = {}) {
  resetStores()
  localStorage.clear()
  for (const [key, value] of device.storage) localStorage.setItem(key, value)
  await Promise.all([useHistoryStore, useGamificationStore, useSettingsStore, usePracticeStore].map((store) => store.persist.rehydrate()))
  useSyncStore.setState({ state: reload ? INITIAL_SYNC_STATE : device.sync })
}

const FRESH_DEVICE: Device = { storage: [], sync: INITIAL_SYNC_STATE }

function finishSession(day: string) {
  return completeSession({ techniqueId: 'box_breathing', rounds: 4, holdTimes: [], now: new Date(`${day}T08:00:00.000Z`) }).xpEarned
}

/** Another tab's write as this one sees it: the value lands, then a `storage` event fires. */
function writeFromOtherTab(key: string, value: string) {
  const oldValue = localStorage.getItem(key)
  localStorage.setItem(key, value)
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: value }))
}

describe('useCloudSync across devices and tabs', () => {
  it('two devices that each finish a session before hearing of the other both keep both sessions\' XP', async () => {
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    // Both devices sync at 100 XP and stay open.
    let hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()
    let phone = saveDevice()
    await loadDevice(FRESH_DEVICE)
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()
    let laptop = saveDevice()

    await loadDevice(phone)
    hook = renderHook(() => useCloudSync())
    const earnedOnPhone = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()
    phone = saveDevice()

    await loadDevice(laptop)
    hook = renderHook(() => useCloudSync())
    const earnedOnLaptop = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()
    laptop = saveDevice()

    const expected = 100 + earnedOnPhone + earnedOnLaptop
    await loadDevice(phone, { reload: true })
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    expect(totalXP(useGamificationStore.getState())).toBe(expected)
    hook.unmount()

    await loadDevice(laptop, { reload: true })
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    expect(totalXP(useGamificationStore.getState())).toBe(expected)
    expect(Object.keys((cloud.tables.state?.settings as { sessionXp: object }).sessionXp)).toHaveLength(2)
    hook.unmount()
  })

  it('a row written by a version from before per-session XP adds its earnings once and keeps the XP each session earned', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 100, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ legacyXp: 100, sessionXp: { 'earned-here': 30 } })
    // That version read the `xp` column as its total, earned 20 and wrote back the row it knows, without `sessionXp`.
    const cloud = createCloud({ state: { xp: 120, settings: {} } })
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)

    renderHook(() => useCloudSync())
    await advance(3_000)

    expect(totalXP(useGamificationStore.getState())).toBe(150)
    expect(cloud.tables.state).toMatchObject({ xp: 120, settings: expect.objectContaining({ sessionXp: { 'earned-here': 30 } }) })
  })

  it("a tab from before per-session XP that hands the device on after a first sign-in leaves none of that account's session XP", async () => {
    useGamificationStore.setState({ legacyXp: 0, earnedBadges: ['first_session'], sessionXp: { 'anonymous-session': 30 } })
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    signInAs('user_a')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()

    // That tab signed in as user_b: it emptied the stores, named user_b, then pulled user_b's progress.
    localStorage.setItem(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_b', xpBase: 500, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null }))
    localStorage.setItem(STORAGE_KEYS.GAMIFICATION, JSON.stringify({ state: { xp: 500, earnedBadges: ['first_session'], selectedTheme: 'default' }, version: 1 }))
    await loadDevice(saveDevice(), { reload: true })

    expect(useGamificationStore.getState().legacyXp).toBe(500)
    expect(useGamificationStore.getState().sessionXp).toEqual({})
  })

  it("a tab whose device another tab hands to a different account keeps none of the first account's data", async () => {
    const cloudA = createCloud({ state: { xp: 0, settings: {} }, sessions: [sessionRow('a-private')] })
    const cloudB = createCloud({ state: { xp: 0, settings: {} } })
    signInAs('user_a')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloudA.client)
    const { rerender } = renderHook(() => useCloudSync())
    await advance(3_000)
    expect(useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['a-private'])
    cloudA.stateUpserts.mockClear()

    // The other tab signs in as user_b and claims the device, as `claimDevice` does there: the
    // emptied stores first, then the new owner, which may reach this tab only after it has re-read them.
    act(() => writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, JSON.stringify({ state: getEmptyHistoryState(), version: 1 })))
    await advance(0)
    act(() => writeFromOtherTab(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_b', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })))
    await advance(5_000)

    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(cloudA.stateUpserts).not.toHaveBeenCalled()
    expect(readSyncMeta()?.ownerId).toBe('user_b')

    // Clerk catches this tab up to user_b.
    signInAs('user_b')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloudB.client)
    rerender()
    await advance(5_000)

    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(cloudB.tables.sessions).toEqual([])
    expect(localStorage.getItem(STORAGE_KEYS.SESSION_HISTORY)).not.toContain('a-private')
  })

  it("a change made here after another tab names a new owner, but before this tab hears of it, does not adopt that owner's name for the first account's data", async () => {
    const cloudA = createCloud({ state: { xp: 0, settings: {} }, sessions: [sessionRow('a-private')] })
    signInAs('user_a')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloudA.client)
    renderHook(() => useCloudSync())
    await advance(3_000)

    // The other tab has written user_b as the owner; its storage event has not arrived yet.
    localStorage.setItem(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_b', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null }))
    act(() => useSettingsStore.getState().setTheme('dark'))
    act(() => writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, JSON.stringify({ state: getEmptyHistoryState(), version: 1 })))
    await advance(0)

    expect(useHistoryStore.getState().sessions).toEqual([])
  })

  it('a push held while another tab owned the device goes up once the device is this account\'s again', async () => {
    const cloudA = createCloud({ state: { xp: 0, settings: {} } })
    signInAs('user_a')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloudA.client)
    renderHook(() => useCloudSync())
    await advance(3_000)

    const metaFor = (ownerId: string) => JSON.stringify({ ownerId, xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    act(() => writeFromOtherTab(STORAGE_KEYS.SYNC_META, metaFor('user_b')))
    act(() => useSettingsStore.getState().setTheme('dark'))
    await advance(5_000)
    cloudA.stateUpserts.mockClear()

    act(() => writeFromOtherTab(STORAGE_KEYS.SYNC_META, metaFor('user_a')))
    act(() => useSettingsStore.getState().setTheme('light'))
    await advance(5_000)

    expect(cloudA.stateUpserts).toHaveBeenCalled()
    expect(cloudA.tables.state).toMatchObject({ user_id: 'user_a', settings: expect.objectContaining({ theme: 'light' }) })
  })

  it('a full storage that still names the previous account does not stop the new one syncing', async () => {
    writeSyncMeta({ ownerId: 'user_a', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    const cloudB = createCloud({ state: { xp: 0, settings: {} } })
    cloudB.hold('pull')
    signInAs('user_b')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloudB.client)
    renderHook(() => useCloudSync())
    await advance(100)

    act(() => {
      useHistoryStore.setState({ sessions: [session('b-before-pull')] })
    })
    cloudB.release('pull')
    await advance(3_000)

    expect(useHistoryStore.getState().sessions.map((s) => s.id)).toEqual(['b-before-pull'])
    expect(cloudB.tables.sessions.map((row) => row.id)).toEqual(['b-before-pull'])

    act(() => useSettingsStore.getState().setTheme('dark'))
    await advance(3_000)
    expect(cloudB.tables.state).toMatchObject({ user_id: 'user_b', settings: expect.objectContaining({ theme: 'dark' }) })
  })
})

describe('useCloudSync flushing', () => {
  async function readyWithPendingChange() {
    const cloud = createCloud()
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    cloud.stateUpserts.mockClear()
    useHistoryStore.setState({ sessions: [session('pending')] })
    await advance(0)
    expect(cloud.stateUpserts).not.toHaveBeenCalled()
    return { cloud, hook }
  }

  it('sends a pending change when the page is hidden', async () => {
    const { cloud, hook } = await readyWithPendingChange()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await advance(0)

    expect(cloud.stateUpserts).toHaveBeenCalled()
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['pending'])
    hook.unmount()
    visibility.mockRestore()
  })

  it('sends a pending change when the hook unmounts', async () => {
    const { cloud, hook } = await readyWithPendingChange()
    hook.unmount()
    await advance(0)
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['pending'])
  })
})
