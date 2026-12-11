import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'

describe('safeAuth dev-bearer escape hatch', () => {
  const importMetaEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    vi.resetModules()
    // Reset any env state between tests
    delete importMetaEnv.VITE_DEV_BEARER
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns null token when Clerk disabled AND no dev bearer', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', '')
    const { useGetToken } = await import('../safeAuth')
    const getToken = useGetToken()
    await expect(getToken()).resolves.toBeNull()
  })

  test('returns dev bearer when Clerk disabled AND VITE_DEV_BEARER set', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', 'dev-test-token')
    const { useGetToken } = await import('../safeAuth')
    const getToken = useGetToken()
    await expect(getToken()).resolves.toBe('dev-test-token')
  })

  test('useAuthReady is true when Clerk is disabled or a dev bearer is set', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', '')
    const { useAuthReady } = await import('../safeAuth')
    expect(useAuthReady()).toBe(true)
  })

  test('uses sessionStorage dev persona when VITE_DEV_BEARER is set', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', 'dev-test-token')
    sessionStorage.setItem('trips:dev-user', JSON.stringify({ id: 'dev-editor-1', name: 'Mina' }))
    try {
      const { useGetToken, useViewer } = await import('../safeAuth')
      await expect(useGetToken()()).resolves.toBe('dev-test-token:dev-editor-1')
      expect(useViewer()).toEqual({ id: 'dev-editor-1', name: 'Mina' })
    } finally {
      sessionStorage.removeItem('trips:dev-user')
    }
  })

  test('ignores sessionStorage dev persona when VITE_DEV_BEARER is unset or id is invalid', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', '')
    sessionStorage.setItem('trips:dev-user', JSON.stringify({ id: 'dev-editor-1', name: 'Mina' }))
    try {
      const { useGetToken, useViewer } = await import('../safeAuth')
      await expect(useGetToken()()).resolves.toBeNull()
      expect(useViewer()).toEqual({ id: null, name: null })
    } finally {
      sessionStorage.removeItem('trips:dev-user')
    }

    vi.resetModules()
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', '')
    vi.stubEnv('VITE_DEV_BEARER', 'dev-test-token')
    sessionStorage.setItem('trips:dev-user', JSON.stringify({ id: 'user_2RealClerkId', name: 'Mina' }))
    try {
      const { useGetToken, useViewer } = await import('../safeAuth')
      await expect(useGetToken()()).resolves.toBe('dev-test-token')
      expect(useViewer()).toEqual({ id: null, name: null })
    } finally {
      sessionStorage.removeItem('trips:dev-user')
    }
  })
})
