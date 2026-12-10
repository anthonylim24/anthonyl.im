// Clerk's provider wraps only the pages that sign in (audit F2): Lim, the lab
// and the 404 never import @clerk/clerk-react, so never load clerk-js either.
import { act, cleanup, render, screen } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const clerk = vi.hoisted(() => ({ imported: 0, mounted: 0, unmounted: 0 }))

vi.mock('@/lib/clerk', () => ({
  CLERK_ENABLED: true,
  CLERK_PUBLISHABLE_KEY: 'pk_test_123',
  CLERK_PROXY_URL: undefined,
}))

vi.mock('@clerk/clerk-react', () => {
  clerk.imported++
  return {
    ClerkProvider: ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        clerk.mounted++
        return () => {
          clerk.unmounted++
        }
      }, [])
      return <div data-testid="clerk-provider">{children}</div>
    },
    useAuth: () => ({ isLoaded: false, userId: null }),
  }
})

vi.mock('@/lib/routeChunks', () => {
  const page = (name: string, outlet = false) =>
    Object.assign(
      () => (
        <section>
          {name}
          {outlet && <Outlet />}
        </section>
      ),
      { preload: () => {}, prime: () => Promise.resolve() },
    )
  return {
    App: page('Lim'),
    Landing: page('Lab'),
    LittleBite: page('Little Bite'),
    AuthPage: page('Sign in'),
    BreathworkLayout: page('BreathFlow', true),
    Home: page('BreathFlow home'),
    Session: page('Session'),
    Progress: page('Progress'),
    Settings: page('Settings'),
    BreathworkNotFound: page('BreathFlow 404'),
    TripEditRedirect: page('Edit redirect'),
    TripsLayout: page('Trips', true),
    TripsIndex: page('Trips index'),
    TripCreate: page('Trip create'),
    TripWorkspace: page('Trip workspace'),
    TripJoin: page('Trip join'),
    SiteNotFound: page('Not found'),
    TripsNotFound: page('Trips 404'),
  }
})

const { AppRoutes } = await import('../AppRoutes')
const { routeUsesAuth } = await import('../lib/authShell')

function go(path: string) {
  act(() => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}

beforeEach(() => {
  clerk.imported = 0
  clerk.mounted = 0
  clerk.unmounted = 0
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('AuthRoutes', () => {
  it('renders Lim, the lab, Little Bite and the 404 without Clerk', async () => {
    for (const [path, text] of [
      ['/', 'Lim'],
      ['/lab', 'Lab'],
      ['/littlebite', 'Little Bite'],
      ['/nowhere', 'Not found'],
    ] as const) {
      window.history.replaceState(null, '', path)
      render(<AppRoutes />)
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.queryByTestId('clerk-provider')).not.toBeInTheDocument()
      cleanup()
    }
    expect(clerk.imported).toBe(0)
  })

  it('keeps one provider across the pages that sign in, and drops it for the others', async () => {
    window.history.replaceState(null, '', '/trips')
    render(<AppRoutes />)
    expect(await screen.findByText('Trips index')).toBeInTheDocument()
    expect(screen.getByTestId('clerk-provider')).toContainElement(screen.getByText('Trips index'))

    go('/breathwork')
    expect(await screen.findByText('BreathFlow home')).toBeInTheDocument()
    go('/sign-in')
    expect(await screen.findByText('Sign in')).toBeInTheDocument()
    expect(screen.getByTestId('clerk-provider')).toContainElement(screen.getByText('Sign in'))
    expect(clerk.mounted).toBe(1)
    expect(clerk.unmounted).toBe(0)

    go('/lab')
    expect(await screen.findByText('Lab')).toBeInTheDocument()
    expect(screen.queryByTestId('clerk-provider')).not.toBeInTheDocument()
    expect(clerk.unmounted).toBe(1)
  })

  it('still sends the retired Korea addresses to Trips', async () => {
    window.history.replaceState(null, '', '/trips/korea-2026/day/3')
    render(<AppRoutes />)
    expect(await screen.findByText('Trips index')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/trips')
  })
})

describe('routeUsesAuth', () => {
  it('names the addresses whose pages render under the provider, as the router matches them', () => {
    for (const path of ['/breathwork', '/Breathwork/settings', '/trips', '/trips/abc/day/2', '/sign-in', '/sign-up/']) {
      expect(routeUsesAuth(path)).toBe(true)
    }
    for (const path of ['/', '/lab', '/littlebite', '/labs', '/tripsfoo', '/sign-in/x', '/privacy', '/chatbot']) {
      expect(routeUsesAuth(path)).toBe(false)
    }
  })
})
