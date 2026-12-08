import { afterEach, describe, expect, it, vi } from 'vitest'
import { claimClerkLoadFailures, clerkScriptFailed, isClerkLoadFailure, onClerkScriptFailed } from '../authShell'
import { reportClientEvent } from '../telemetry'

vi.mock('../telemetry', async (original) => ({
  ...(await original<typeof import('../telemetry')>()),
  reportClientEvent: vi.fn(),
}))

/** What @clerk/shared's loadClerkJsScript leaves unhandled when clerk.browser.js does not arrive. */
const clerkScriptError = () =>
  Object.assign(
    new Error(
      'Clerk: Failed to load Clerk, failed to load script: https://anthonyl.im/__clerk/npm/@clerk/clerk-js@5/dist/clerk.browser.js (code="failed_to_load_clerk_js")',
    ),
    { code: 'failed_to_load_clerk_js' },
  )

function rejection(reason: unknown): Event {
  const event = new Event('unhandledrejection', { cancelable: true })
  Object.defineProperty(event, 'reason', { value: reason })
  return event
}

const listeners: Array<(event: Event) => void> = []
function listen(listener: (event: Event) => void) {
  listeners.push(listener)
  window.addEventListener('unhandledrejection', listener)
}

afterEach(() => {
  for (const listener of listeners.splice(0)) window.removeEventListener('unhandledrejection', listener)
  vi.mocked(reportClientEvent).mockClear()
})

describe('isClerkLoadFailure', () => {
  it("knows Clerk's script-load codes and nothing else", () => {
    expect(isClerkLoadFailure(clerkScriptError())).toBe(true)
    expect(isClerkLoadFailure({ code: 'failed_to_load_clerk_js_timeout' })).toBe(true)
    expect(isClerkLoadFailure(new TypeError('Failed to fetch'))).toBe(false)
    expect(isClerkLoadFailure({ code: 42 })).toBe(false)
    expect(isClerkLoadFailure('failed_to_load_clerk_js')).toBe(false)
    expect(isClerkLoadFailure(null)).toBe(false)
  })
})

describe('claimClerkLoadFailures', () => {
  it('reports a failed Clerk script by name, and keeps it from the unhandled-rejection reporter after it', () => {
    claimClerkLoadFailures(window)
    // Stands in for installErrorReporting, which main.tsx installs after the claim.
    const genericReporter = vi.fn()
    listen(genericReporter)
    const heard = vi.fn()
    const stop = onClerkScriptFailed(heard)

    const event = rejection(clerkScriptError())
    window.dispatchEvent(event)

    expect(genericReporter).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
    expect(reportClientEvent).toHaveBeenCalledWith('auth_script_failed', expect.stringContaining('Failed to load Clerk'), {
      code: 'failed_to_load_clerk_js',
    })
    expect(clerkScriptFailed()).toBe(true)
    expect(heard).toHaveBeenCalledTimes(1)

    // A second attempt failing the same way is claimed, not reported again.
    window.dispatchEvent(rejection(clerkScriptError()))
    expect(reportClientEvent).toHaveBeenCalledTimes(1)
    expect(genericReporter).not.toHaveBeenCalled()
    stop()
  })

  it('leaves every other rejection to the reporters after it', () => {
    claimClerkLoadFailures(window)
    const genericReporter = vi.fn()
    listen(genericReporter)
    const event = rejection(new TypeError('Failed to fetch'))
    window.dispatchEvent(event)
    expect(genericReporter).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(false)
    expect(reportClientEvent).not.toHaveBeenCalled()
  })
})
