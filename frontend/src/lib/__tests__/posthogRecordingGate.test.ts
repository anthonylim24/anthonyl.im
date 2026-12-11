import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const posthog = vi.hoisted(() => ({
  init: vi.fn(),
  register: vi.fn(),
  stopSessionRecording: vi.fn(),
  startSessionRecording: vi.fn(),
}))
vi.mock('posthog-js', () => ({ default: posthog }))

const TOKEN = 's3cr3t-invite-token'
const { pushState, replaceState } = history
/** The popstate listeners each fresh client adds, removed after its test. */
const listeners: [string, EventListenerOrEventListenerObject][] = []
const listen = window.addEventListener.bind(window)
const at = (path: string) => replaceState.call(history, {}, '', path)

/** A fresh client, started at `path`; returns the routeCommit module it listens to. */
async function startAt(path: string) {
  at(path)
  vi.resetModules()
  const routeCommit = await import('../routeCommit')
  const client = await import('../posthogClient')
  client.initPostHog({ key: 'k', apiHost: 'https://x.test/_lens' })
  return routeCommit
}

const config = () => posthog.init.mock.calls[0]?.[1] as {
  disable_session_recording: boolean
  session_recording: { maskInputFn: (text: string, element?: HTMLElement) => string; maskInputOptions: Record<string, boolean> }
}

beforeEach(() => {
  for (const mock of Object.values(posthog)) mock.mockClear()
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
    listeners.push([type, listener])
    listen(type, listener)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  for (const [type, listener] of listeners.splice(0)) window.removeEventListener(type, listener)
  history.pushState = pushState
  history.replaceState = replaceState
  at('/')
})

describe('PostHog replay on invite and sign-in pages', () => {
  it('pauses when the address moves to an invite link, before the page is on screen, and resumes on the next ordinary route', async () => {
    const { routeCommitted } = await startAt('/trips/abc')
    expect(config().disable_session_recording).toBe(false)
    routeCommitted('/trips/abc')

    history.pushState({}, '', `/trips/join/${TOKEN}`)
    expect(posthog.stopSessionRecording).toHaveBeenCalledTimes(1)
    routeCommitted(`/trips/join/${TOKEN}`)

    // Joined: the address moves first, the invite page is still on screen.
    history.replaceState({}, '', '/trips/abc')
    expect(posthog.startSessionRecording).not.toHaveBeenCalled()
    routeCommitted('/trips/abc')
    expect(posthog.startSessionRecording).toHaveBeenCalledTimes(1)
    expect(posthog.startSessionRecording).toHaveBeenCalledWith()
    expect(posthog.stopSessionRecording).toHaveBeenCalledTimes(1)
  })

  it('pauses on Back to a sign-in step', async () => {
    const { routeCommitted } = await startAt('/breathwork')
    routeCommitted('/breathwork')
    at('/sign-in/factor-one')
    dispatchEvent(new PopStateEvent('popstate'))
    expect(posthog.stopSessionRecording).toHaveBeenCalledTimes(1)
  })

  it('starts paused on an invite page', async () => {
    const { routeCommitted } = await startAt(`/trips/join/${TOKEN}`)
    expect(config().disable_session_recording).toBe(true)
    routeCommitted(`/trips/join/${TOKEN}`)
    expect(posthog.startSessionRecording).not.toHaveBeenCalled()
    history.pushState({}, '', '/trips')
    routeCommitted('/trips')
    expect(posthog.startSessionRecording).toHaveBeenCalledTimes(1)
  })

  it('records every text input through the invite-token scrub', async () => {
    await startAt('/trips/abc')
    const { maskInputFn, maskInputOptions } = config().session_recording
    expect(maskInputOptions).toMatchObject({ text: true, textarea: true, url: true, password: true })
    const input = document.createElement('input')
    input.readOnly = true
    expect(maskInputFn(`https://anthonyl.im/trips/join/${TOKEN}`, input)).toBe('https://anthonyl.im/trips/join/[token]')
  })
})
