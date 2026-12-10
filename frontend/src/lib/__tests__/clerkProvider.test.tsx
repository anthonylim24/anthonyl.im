import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  cleanup()
  vi.resetModules()
  vi.doUnmock('@/lib/clerk')
  vi.doUnmock('@clerk/clerk-react')
  vi.doUnmock('@/lib/analytics')
})

describe('ClerkShell', () => {
  it('wraps its pages in ClerkProvider with the site\'s sign-in settings', async () => {
    vi.doMock('@/lib/clerk', () => ({
      CLERK_ENABLED: true,
      CLERK_PUBLISHABLE_KEY: 'pk_test_123',
      CLERK_PROXY_URL: 'https://anthonyl.im/__clerk',
    }))
    vi.doMock('@clerk/clerk-react', () => ({
      ClerkProvider: ({
        afterSignOutUrl,
        children,
        proxyUrl,
        publishableKey,
        signInUrl,
      }: {
        afterSignOutUrl: string
        children: ReactNode
        proxyUrl?: string
        publishableKey: string
        signInUrl?: string
      }) => (
        <div
          data-testid="clerk-provider"
          data-after-sign-out-url={afterSignOutUrl}
          data-proxy-url={proxyUrl}
          data-sign-in-url={signInUrl}
          data-publishable-key={publishableKey}
        >
          {children}
        </div>
      ),
      useAuth: () => ({ isLoaded: false, userId: null }),
    }))

    const { ClerkShell } = await import('../clerkProvider')
    render(
      <ClerkShell>
        <main>BreathFlow</main>
      </ClerkShell>,
    )

    const provider = screen.getByTestId('clerk-provider')
    expect(provider).toHaveAttribute('data-after-sign-out-url', '/breathwork')
    expect(provider).toHaveAttribute('data-publishable-key', 'pk_test_123')
    expect(provider).toHaveAttribute('data-proxy-url', 'https://anthonyl.im/__clerk')
    expect(provider).toHaveAttribute('data-sign-in-url', '/sign-in')
    expect(screen.getByText('BreathFlow')).toBeInTheDocument()
  })

  it('ties analytics to the signed-in user once Clerk has loaded, and forgets them after sign-out', async () => {
    const identify = vi.fn()
    const auth = { isLoaded: false, userId: null as string | null }
    vi.doMock('@/lib/clerk', () => ({ CLERK_ENABLED: true, CLERK_PUBLISHABLE_KEY: 'pk_test_123', CLERK_PROXY_URL: undefined }))
    vi.doMock('@/lib/analytics', () => ({ identify }))
    vi.doMock('@clerk/clerk-react', () => ({
      ClerkProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
      useAuth: () => auth,
    }))
    const { ClerkShell } = await import('../clerkProvider')
    const page = () => <ClerkShell><main>Trips</main></ClerkShell>
    const { rerender } = render(page())
    expect(identify).not.toHaveBeenCalled()

    auth.isLoaded = true
    auth.userId = 'user_123'
    rerender(page())
    expect(identify).toHaveBeenLastCalledWith('user_123')

    auth.userId = null
    rerender(page())
    expect(identify).toHaveBeenLastCalledWith(null)
  })
})
