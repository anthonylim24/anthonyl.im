import { afterEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({
  initPostHog: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  routeChanged: vi.fn(),
}))
vi.mock('../posthogClient', () => client)

afterEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
})

const loadedWindow = () => ({ document: { readyState: 'complete' }, addEventListener: vi.fn() }) as unknown as Window
const config = { key: 'phc_x', apiHost: 'https://anthonyl.im/_lens' }

describe('analytics before and after the SDK loads', () => {
  it('sends nothing, and loads nothing, when PostHog is off', async () => {
    const analytics = await import('../analytics')
    analytics.installAnalytics(loadedWindow(), null)
    analytics.track('trip_joined', {})
    analytics.identify('user_1')
    await vi.dynamicImportSettled()
    expect(client.initPostHog).not.toHaveBeenCalled()
    expect(client.capture).not.toHaveBeenCalled()
  })

  it('delivers what was tracked before the SDK arrived, with only the latest identity', async () => {
    const analytics = await import('../analytics')
    analytics.installAnalytics(loadedWindow(), config)
    analytics.track('lim_question_asked', {})
    analytics.identify('user_1')
    analytics.identify(null)
    await vi.waitFor(() => expect(client.initPostHog).toHaveBeenCalledWith(config))
    expect(client.capture).toHaveBeenCalledWith('lim_question_asked', {})
    expect(client.identify).toHaveBeenCalledTimes(1)
    expect(client.identify).toHaveBeenCalledWith(null)

    analytics.track('trip_created', { destinations: 2, ai_draft: true })
    expect(client.capture).toHaveBeenLastCalledWith('trip_created', { destinations: 2, ai_draft: true })
  })

  it('waits for the page to load before fetching the SDK', async () => {
    const analytics = await import('../analytics')
    const target = { document: { readyState: 'loading' }, addEventListener: vi.fn() } as unknown as Window
    analytics.installAnalytics(target, config)
    await vi.dynamicImportSettled()
    expect(client.initPostHog).not.toHaveBeenCalled()
    expect(target.addEventListener).toHaveBeenCalledWith('load', expect.any(Function), { once: true })
  })
})
