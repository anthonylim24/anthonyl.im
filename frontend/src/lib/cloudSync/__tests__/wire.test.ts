import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import type { CompletedSession } from '@/stores/sessionRecord'
import { eraseCloud, pushCloud } from '../remote'
import { emptySnapshot } from '../snapshot'

/** What PostgREST receives: each request's method, path and query, and `Prefer` header. */
interface Sent {
  method: string
  url: string
  prefer: string | null
}

/** A real supabase-js client whose requests are recorded and answered in order, never sent. */
function recordingClient(answers: { status: number; body?: unknown }[]) {
  const sent: Sent[] = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    sent.push({ method: init?.method ?? 'GET', url: decodeURIComponent(url.pathname + url.search), prefer: new Headers(init?.headers).get('Prefer') })
    const answer = answers.shift() ?? { status: 204 }
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const client = createClient('https://project.supabase.test', 'test-anon', {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return { client, sent }
}

const RESET_AT = '2026-06-01T00:00:00.000Z'
const session: CompletedSession = {
  id: 's1', techniqueId: 'box_breathing', date: '2026-06-02T08:00:00.000Z', durationSeconds: 240, rounds: 4, holdTimes: [], maxHoldTime: 0, avgHoldTime: 0,
}

function pushRequest(version: number | null) {
  const snapshot = emptySnapshot(RESET_AT)
  snapshot.history.sessions = [session]
  snapshot.gamification.sessionXp = { s1: 30 }
  return { snapshot, sessions: [session], eraseSessionsUpTo: RESET_AT, legacyXpBase: 0, version }
}

describe('what a push sends', () => {
  it('the progress row only over the version it merged, then the erase, then the sessions', async () => {
    const { client, sent } = recordingClient([{ status: 200, body: [{ version: 4 }] }, { status: 204 }, { status: 201 }])

    await expect(pushCloud(client, 'u1', pushRequest(3))).resolves.toBe(4)

    expect(sent).toEqual([
      { method: 'PATCH', url: '/rest/v1/user_state?user_id=eq.u1&version=eq.3&select=version', prefer: 'return=representation' },
      { method: 'DELETE', url: `/rest/v1/sessions?user_id=eq.u1&date=lte.${RESET_AT}`, prefer: null },
      { method: 'POST', url: expect.stringMatching(/^\/rest\/v1\/sessions\?on_conflict=id&columns=.*"xp"/), prefer: 'resolution=merge-duplicates' },
    ])
  })

  it('stops after the progress row when it had moved on, writing nothing', async () => {
    const { client, sent } = recordingClient([{ status: 200, body: [] }])

    await expect(pushCloud(client, 'u1', pushRequest(3))).resolves.toBe('conflict')

    expect(sent.map(({ method }) => method)).toEqual(['PATCH'])
  })

  it('creates the progress row when there was none, and stops when another device created it first', async () => {
    const created = recordingClient([{ status: 201 }, { status: 204 }, { status: 201 }])
    await expect(pushCloud(created.client, 'u1', pushRequest(null))).resolves.toBe(1)
    expect(created.sent[0]).toEqual({ method: 'POST', url: '/rest/v1/user_state', prefer: null })

    const raced = recordingClient([{ status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "user_state_pkey"' } }])
    await expect(pushCloud(raced.client, 'u1', pushRequest(null))).resolves.toBe('conflict')
    expect(raced.sent).toHaveLength(1)
  })
})

describe('what Clear all data sends', () => {
  it('over a row another device wrote since: reads its version, writes over it, then deletes the rows', async () => {
    const { client, sent } = recordingClient([
      { status: 200, body: [] },
      { status: 200, body: { version: 9 } },
      { status: 200, body: [{ version: 10 }] },
      { status: 204 },
    ])

    await expect(eraseCloud(client, 'u1', RESET_AT, 3)).resolves.toEqual({ sessionsErased: true, version: 10 })

    expect(sent).toEqual([
      { method: 'PATCH', url: '/rest/v1/user_state?user_id=eq.u1&version=eq.3&select=version', prefer: 'return=representation' },
      { method: 'GET', url: '/rest/v1/user_state?select=version&user_id=eq.u1', prefer: null },
      { method: 'PATCH', url: '/rest/v1/user_state?user_id=eq.u1&version=eq.9&select=version', prefer: 'return=representation' },
      { method: 'DELETE', url: `/rest/v1/sessions?user_id=eq.u1&date=lte.${RESET_AT}`, prefer: null },
    ])
  })
})
