import { afterEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({
  initPostHog: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
}))
vi.mock('../posthogClient', () => client)

afterEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
})

function idleWindow() {
  const requestIdleCallback = vi.fn<(start: () => void, options: IdleRequestOptions) => number>()
  return { requestIdleCallback, target: { requestIdleCallback } as unknown as Window }
}
const config = { key: 'phc_x', apiHost: 'https://anthonyl.im/_lens' }

describe('analytics before and after the SDK loads', () => {
  it('sends nothing, and loads nothing, when PostHog is off', async () => {
    const analytics = await import('../analytics')
    const { routeCommitted } = await import('../routeCommit')
    const { requestIdleCallback, target } = idleWindow()
    analytics.installAnalytics(target, null)
    routeCommitted('/')
    analytics.track('trip_joined', {})
    analytics.identify('user_1')
    await vi.dynamicImportSettled()
    expect(requestIdleCallback).not.toHaveBeenCalled()
    expect(client.initPostHog).not.toHaveBeenCalled()
    expect(client.capture).not.toHaveBeenCalled()
  })

  it('delivers what was tracked before the SDK arrived, with only the latest identity', async () => {
    const analytics = await import('../analytics')
    const { routeCommitted } = await import('../routeCommit')
    const { requestIdleCallback, target } = idleWindow()
    analytics.installAnalytics(target, config)
    analytics.track('lim_question_asked', {})
    analytics.identify('user_1')
    routeCommitted('/')
    analytics.identify(null)
    requestIdleCallback.mock.calls[0][0]()
    await vi.waitFor(() => expect(client.initPostHog).toHaveBeenCalledWith(config))
    expect(client.capture).toHaveBeenCalledWith('lim_question_asked', {})
    expect(client.identify).toHaveBeenCalledTimes(1)
    expect(client.identify).toHaveBeenCalledWith(null)

    analytics.track('trip_created', { destinations: 2, ai_draft: true })
    expect(client.capture).toHaveBeenLastCalledWith('trip_created', { destinations: 2, ai_draft: true })
  })

  it('waits for the first committed route and idle before fetching the SDK', async () => {
    const analytics = await import('../analytics')
    const { routeCommitted } = await import('../routeCommit')
    const { requestIdleCallback, target } = idleWindow()
    analytics.installAnalytics(target, config)
    expect(requestIdleCallback).not.toHaveBeenCalled()
    routeCommitted('/')
    routeCommitted('/lab')
    await vi.dynamicImportSettled()
    expect(client.initPostHog).not.toHaveBeenCalled()
    expect(requestIdleCallback).toHaveBeenCalledExactlyOnceWith(expect.any(Function), { timeout: 10_000 })
    requestIdleCallback.mock.calls[0][0]()
    await vi.waitFor(() => expect(client.initPostHog).toHaveBeenCalledTimes(1))
  })

  it('uses a delayed timer after commit without requestIdleCallback', async () => {
    const analytics = await import('../analytics')
    const { routeCommitted } = await import('../routeCommit')
    const setTimeout = vi.fn()
    analytics.installAnalytics({ setTimeout } as unknown as Window, config)
    expect(setTimeout).not.toHaveBeenCalled()
    routeCommitted('/')
    expect(setTimeout).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 3_000)
    setTimeout.mock.calls[0][0]()
    await vi.waitFor(() => expect(client.initPostHog).toHaveBeenCalledWith(config))
  })
})
