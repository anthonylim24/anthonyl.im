import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom'
import { useFavicon } from '../useFavicon'

function FaviconProbe({ onNavigate }: { onNavigate?: (navigate: NavigateFunction) => void }) {
  useFavicon()
  const navigate = useNavigate()
  onNavigate?.(navigate)
  return null
}

const icons = () =>
  ["link[rel='icon'][type='image/svg+xml']", "link[rel='icon'][type='image/png']", "link[rel='apple-touch-icon']"].map(
    (selector) => document.head.querySelector(selector)?.getAttribute('href'),
  )

function setRouteHead(favicon = '/favicon-chat.svg') {
  document.head.innerHTML = `
    <link rel="icon" type="image/svg+xml" href="${favicon}" />
    <meta name="theme-color" content="#F5F2ED" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#F5F2ED" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#171613" />
  `
}

const initialHead = document.head.innerHTML

afterEach(() => {
  document.head.innerHTML = initialHead
})

describe('useFavicon', () => {
  it('uses the BreathFlow favicon on breathwork routes', async () => {
    setRouteHead()

    render(
      <MemoryRouter initialEntries={['/breathwork/progress']}>
        <FaviconProbe />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(
        document
          .querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]')
          ?.getAttribute('href'),
      ).toBe('/favicon-breath.svg')
    })
  })

  it('uses the default favicon outside BreathFlow', async () => {
    setRouteHead('/favicon-breath.svg')

    render(
      <MemoryRouter initialEntries={['/']}>
        <FaviconProbe />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(
        document
          .querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]')
          ?.getAttribute('href'),
      ).toBe('/favicon-chat.svg')
    })
  })

  it('sets all three icons on a client-side move between Trips and another app, both ways', async () => {
    document.head.innerHTML = `
      <link rel="icon" type="image/svg+xml" href="/favicon-trips.svg" />
      <link rel="icon" type="image/png" sizes="192x192" href="/icons/trips-192.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-trips.png" />
    `
    let navigate: NavigateFunction = () => {}
    render(
      <MemoryRouter initialEntries={['/trips']}>
        <FaviconProbe onNavigate={(next) => (navigate = next)} />
      </MemoryRouter>,
    )

    await act(() => navigate('/lab'))
    expect(icons()).toEqual(['/favicon-lim.svg', '/icons/breathflow-192.png', '/apple-touch-icon.png'])

    await act(() => navigate('/trips/tokyo-2026'))
    expect(icons()).toEqual(['/favicon-trips.svg', '/icons/trips-192.png', '/apple-touch-icon-trips.png'])

    await act(() => navigate('/littlebite'))
    expect(icons()).toEqual(['/favicon-littlebite.svg', '/icons/littlebite-192.png', '/apple-touch-icon-littlebite.png'])
  })
})
