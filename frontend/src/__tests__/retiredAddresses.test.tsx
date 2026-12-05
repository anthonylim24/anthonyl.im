import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The real route table: a redirect route only wins if it outranks the trip
// routes beside it (`:tripId`, `:tripId/day/:dayId`, `:tripId/edit`).
async function settleAt(path: string) {
  vi.resetModules()
  vi.doMock('../lib/lazyRetry', async (original) => {
    const { lazy } = await import('react')
    const never = () => Object.assign(lazy(() => new Promise<never>(() => {})), { preload: () => {} })
    return { ...(await original<typeof import('../lib/lazyRetry')>()), lazyRetry: never }
  })
  window.history.replaceState(null, '', path)
  const { AppRoutes } = await import('../AppRoutes')
  render(<AppRoutes />)
  await act(async () => {})
  return `${window.location.pathname}${window.location.search}`
}

afterEach(() => {
  cleanup()
  vi.doUnmock('../lib/lazyRetry')
  window.history.replaceState(null, '', '/')
})

describe('retired Korea addresses', () => {
  it.each([
    '/korea',
    '/korea/',
    '/korea/places',
    '/korea/ingest',
    '/korea/day/day-3',
    '/Korea/day/day-3',
    '/trips/korea-2026',
    '/trips/korea-2026/',
    '/trips/korea-2026?ingest=1',
    '/trips/korea-2026/day/day-3',
    '/trips/korea-2026/anything/else',
  ])('%s lands on /trips', async (path) => {
    expect(await settleAt(path)).toBe('/trips')
  })

  it.each(['/trips/korea-2026-2', '/trips/korea-2027/day/day-1', '/trips/seoul-2026'])('%s stays a trip address', async (path) => {
    expect(await settleAt(path)).toBe(path)
  })
})
