import { useAuth, useUser } from '@clerk/clerk-react'
import { CLERK_ENABLED } from './clerk'

/**
 * Frontend dev-bearer escape hatch. When the build is made with
 * `VITE_DEV_BEARER` set, the `useGetToken` hook hands out that bearer
 * instead of going through Clerk. The backend's `IG_DEV_BEARER` env var
 * must be set to the same value — the existing clerkAuth middleware
 * accepts any token matching IG_DEV_BEARER as a real authed request
 * with userId = IG_DEV_USER_ID (default "dev-user").
 *
 * Dev bearer takes precedence over Clerk when both are configured, so
 * automated testing can short-circuit interactive sign-in without
 * touching the Clerk env vars. Keep VITE_DEV_BEARER unset (and
 * IG_DEV_BEARER unset on the server) in production deploys.
 */
const DEV_BEARER: string | null =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_DEV_BEARER) || null

/**
 * Safe Clerk JWT-fetcher hook.
 *
 * Resolution order:
 *   1. `VITE_DEV_BEARER` set → return that bearer (dev/test escape hatch)
 *   2. Clerk enabled → real `useAuth().getToken`
 *   3. Neither → no-op that resolves to `null`
 *
 * Calling `useAuth()` outside a `<ClerkProvider>` throws synchronously
 * during render. `CLERK_ENABLED` is a module-level constant derived from
 * a Vite env var at build time, so the conditional hook order is stable
 * across renders (React's rules-of-hooks invariant holds).
 */
export function useGetToken(): () => Promise<string | null> {
  if (DEV_BEARER) {
    return devGetToken
  }
  if (!CLERK_ENABLED) {
    return noopGetToken
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useAuth().getToken
}

/** True once Clerk has finished hydrating (or auth is not in play).
 *  Use as an effect dependency so the first authed fetch retries after sign-in. */
export function useAuthReady(): boolean {
  if (DEV_BEARER || !CLERK_ENABLED) return true
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useAuth().isLoaded
}

export const DEV_USER_STORAGE_KEY = 'trips:dev-user'
const DEV_USER_ID_RE = /^dev-[a-zA-Z0-9_-]{1,60}$/

let lastDevUserRaw: string | null = null
let lastDevUser: { id: string; name: string | null } | null = null

function readDevUser(): { id: string; name: string | null } | null {
  if (!DEV_BEARER || typeof sessionStorage === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(DEV_USER_STORAGE_KEY)
    if (!raw) {
      lastDevUserRaw = null
      lastDevUser = null
      return null
    }
    if (raw === lastDevUserRaw) return lastDevUser
    const parsed = JSON.parse(raw) as { id?: unknown; name?: unknown }
    if (typeof parsed.id !== 'string' || !DEV_USER_ID_RE.test(parsed.id)) return null
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : null
    lastDevUserRaw = raw
    lastDevUser = { id: parsed.id, name }
    return lastDevUser
  } catch {
    return null
  }
}

/** The signed-in user's id and display name, or nulls when auth is not in
 *  play (dev bearer without a dev persona / Clerk disabled) or still hydrating. */
export function useViewer(): { id: string | null; name: string | null } {
  if (DEV_BEARER) return readDevUser() ?? NO_VIEWER
  if (!CLERK_ENABLED) return NO_VIEWER
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const { user } = useUser()
  if (!user) return NO_VIEWER
  return { id: user.id, name: user.fullName || user.firstName || user.username || null }
}

const NO_VIEWER = { id: null, name: null }
const noopGetToken = async (): Promise<string | null> => null
const devGetToken = async (): Promise<string | null> => {
  const user = readDevUser()
  return user ? `${DEV_BEARER}:${user.id}` : DEV_BEARER
}

