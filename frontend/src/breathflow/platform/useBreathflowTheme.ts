import { useEffect, useSyncExternalStore } from 'react'
import { useSettingsStore, type ThemePreference } from '@/stores/settingsStore'
import { syncThemeColor } from '@/lib/themeColor'

/** The paper (`--bw-canvas` in index.css) for the browser chrome, so the toolbar meets the page without a seam. */
export const BREATHFLOW_THEME_COLORS = { light: '#F7F1E6', dark: '#15161C' }

const DARK_QUERY = '(prefers-color-scheme: dark)'

function subscribeSystemDark(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined
  const mediaQuery = window.matchMedia(DARK_QUERY)
  mediaQuery.addEventListener('change', onChange)
  return () => mediaQuery.removeEventListener('change', onChange)
}

function systemDarkSnapshot(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(DARK_QUERY).matches
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): 'light' | 'dark' {
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
}

/** The paper actually showing: the choice made in Settings, else the system's, live. */
export function useResolvedBreathflowTheme(): 'light' | 'dark' {
  const preference = useSettingsStore((s) => s.theme)
  const systemDark = useSyncExternalStore(subscribeSystemDark, systemDarkSnapshot, () => false)
  return resolveTheme(preference, systemDark)
}

/** Applies the theme to <html> and paints the browser chrome. */
export function useBreathflowTheme() {
  const theme = useResolvedBreathflowTheme()
  const setTheme = useSettingsStore((s) => s.setTheme)

  useEffect(() => {
    const root = window.document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    syncThemeColor(theme, BREATHFLOW_THEME_COLORS)

    return () => {
      root.classList.remove('dark')
    }
  }, [theme])

  return { theme, setTheme }
}
