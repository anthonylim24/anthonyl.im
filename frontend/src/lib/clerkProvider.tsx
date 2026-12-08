import type { ReactNode } from 'react'
import { ClerkProvider } from '@clerk/clerk-react'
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
      {children}
    </ClerkProvider>
  )
}
