import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The real route table, with every page's code failing to render: what a
// visitor reads is the route's own recovery copy.
async function crashAt(path: string) {
  vi.resetModules()
  vi.doMock('../lib/lazyRetry', async (original) => {
    const Crash = (): null => {
      throw new Error('kaboom')
    }
    const crashing = () => Object.assign(Crash, { preload: () => {}, prime: () => Promise.resolve() })
    return { ...(await original<typeof import('../lib/lazyRetry')>()), lazyRetry: crashing }
  })
  window.history.replaceState(null, '', path)
  const { AppRoutes } = await import('../AppRoutes')
  render(<AppRoutes />)
  await act(async () => {})
}

afterEach(() => {
  cleanup()
  vi.doUnmock('../lib/lazyRetry')
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('a route that fails to render', () => {
  it('on /lab, says the lab did not load (not the chat)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await crashAt('/lab')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The lab did not load.')
  })

  it('on /littlebite, says Little Bite did not load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await crashAt('/littlebite')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Little Bite did not load.')
  })

  it('on /, still says the chat did not load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await crashAt('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The chat did not load.')
  })
})
