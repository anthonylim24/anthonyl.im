import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RouteChangeSignal } from '../AppRoutes'
import { committedPath, onRouteCommitted, resetRouteCommit } from '../lib/routeCommit'

// Session Replay starts again after a private page only when this signal
// fires (lib/sentryReplayGate.ts), so it must not fire while the private
// page is still in the DOM, however long the next route's chunk takes.

/** Follow the link to the next route, as a visitor would. */
const go = () =>
  act(async () => {
    fireEvent.click(screen.getByText('go on'))
  })

/** A route whose chunk arrives when the test says so. */
function coldRoute() {
  let arrive!: () => void
  const chunk = new Promise<{ default: ComponentType }>((resolve) => {
    arrive = () => resolve({ default: () => <p>next page</p> })
  })
  return { Page: lazy(() => chunk), arrive }
}

function app(next: ReactNode) {
  return (
    <BrowserRouter>
      <Link to="/next">go on</Link>
      <RouteChangeSignal />
      <Suspense fallback={<p>first load</p>}>
        <Routes>
          <Route path="/sign-in" element={<p>private page</p>} />
          <Route path="/next" element={next} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

/** What the document held each time a commit was announced. */
function commits() {
  const seen: { pathname: string; privateOnScreen: boolean }[] = []
  onRouteCommitted((pathname) =>
    seen.push({ pathname, privateOnScreen: document.body.textContent.includes('private page') }),
  )
  return seen
}

beforeEach(() => {
  resetRouteCommit()
  window.history.replaceState(null, '', '/sign-in')
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('the route commit signal', () => {
  it('names the route the visit began on', () => {
    render(app(null))
    expect(committedPath()).toBe('/sign-in')
  })

  it('waits for a cold route that React keeps the last page up for', async () => {
    const { Page, arrive } = coldRoute()
    render(app(<Page />))
    const seen = commits()

    await go()
    // The address bar has moved; the private page is what the visitor sees.
    expect(window.location.pathname).toBe('/next')
    expect(screen.getByText('private page')).toBeTruthy()
    expect(committedPath()).toBe('/sign-in')
    expect(seen).toEqual([])

    await act(async () => {
      arrive()
    })
    expect(screen.getByText('next page')).toBeTruthy()
    expect(seen).toEqual([{ pathname: '/next', privateOnScreen: false }])
    expect(committedPath()).toBe('/next')
  })

  it('fires with the private page already gone when the next route shows its own fallback', async () => {
    const { Page, arrive } = coldRoute()
    render(
      app(
        <Suspense fallback={<p>loading next</p>}>
          <Page />
        </Suspense>,
      ),
    )
    const seen = commits()

    await go()
    expect(screen.getByText('loading next')).toBeTruthy()
    expect(seen).toEqual([{ pathname: '/next', privateOnScreen: false }])
    await act(async () => {
      arrive()
    })
    expect(seen).toHaveLength(1)
  })
})
