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
function createCloud(initial: { state?: Row | null; sessions?: Row[] } = {}, options = { xpColumn: true }) {
  const tables = { state: initial.state ? { version: 0, ...initial.state } as Row : null, sessions: [...(initial.sessions ?? [])] }
  const fail = { pull: 0, push: 0, delete: 0 }
  /** How many more reads of the progress row another device's write follows at once, moving its version on. */
  const interference = { reads: 0 }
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

  /** Every write of the progress row, whichever request carried it. */
  const stateWrites = vi.fn()
  /** A write without a version check, as builds before compare-and-set send: the stored version is left as it was. */
  const stateUpserts = async (row: Row) => {
    stateWrites(row)
    const refused = await pass('push')
    if (refused) return refused
    tables.state = { version: 0, ...tables.state, ...row }
    return { error: null }
  }
  /**
   * Like PostgREST's PATCH with `return=representation`: the rows every filter
   * matched, after the change; none is an empty array. The table holds only the
   * signed-in person's row, as row-level security shows it, so `user_id` always matches.
   */
  const stateUpdate = (row: Row) => {
    const filters: Row = {}
    const query = {
      eq: (column: string, value: unknown) => {
        filters[column] = value
        return query
      },
      select: async () => {
        stateWrites(row)
        const refused = await pass('push')
        if (refused) return refused
        const current = tables.state
        if (!current || Object.entries(filters).some(([column, value]) => column !== 'user_id' && current[column] !== value)) return { data: [], error: null }
        tables.state = { ...current, ...row }
        return { data: [{ version: tables.state.version }], error: null }
      },
    }
    return query
  }
  const stateInsert = async (row: Row) => {
    stateWrites(row)
    const refused = await pass('push')
    if (refused) return refused
    if (tables.state) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "user_state_pkey"' } }
    tables.state = { version: 0, ...row }
    return { data: null, error: null }
  }
  const readState = async () => {
    const refused = await pass('pull')
    if (refused) return refused
    const data = tables.state
    if (interference.reads > 0 && tables.state) {
      interference.reads--
      tables.state = { ...tables.state, version: (tables.state.version as number) + 1 }
    }
    return { data, error: null }
  }
  /**
   * Like PostgREST's merge-duplicates upsert from supabase-js: the batch's
   * columns are the union of its rows' keys, a row missing one of them sends
   * null, and a column no row names is left as it was.
   */
  const sessionUpserts = vi.fn(async (rows: Row[]) => {
    const refused = await pass('push')
    if (refused) return refused
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    if (!options.xpColumn && columns.includes('xp')) {
      return { data: null, error: { code: 'PGRST204', message: "Could not find the 'xp' column of 'sessions' in the schema cache" } }
    }
    if (rows.some((row) => row.xp != null && !Number.isInteger(row.xp))) {
      return { data: null, error: { code: '22P02', message: 'invalid input syntax for type integer' } }
    }
    for (const row of rows) {
      const sent = Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))
      const existing = tables.sessions.find((candidate) => candidate.id === row.id)
      tables.sessions = [...tables.sessions.filter((candidate) => candidate !== existing), { ...existing, ...sent }]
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
          select: () => ({ eq: () => ({ maybeSingle: readState }) }),
          upsert: stateUpserts,
          update: stateUpdate,
          insert: stateInsert,
        }
      }
      return {
        select: readSessions,
        upsert: sessionUpserts,
        delete: () => ({
          eq: () => ({
            lte: async (_column: string, upTo: string) => {
              sessionDeletes(upTo)
              if (fail.delete > 0) {
                fail.delete--
                return { error: new Error('delete refused') }
              }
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
    options,
    interference,
    stateWrites,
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
    expect(cloud.stateWrites).not.toHaveBeenCalled()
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
    expect(cloud.stateWrites).not.toHaveBeenCalled()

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
    expect(useSettingsStore.getState().theme).toBe(DEFAULT_SETTINGS_STATE.theme)
    expect(cloud.tables.state).toMatchObject({ xp: 0, earned_badges: [], settings: expect.objectContaining({ theme: DEFAULT_SETTINGS_STATE.theme }) })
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
    cloudA.stateWrites.mockClear()

    // The other tab signs in as user_b and claims the device, as `claimDevice` does there: the
    // emptied stores first, then the new owner, which may reach this tab only after it has re-read them.
    act(() => writeFromOtherTab(STORAGE_KEYS.SESSION_HISTORY, JSON.stringify({ state: getEmptyHistoryState(), version: 1 })))
    await advance(0)
    act(() => writeFromOtherTab(STORAGE_KEYS.SYNC_META, JSON.stringify({ ownerId: 'user_b', xpBase: 0, pushingXp: null, dirty: false, pushedResetAt: null, erasedAt: null })))
    await advance(5_000)

    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(cloudA.stateWrites).not.toHaveBeenCalled()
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
    cloudA.stateWrites.mockClear()

    act(() => writeFromOtherTab(STORAGE_KEYS.SYNC_META, metaFor('user_a')))
    act(() => useSettingsStore.getState().setTheme('light'))
    await advance(5_000)

    expect(cloudA.stateWrites).toHaveBeenCalled()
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

/** The total a device that has never synced sees on its first sign-in, once the devices that earned it are gone. */
async function totalOnNewDevice() {
  await loadDevice(FRESH_DEVICE)
  const hook = renderHook(() => useCloudSync())
  await advance(3_000)
  hook.unmount()
  return totalXP(useGamificationStore.getState())
}

function signInTo(cloud: ReturnType<typeof createCloud>) {
  signInAs('user_1')
  supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
}

/** A device that syncs once and stays open, so what it pushes later is against the cloud copy it saw then. */
async function deviceThatSynced() {
  await loadDevice(FRESH_DEVICE)
  const hook = renderHook(() => useCloudSync())
  await advance(3_000)
  hook.unmount()
  return saveDevice()
}

describe('useCloudSync progress row written only over the copy it merged', () => {
  it('a device that never heard of a session Clear history removed elsewhere keeps that session\'s XP when it pushes', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    signInTo(cloud)
    const laptop = await deviceThatSynced()

    await loadDevice(FRESH_DEVICE)
    let hook = renderHook(() => useCloudSync())
    await advance(3_000)
    const earnedOnPhone = finishSession('2026-05-04')
    await advance(3_000)
    act(() => useHistoryStore.getState().clearHistory('2026-05-10T00:00:00.000Z'))
    await advance(3_000)
    hook.unmount()
    expect(cloud.tables.sessions).toEqual([])

    await loadDevice(laptop)
    hook = renderHook(() => useCloudSync())
    const earnedOnLaptop = finishSession('2026-05-12')
    await advance(10_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(earnedOnPhone + earnedOnLaptop)
  })

  it('legacy XP another device added after this one pulled is added to, not written over', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 100, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 130 })
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(100)

    // Another device merged 50 XP an older version earned there, and its write landed first.
    cloud.tables.state = { ...cloud.tables.state, xp: 150, version: (cloud.tables.state?.version as number) + 1 }
    await advance(10_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(180)
  })

  it('legacy XP another device added is not taken for this push landing when the totals happen to match', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 100, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useGamificationStore.setState({ sessionXp: {}, legacyXp: 130 })
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(100)

    // Another device merged 30 XP an older version earned there: the same total this one is about to send.
    cloud.tables.state = { ...cloud.tables.state, xp: 130, version: (cloud.tables.state?.version as number) + 1 }
    await advance(10_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(160)
  })

  it('a device open since before Clear all data elsewhere leaves the erase standing, and writes no session rows', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    signInTo(cloud)
    const phone = await deviceThatSynced()

    // The laptop writes last, so it holds the version the erase finds.
    await loadDevice(FRESH_DEVICE)
    let hook = renderHook(() => useCloudSync())
    await advance(3_000)
    expect(finishSession('2026-05-04')).toBeGreaterThan(0)
    await advance(3_000)
    hook.unmount()
    const laptop = saveDevice()

    await loadDevice(phone)
    hook = renderHook(() => useCloudSync())
    await act(() => eraseAllData(new Date('2026-06-01T00:00:00.000Z')))
    // The push that follows the erase never lands, so the erase's own write is all that guards it.
    cloud.fail.push = Infinity
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hook.unmount()
    await advance(0)
    cloud.fail.push = 0
    expect(cloud.tables.sessions).toEqual([])
    cloud.sessionUpserts.mockClear()

    await loadDevice(laptop)
    hook = renderHook(() => useCloudSync())
    act(() => useSettingsStore.getState().setTheme('dark'))
    await advance(10_000)
    hook.unmount()

    expect(cloud.sessionUpserts).not.toHaveBeenCalled()
    expect(cloud.tables.sessions).toEqual([])
    expect(cloud.tables.state).toMatchObject({ settings: expect.objectContaining({ resetAt: '2026-06-01T00:00:00.000Z' }) })
    expect(await totalOnNewDevice()).toBe(0)
  })

  it('two devices that push over the same copy both land their changes', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    signInTo(cloud)
    const phone = await deviceThatSynced()
    const laptop = await deviceThatSynced()

    await loadDevice(phone)
    let hook = renderHook(() => useCloudSync())
    act(() => useSettingsStore.getState().setTheme('dark'))
    await advance(3_000)
    hook.unmount()

    await loadDevice(laptop)
    hook = renderHook(() => useCloudSync())
    act(() => usePracticeStore.getState().setDailyGoalMinutes(15))
    await advance(10_000)
    hook.unmount()

    await loadDevice(FRESH_DEVICE)
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()
    expect(useSettingsStore.getState().theme).toBe('dark')
    expect(usePracticeStore.getState().dailyGoalMinutes).toBe(15)
  })

  it('two devices that each find no progress row both land their changes', async () => {
    const cloud = createCloud()
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(100)
    act(() => usePracticeStore.getState().setDailyGoalMinutes(15))

    // The other device's first write lands before this one's.
    cloud.tables.state = { user_id: 'user_1', version: 0, xp: 0, settings: { ...DEFAULT_SETTINGS_STATE, theme: 'dark', updatedAt: 5 } }
    await advance(10_000)
    hook.unmount()

    await loadDevice(FRESH_DEVICE)
    const fresh = renderHook(() => useCloudSync())
    await advance(3_000)
    fresh.unmount()
    expect(useSettingsStore.getState().theme).toBe('dark')
    expect(usePracticeStore.getState().dailyGoalMinutes).toBe(15)
  })

  it('a row that keeps moving under it is retried a bounded number of times, then waits offline and lands later', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    cloud.interference.reads = Infinity
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    for (let second = 0; second < 60 && tag() !== 'error'; second++) await advance(1_000)

    expect(tag()).toBe('error')
    const tries = cloud.stateWrites.mock.calls.length
    expect(tries).toBeGreaterThan(1)
    expect(tries).toBeLessThanOrEqual(4)

    cloud.interference.reads = 0
    act(() => useSettingsStore.getState().setTheme('dark'))
    await advance(70_000)
    hook.unmount()
    expect(tag()).toBe('ready')
    expect(cloud.tables.state).toMatchObject({ settings: expect.objectContaining({ theme: 'dark' }) })
  })
})

describe('useCloudSync XP on session rows', () => {
  it('a device that pushes over another\'s progress row loses none of its XP, though that device never syncs again', async () => {
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    let hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()
    const phone = saveDevice()
    await loadDevice(FRESH_DEVICE)
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()
    const laptop = saveDevice()

    await loadDevice(phone)
    hook = renderHook(() => useCloudSync())
    const earnedOnPhone = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()

    await loadDevice(laptop)
    hook = renderHook(() => useCloudSync())
    const earnedOnLaptop = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(100 + earnedOnPhone + earnedOnLaptop)
  })

  it('a tab from before per-session XP that rewrites the progress row loses no session XP, and what it earns counts once', async () => {
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()

    // That version earned 20 for its own session, added them to `xp`, and wrote back the rows it knows, all without XP.
    const resent = cloud.tables.sessions.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'xp')))
    await cloud.sessionUpserts([...resent, sessionRow('old-version-session', { date: '2026-05-05T08:00:00.000Z' })])
    cloud.tables.state = { ...cloud.tables.state, xp: 120, settings: {} }

    expect(await totalOnNewDevice()).toBe(120 + earned)
  })

  it('what a tab from before per-session XP adds to the progress row survives a push from a device that had not heard of it', async () => {
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)

    cloud.tables.state = { ...cloud.tables.state, xp: 120, settings: {} }
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(120 + earned)
  })

  it('Clear history keeps the XP of the sessions it removes', async () => {
    const cloud = createCloud({ state: { xp: 100, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    act(() => useHistoryStore.getState().clearHistory('2026-05-10T00:00:00.000Z'))
    await advance(3_000)
    hook.unmount()
    expect(cloud.tables.sessions).toEqual([])

    expect(await totalOnNewDevice()).toBe(100 + earned)
  })

  it('a resent session this device holds no XP for never blanks the XP another device put on its row', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} }, sessions: [sessionRow('earned-elsewhere')] })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)

    // Another device holds that session's XP and puts it on the row after this one pulled.
    cloud.tables.sessions = cloud.tables.sessions.map((row) => ({ ...row, xp: 40 }))
    cloud.tables.state = { ...cloud.tables.state, settings: { sessionXp: { 'earned-elsewhere': 40 } } }
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()

    expect(await totalOnNewDevice()).toBe(40 + earned)
  })

  it('XP kept only in the progress row moves onto every session row, older than the resent ones too', async () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z')
    const rows = Array.from({ length: 60 }, (_, i) => sessionRow(`s-${i}`, { date: new Date(start + i * 86_400_000).toISOString() }))
    const cloud = createCloud({ state: { xp: 0, settings: { sessionXp: Object.fromEntries(rows.map((row) => [row.id, 10])) } }, sessions: rows })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()

    cloud.tables.state = { ...cloud.tables.state, settings: {} }

    expect(await totalOnNewDevice()).toBe(600)
  })

  it('a session XP amount the column cannot hold still syncs, and stops nothing else', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 0, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useHistoryStore.setState({ sessions: [session('imported', '2026-05-02T12:00:00.000Z'), session('earned', '2026-05-01T12:00:00.000Z')] })
    useGamificationStore.setState({ sessionXp: { imported: 12.5, earned: 30 }, earnedBadges: ['first_session'] })
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()

    expect(tag()).toBe('ready')
    expect(await totalOnNewDevice()).toBe(42.5)
  })

  it('Clear all data clears session XP even when the session rows outlive it', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: { sessionXp: { kept: 30 } } }, sessions: [sessionRow('kept', { xp: 30 })] })
    cloud.fail.delete = Infinity
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    expect(totalXP(useGamificationStore.getState())).toBe(30)

    await act(() => eraseAllData(new Date('2026-06-01T00:00:00.000Z')))
    hook.unmount()
    expect(cloud.tables.sessions.map((row) => row.id)).toEqual(['kept'])

    expect(await totalOnNewDevice()).toBe(0)
  })

  it('a device that still holds a session Clear all data erased elsewhere brings back neither it nor its XP, though its row outlived the erase', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } })
    cloud.fail.delete = Infinity
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInTo(cloud)
    let hook = renderHook(() => useCloudSync())
    await advance(3_000)
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    hook.unmount()
    expect(earned).toBeGreaterThan(0)
    const laptop = saveDevice()

    await loadDevice(FRESH_DEVICE)
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    await act(() => eraseAllData(new Date('2026-06-01T00:00:00.000Z')))
    hook.unmount()
    expect(cloud.tables.sessions).toHaveLength(1)

    await loadDevice(laptop, { reload: true })
    hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()

    expect(useHistoryStore.getState().sessions).toEqual([])
    expect(totalXP(useGamificationStore.getState())).toBe(0)
    expect(await totalOnNewDevice()).toBe(0)
  })

  it('a session finished after another device cleared all data, before this one heard of it, keeps its XP', async () => {
    writeSyncMeta({ ownerId: 'user_1', xpBase: 500, pushingXp: null, dirty: true, pushedResetAt: null, erasedAt: null })
    useHistoryStore.setState({ sessions: [session('after-erase', '2026-05-12T08:00:00.000Z')] })
    useGamificationStore.setState({ legacyXp: 500, sessionXp: { 'after-erase': 45 }, earnedBadges: ['first_session'] })
    const cloud = createCloud({ state: { xp: 0, settings: { resetAt: '2026-05-10T00:00:00.000Z' } } })
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    hook.unmount()

    expect(totalXP(useGamificationStore.getState())).toBe(45)
    expect(await totalOnNewDevice()).toBe(45)
  })

  it('without the column (migration not applied) nothing is lost: the push retries and lands once it exists', async () => {
    const cloud = createCloud({ state: { xp: 0, settings: {} } }, { xpColumn: false })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signInTo(cloud)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    const earned = finishSession('2026-05-04')
    await advance(3_000)
    expect(tag()).toBe('error')
    expect(totalXP(useGamificationStore.getState())).toBe(earned)

    cloud.options.xpColumn = true
    await advance(10_000)
    hook.unmount()
    expect(tag()).toBe('ready')
    cloud.tables.state = { ...cloud.tables.state, settings: {} }
    expect(await totalOnNewDevice()).toBe(earned)
  })
})

describe('useCloudSync flushing', () => {
  async function readyWithPendingChange() {
    const cloud = createCloud()
    signInAs('user_1')
    supabaseMock.createClerkSupabaseClient.mockReturnValue(cloud.client)
    const hook = renderHook(() => useCloudSync())
    await advance(3_000)
    cloud.stateWrites.mockClear()
    useHistoryStore.setState({ sessions: [session('pending')] })
    await advance(0)
    expect(cloud.stateWrites).not.toHaveBeenCalled()
    return { cloud, hook }
  }

  it('sends a pending change when the page is hidden', async () => {
    const { cloud, hook } = await readyWithPendingChange()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await advance(0)

    expect(cloud.stateWrites).toHaveBeenCalled()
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
