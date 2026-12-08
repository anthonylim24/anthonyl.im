import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  cleanup()
  vi.resetModules()
  vi.doUnmock('@/lib/clerk')
  vi.doUnmock('@clerk/clerk-react')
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
})
