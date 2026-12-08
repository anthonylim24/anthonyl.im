// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import {
  DEFAULT_SETTINGS_STATE,
  SETTINGS_STORAGE_VERSION,
  migratePersistedSettingsState,
  useSettingsStore,
} from '../settingsStore'

describe('settingsStore', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      theme: 'light',
      soundEnabled: true,
      soundVolume: 0.3,
      hapticsEnabled: true,
    })
  })

  it('starts a first run following the system theme', () => {
    expect(DEFAULT_SETTINGS_STATE.theme).toBe('system')
    expect(migratePersistedSettingsState({}).theme).toBe('system')
  })

  it('keeps a theme saved before the system default exactly as it was', () => {
    for (const theme of ['light', 'dark'] as const) {
      const saved = { theme, soundEnabled: true, soundVolume: 0.3, hapticsEnabled: true, soundscape: 'off', voiceGuidance: false, updatedAt: 0 }
      expect(migratePersistedSettingsState(saved)).toEqual(saved)
    }
    expect(migratePersistedSettingsState({ theme: 'system' }).theme).toBe('system')
    expect(migratePersistedSettingsState({ theme: 'sepia' }).theme).toBe('system')
  })

  it('setTheme toggles between dark and light', () => {
    const { setTheme } = useSettingsStore.getState()

    setTheme('dark')
    expect(useSettingsStore.getState().theme).toBe('dark')

    setTheme('light')
    expect(useSettingsStore.getState().theme).toBe('light')
  })

  it('versions and migrates persisted settings state', () => {
    expect(SETTINGS_STORAGE_VERSION).toBeGreaterThan(0)
    expect(migratePersistedSettingsState({
      theme: 'dark',
      soundEnabled: false,
      soundVolume: 2,
    })).toEqual({
      ...DEFAULT_SETTINGS_STATE,
      theme: 'dark',
      soundEnabled: false,
      soundVolume: 1,
    })
    const fallback = migratePersistedSettingsState(null)
    expect(fallback).toEqual(DEFAULT_SETTINGS_STATE)
    expect(fallback).not.toBe(DEFAULT_SETTINGS_STATE)
  })
})
