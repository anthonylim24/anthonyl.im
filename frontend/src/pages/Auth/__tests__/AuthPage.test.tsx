import { act, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearBoot, paintBoot } from '@/test/bootPage'

const clerk = vi.hoisted(() => ({ isLoaded: false }))

vi.mock('@/lib/clerk', () => ({ CLERK_ENABLED: true, CLERK_PROXY_URL: undefined, CLERK_PUBLISHABLE_KEY: 'pk_test' }))
vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({ isLoaded: clerk.isLoaded }),
  SignIn: () => (clerk.isLoaded ? <form aria-label="Sign in" /> : null),
  SignUp: () => (clerk.isLoaded ? <form aria-label="Sign up" /> : null),
}))

import { AuthPage } from '../AuthPage'
import { STALL_AFTER_MS } from '@/lib/authStall'
import { resetClientEvents } from '@/lib/telemetry'

// The telemetry sender and the stall watcher are lazy chunks: load them before fake timers start.
beforeAll(async () => {
  await import('@/lib/telemetrySend')
  await import('../StallWatch')
})

const page = () => (
  <MemoryRouter initialEntries={['/sign-in']}>
    <AuthPage mode="sign-in" />
  </MemoryRouter>
)

afterEach(() => {
  clerk.isLoaded = false
  clearBoot()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  resetClientEvents()
})

describe('the sign-in page', () => {
  it('keeps the boot screen up, at its sign-in step, until Clerk can draw the form', async () => {
    const boot = paintBoot('/sign-in')
    const view = render(page())
    expect(boot).toHaveAttribute('data-step', 'auth')
    expect(boot).toHaveAttribute('data-state', 'showing')

    clerk.isLoaded = true
    view.rerender(page())
    await act(async () => {})
    expect(view.getByRole('form', { name: 'Sign in' })).toBeInTheDocument()
    expect(boot).toHaveAttribute('data-state', 'leaving')
  })

  // A network that blocks the sign-in service is the case docs/observability.md
  // names: the page must say so to the server log, as Trips' gate does.
  it('reports a sign-in that never loads, with what is in the way', async () => {
    vi.useFakeTimers()
    const sent: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/telemetry')) sent.push(String(init?.body))
        return new Response('{}', { status: 200 })
      }),
    )
    paintBoot('/sign-in')
    render(page())

    await act(() => vi.advanceTimersByTimeAsync(STALL_AFTER_MS + 50))

    const report = sent.map((body) => JSON.parse(body)).find((event) => event.kind === 'auth_stalled')
    expect(report?.detail).toMatchObject({ cause: 'auth' })
  })
})
