import { CLERK_ENABLED } from './clerk'
import { lazyRetry } from './lazyRetry'
import { routerBasename } from './routerBasename'
import { reportClientEvent } from './telemetry'

// Clerk's provider and the clerk-js script it loads, for the pages that sign
// in: BreathFlow (account and cloud sync), Trips and the sign-in pages. Lim,
// the lab and the 404 never pay for them. Moving between those pages keeps
// the one provider; leaving for another app unmounts it.
export const ClerkShell = lazyRetry(() =>
  import('./clerkProvider').then((module) => ({ default: module.ClerkShell })),
)

const AUTH_ADDRESS = /^\/(?:(?:breathwork|trips)(?:\/|$)|sign-(?:in|up)\/?$)/i

/** Whether the page at a browser path renders under Clerk's provider (main.tsx starts its chunk with the route's). */
export function routeUsesAuth(pathname: string): boolean {
  const base = routerBasename() ?? ''
  const inApp = pathname.toLowerCase().startsWith(base.toLowerCase()) ? pathname.slice(base.length) : pathname
  return CLERK_ENABLED && AUTH_ADDRESS.test(inApp || '/')
}

// The codes @clerk/shared gives a clerk.browser.js that did not load.
const LOAD_FAILURE = /^failed_to_load_clerk_js/

let scriptFailed = false
const scriptFailedListeners = new Set<() => void>()

/** Whether Clerk's script failed to load on this page. */
export const clerkScriptFailed = (): boolean => scriptFailed

/** Calls `listener` once Clerk's script has failed to load. Returns the unsubscribe. */
export function onClerkScriptFailed(listener: () => void): () => void {
  scriptFailedListeners.add(listener)
  return () => {
    scriptFailedListeners.delete(listener)
  }
}

export function isClerkLoadFailure(reason: unknown): boolean {
  if (typeof reason !== 'object' || reason === null) return false
  const { code } = reason as { code?: unknown }
  return typeof code === 'string' && LOAD_FAILURE.test(code)
}

/**
 * @clerk/shared rethrows a failed clerk.browser.js download inside a `.catch`
 * that nothing awaits, so a blocked script surfaces as an unhandled rejection
 * and no caller of ours can catch it. This claims that one rejection: it is
 * reported as `auth_script_failed` instead of `unhandled_rejection`, and the
 * sign-in gates (`useAuthStall`) hear at once instead of at the stall deadline.
 * Install it before `installErrorReporting`, whose listener it stops.
 */
export function claimClerkLoadFailures(target: Window = window): void {
  target.addEventListener('unhandledrejection', (event) => {
    if (!isClerkLoadFailure(event.reason)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (scriptFailed) return
    scriptFailed = true
    const { code, message } = event.reason as { code: string; message?: unknown }
    reportClientEvent('auth_script_failed', String(message ?? code), { code })
    for (const listener of scriptFailedListeners) listener()
  })
}
