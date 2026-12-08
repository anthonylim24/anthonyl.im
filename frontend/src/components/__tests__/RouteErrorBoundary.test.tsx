import { lazy, Suspense } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { Guarded } from '../../AppRoutes'
import { RouteErrorBoundary } from '../RouteErrorBoundary'

function Bomb({ message = 'kaboom' }: { message?: string }): null {
  throw new Error(message)
}

describe('RouteErrorBoundary', () => {
  const originalLocation = window.location

  // The boundary intentionally calls console.error on catch — silence it in
  // tests so the suite output stays readable while still letting us assert
  // the spy fired.
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    // Belt + suspenders: a failed assertion in the reload-button test would
    // skip its inline restore, leaving subsequent tests staring at a stubbed
    // `window.location`. Always reset here.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
  })

  it('renders children when no error is thrown', () => {
    render(
      <RouteErrorBoundary app="trips">
        <p>itinerary</p>
      </RouteErrorBoundary>,
    )
    expect(screen.getByText('itinerary')).toBeTruthy()
  })

  it('renders the Trips recovery surface when a descendant throws', () => {
    render(
      <RouteErrorBoundary app="trips">
        <Bomb />
      </RouteErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(
      screen.getByText(/Something went wrong loading the trip planner\./),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy()
  })

  it("adds its heading's serif, which only Trips' font sheet carries", () => {
    const loadFonts = vi.fn()
    window.__loadFonts = loadFonts
    render(
      <RouteErrorBoundary app="chatbot">
        <Bomb />
      </RouteErrorBoundary>,
    )
    expect(loadFonts).toHaveBeenCalledWith('serif')
    delete window.__loadFonts
  })

  it('picks the right heading per app variant', () => {
    render(
      <RouteErrorBoundary app="breathwork">
        <Bomb />
      </RouteErrorBoundary>,
    )
    expect(
      screen.getByText(/Couldn't load BreathFlow\./),
    ).toBeTruthy()
  })

  it('reload button calls window.location.reload', () => {
    const reloadSpy = vi.fn()
    // window.location.reload is read-only — replace the whole `location`
    // for the test, then restore in afterEach via vi.restoreAllMocks.
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, reload: reloadSpy },
    })

    render(
      <RouteErrorBoundary app="trips">
        <Bomb />
      </RouteErrorBoundary>,
    )

    fireEvent.click(screen.getByRole('button', { name: /reload/i }))
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    Object.defineProperty(window, 'location', { configurable: true, value: original })
  })

  it('catches a lazy chunk-load rejection when Suspense is nested INSIDE the boundary', async () => {
    // Simulates a failed dynamic import (e.g., a hashed asset that 404s
    // because the user is on a stale service-worker bundle). With Suspense
    // nested inside the boundary, the rejection propagates here instead of
    // crashing past every boundary above it.
    const Broken = lazy(() => Promise.reject(new Error('chunk load failed')))
    render(
      <RouteErrorBoundary app="trips">
        <Suspense fallback={<span>loading</span>}>
          <Broken />
        </Suspense>
      </RouteErrorBoundary>,
    )
    await waitFor(() => {
      expect(
        screen.getByText(/Something went wrong loading the trip planner\./),
      ).toBeTruthy()
    })
  })

  it('reloads once into the new build when a lazy chunk is gone, then shows the fallback', () => {
    sessionStorage.clear()
    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } })
    const stale = 'Failed to fetch dynamically imported module: https://x/assets/TripWorkspace-old.js'

    const first = render(
      <RouteErrorBoundary app="trips">
        <Bomb message={stale} />
      </RouteErrorBoundary>,
    )
    expect(reload).toHaveBeenCalledTimes(1)
    first.unmount()

    // Still broken straight after the reload: no loop, the fallback stays.
    render(
      <RouteErrorBoundary app="trips">
        <Bomb message={stale} />
      </RouteErrorBoundary>,
    )
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  })

  it('does not reload for an ordinary render error', () => {
    sessionStorage.clear()
    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } })
    render(
      <RouteErrorBoundary app="trips">
        <Bomb />
      </RouteErrorBoundary>,
    )
    expect(reload).not.toHaveBeenCalled()
  })

  it('clears the error when its reset key changes, and only then', () => {
    const { rerender } = render(
      <RouteErrorBoundary app="chatbot" resetKey="a">
        <Bomb />
      </RouteErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeTruthy()

    rerender(
      <RouteErrorBoundary app="chatbot" resetKey="a">
        <p>fine</p>
      </RouteErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeTruthy()

    rerender(
      <RouteErrorBoundary app="chatbot" resetKey="b">
        <p>fine</p>
      </RouteErrorBoundary>,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('fine')).toBeTruthy()
  })

  it('shows the route you navigate back to after another route crashed', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Link to="/">home</Link>
        <Link to="/broken">broken</Link>
        <Routes>
          <Route path="/" element={<Guarded app="chatbot" fallback={null}><p>home page</p></Guarded>} />
          <Route path="/broken" element={<Guarded app="chatbot" fallback={null}><Bomb /></Guarded>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('home page')).toBeTruthy()

    fireEvent.click(screen.getByRole('link', { name: 'broken' }))
    expect(screen.getByRole('alert')).toBeTruthy()

    fireEvent.click(screen.getByRole('link', { name: 'home' }))
    await waitFor(() => expect(screen.getByText('home page')).toBeTruthy())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
