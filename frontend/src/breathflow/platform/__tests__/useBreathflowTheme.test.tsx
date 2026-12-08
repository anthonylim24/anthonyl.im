import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/clerk', () => ({ CLERK_PUBLISHABLE_KEY: '', CLERK_ENABLED: false }))
import { DEFAULT_SETTINGS_STATE, useSettingsStore } from '@/stores/settingsStore'
import { SettingsPage } from '../../pages/SettingsPage'
import { useBreathflowTheme } from '../useBreathflowTheme'

/** A `prefers-color-scheme` the test can flip, as a person changing their system setting would. */
function stubSystemScheme(dark: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    get matches() { return dark },
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', (media: string) => (media === query.media ? query : { matches: false, media, addEventListener() {}, removeEventListener() {} }))
  return {
    set(next: boolean) {
      dark = next
      for (const listener of listeners) listener()
    },
  }
}

beforeEach(() => {
  localStorage.clear()
  useSettingsStore.setState({ ...DEFAULT_SETTINGS_STATE })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.classList.remove('dark')
})

const isDark = () => document.documentElement.classList.contains('dark')

describe('BreathFlow theme', () => {
  it('follows the system dark setting on a first run, and keeps following it', () => {
    const system = stubSystemScheme(true)
    renderHook(() => useBreathflowTheme())
    expect(isDark()).toBe(true)

    act(() => system.set(false))
    expect(isDark()).toBe(false)
    act(() => system.set(true))
    expect(isDark()).toBe(true)
  })

  it('keeps an explicit choice over the system setting', () => {
    stubSystemScheme(true)
    useSettingsStore.setState({ theme: 'light' })
    renderHook(() => useBreathflowTheme())
    expect(isDark()).toBe(false)

    act(() => useSettingsStore.getState().setTheme('dark'))
    expect(isDark()).toBe(true)
  })

  it('has the Settings toggle read the paper that is showing, and makes a choice', () => {
    const system = stubSystemScheme(true)
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    const toggle = screen.getByRole('switch', { name: /dark theme/i })
    expect(toggle).toBeChecked()

    fireEvent.click(toggle)
    expect(useSettingsStore.getState().theme).toBe('light')
    expect(toggle).not.toBeChecked()
    // The choice holds when the system changes afterwards.
    act(() => system.set(false))
    act(() => system.set(true))
    expect(toggle).not.toBeChecked()
  })
})
