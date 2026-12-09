import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { SiteNotFound } from '../pages/SiteNotFound'
import { isMissingTripError } from '../pages/Trips/missingTrip'
import { TripsNotFound } from '../pages/Trips/TripsNotFound'

describe('not-found pages', () => {
  it('offers a way back from unknown site routes', () => {
    render(
      <MemoryRouter>
        <SiteNotFound />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'This page is not here.' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ask Anthony' })).toHaveAttribute('href', '/')
  })

  it('names itself in the tab and as the main content (WCAG 2.4.2)', () => {
    document.title = "Lim — Ask Anthony Lim's AI"
    const view = render(
      <MemoryRouter>
        <SiteNotFound />
      </MemoryRouter>,
    )
    expect(document.title).toBe('Page not found · anthonyl.im')
    expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: 'This page is not here.' }))
    view.unmount()
    expect(document.title).toBe("Lim — Ask Anthony Lim's AI")
  })

  it('keeps unknown trip routes inside the planner', () => {
    render(
      <MemoryRouter>
        <TripsNotFound />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Here be dragons.' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to all trips' })).toHaveAttribute('href', '/trips')
  })

  it('treats API trip-not-found as a missing document, not a network failure', () => {
    expect(isMissingTripError('trip not found')).toBe(true)
    expect(isMissingTripError('HTTP 502')).toBe(false)
  })
})
