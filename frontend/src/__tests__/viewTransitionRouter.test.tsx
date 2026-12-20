import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Link, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ViewTransitionRouter } from '../lib/ViewTransitionRouter'

let reduce: boolean
let capture: ViewTransitionUpdateCallback
let snapshot: ReturnType<typeof vi.fn>

beforeEach(() => {
  reduce = false
  window.history.replaceState(null, '', '/preview/one')
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('matchMedia', () => ({
    matches: reduce,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  snapshot = vi.fn((update: ViewTransitionUpdateCallback) => {
    capture = update
    return {
      skipTransition: vi.fn(),
      ready: new Promise(() => {}),
      finished: new Promise(() => {}),
    }
  })
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: snapshot })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(document, 'startViewTransition')
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function app({ pair = true } = {}) {
  render(
    <ViewTransitionRouter basename="/preview">
      <Routes>
        <Route path="one" element={<>
          <Link to="/two">Next page</Link>
          <Link to="?tab=other#details">Show details</Link>
          <span data-route-origin="/one" data-route-preview="/two">Preview art</span>
          <span data-route-origin="/one" data-route-preview="/three">Other art</span>
        </>} />
        <Route path="two" element={
          <span data-route-origin={pair ? '/one' : undefined} data-route-detail="/two">Detail art</span>
        } />
      </Routes>
    </ViewTransitionRouter>,
  )
}

it('captures only the matching preview and waits for the destination to commit', async () => {
  app()
  fireEvent.click(screen.getByRole('link', { name: 'Next page' }))
  expect(window.location.pathname).toBe('/preview/two')
  expect(snapshot).toHaveBeenCalledTimes(1)
  const name = screen.getByText('Preview art').style.viewTransitionName
  expect(name).toBeTruthy()
  expect(screen.getByText('Other art').style.viewTransitionName).toBe('')

  let newContent: Promise<unknown>
  await act(async () => { newContent = Promise.resolve(capture()) })
  await newContent!
  expect(screen.getByText('Detail art').style.viewTransitionName).toBe(name)
})

it('does not animate search or hash changes on the same route', async () => {
  app()
  await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Show details' })))
  expect(window.location.search).toBe('?tab=other')
  expect(window.location.hash).toBe('#details')
  expect(snapshot).not.toHaveBeenCalled()
})

it('settles on the first commit when an unpreloaded route has no matching artwork', async () => {
  app({ pair: false })
  fireEvent.click(screen.getByRole('link', { name: 'Next page' }))
  const settled = vi.fn()
  await act(async () => { void Promise.resolve(capture()).then(settled) })
  expect(settled).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Detail art').style.viewTransitionName).toBe('')
  expect(snapshot.mock.results[0]?.value.skipTransition).not.toHaveBeenCalled()
})

it.each(['reduced motion', 'unsupported browser'])('navigates normally with %s', async (mode) => {
  if (mode === 'reduced motion') reduce = true
  else Reflect.deleteProperty(document, 'startViewTransition')
  app()
  await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Next page' })))
  expect(screen.getByText('Detail art')).toBeTruthy()
  expect(snapshot).not.toHaveBeenCalled()
})
