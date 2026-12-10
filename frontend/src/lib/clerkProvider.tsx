import { useEffect, type ReactNode } from 'react'
import { ClerkProvider, useAuth } from '@clerk/clerk-react'
import { identify } from './analytics'
import { CLERK_PROXY_URL, CLERK_PUBLISHABLE_KEY } from './clerk'

/**
 * Clerk's provider, for the routes that sign in (AppRoutes' `AuthRoutes`).
 * Its own chunk: Lim, the lab and the 404 never download Clerk or its script.
 */
export function ClerkShell({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      proxyUrl={CLERK_PROXY_URL}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      afterSignOutUrl="/breathwork"
    >
      <AnalyticsIdentity />
      {children}
    </ClerkProvider>
  )
}

/** Ties analytics to the signed-in Clerk user (the id only), and forgets them after sign-out. */
function AnalyticsIdentity() {
  const { isLoaded, userId } = useAuth()
  useEffect(() => {
    if (isLoaded) identify(userId ?? null)
  }, [isLoaded, userId])
  return null
}
