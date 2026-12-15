import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getInitialProgressState, useGamificationStore } from '@/stores/gamificationStore'
import { useHistoryStore } from '@/stores/historyStore'
import { HomePage } from '../HomePage'

vi.mock('@/three/canRender3D', () => ({ canRender3D: () => new Promise<boolean>(() => {}) }))

function renderHome() {
  return render(<MemoryRouter><HomePage /></MemoryRouter>)
}

describe('HomePage', () => {
  beforeEach(() => {
    localStorage.clear()
    useHistoryStore.getState().clearHistory()
    useGamificationStore.setState(getInitialProgressState())
    // Fix "now" at 2pm so the default goal is Calm and greeting is stable.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 7, 14, 14, 0, 0))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the home controls without waiting for the live scene', () => {
    renderHome()
    expect(screen.getByRole('link', { name: /begin/i }).closest('[aria-busy="true"]')).toBeNull()
  })

  it('first run: greeting, five-minute promise, Begin → Cyclic Sighing autostart', () => {
    renderHome()
    expect(screen.getByRole('heading', { name: /good afternoon/i })).toBeInTheDocument()
    expect(screen.getByText(/About 5 minutes/)).toBeInTheDocument()

    const begin = screen.getByRole('link', { name: /begin/i })
    expect(begin).toHaveAttribute('href', expect.stringContaining('technique=cyclic_sighing'))
    expect(begin).toHaveAttribute('href', expect.stringContaining('rounds=30'))
    expect(begin).toHaveAttribute('href', expect.stringContaining('autostart=1'))
  })

  it('gives each technique card one tab stop, its link', () => {
    const { container } = renderHome()
    const cards = screen.getAllByRole('link').filter((link) => link.getAttribute('href') === `/breathwork/session?technique=box_breathing&rounds=19`)
    expect(cards.length).toBeGreaterThan(0)
    // No wrapper may add an unnamed stop around the link (motion's press gesture does on a bare div).
    const extraStops = [...container.querySelectorAll('[tabindex]')].filter((el) => el.getAttribute('tabindex') !== '-1' && !el.matches('a[href], button, input, select, textarea'))
    expect(extraStops).toEqual([])
  })

  it('returning user sees streak status instead of first-run copy', () => {
    useHistoryStore.getState().addSession({
      techniqueId: 'cyclic_sighing',
      date: new Date().toISOString(),
      durationSeconds: 300,
      rounds: 30,
      holdTimes: [],
      maxHoldTime: 0,
      avgHoldTime: 0,
    })

    renderHome()
    expect(screen.queryByText(/About 5 minutes/)).not.toBeInTheDocument()
    expect(screen.getByText(/1-day streak\. Practiced today\./)).toBeInTheDocument()
    expect(screen.getByText('Pick up where you left off')).toBeInTheDocument()
  })

  it('Sleep + Long tunes the recommendation to 4-7-8 with window-matched rounds', () => {
    renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Sleep' }))
    fireEvent.click(screen.getByRole('button', { name: /long · 8 min/i }))

    const card = screen.getByLabelText('Recommended session')
    expect(card).toHaveTextContent('4-7-8 Downshift')
    expect(card).toHaveTextContent('25 rounds')
    expect(screen.getByText(/About 8 minutes/)).toBeInTheDocument()
    for (const reset of screen.getAllByRole('link', { name: /Breathe now · 1 min/ })) {
      expect(reset).toHaveAttribute('href', expect.stringContaining('technique=cyclic_sighing&rounds=6&autostart=1'))
    }
  })

  it('shows the recovery notice when Perform is selected during the window', () => {
    useHistoryStore.getState().addSession({
      techniqueId: 'power_breathing',
      date: new Date().toISOString(),
      durationSeconds: 120,
      rounds: 30,
      holdTimes: [],
      maxHoldTime: 0,
      avgHoldTime: 0,
    })

    renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Perform' }))
    expect(screen.getByText('Recovery in progress')).toBeInTheDocument()
    // The blocked advanced protocols are not recommended.
    const card = screen.getByLabelText('Recommended session')
    expect(card).not.toHaveTextContent('Power Breathing')
    expect(card).not.toHaveTextContent('CO2 Tolerance Table')
  })

  it('lists all nine techniques in the catalog with safety flags on advanced ones', () => {
    renderHome()
    for (const name of [
      'Cyclic Sighing', 'Resonance Breathing', 'Diaphragmatic Reset', 'Extended Exhale',
      'Box Breathing', '4-7-8 Downshift', 'CO2 Tolerance Table', 'Pursed-Lip Recovery', 'Power Breathing',
    ]) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0)
    }
    expect(screen.getAllByText('Safety check').length).toBeGreaterThanOrEqual(2)
  })
})
