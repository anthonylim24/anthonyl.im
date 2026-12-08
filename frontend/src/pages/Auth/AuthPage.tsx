import { Suspense } from 'react'
import { SignIn, SignUp, useAuth } from '@clerk/clerk-react'
import { Navigate } from 'react-router-dom'
import { OverlayBoundary } from '@/components/OverlayBoundary'
import { BootHold } from '@/lib/bootScreen'
import { lazyRetry } from '@/lib/lazyRetry'
import { CLERK_ENABLED } from '@/lib/clerk'
import { sx } from '@/styles/merge'
import { authPage } from '@/styles/chatbot.stylex'

// Clerk finishes Google sign-in at `<signInUrl>#/sso-callback`. Hosting these
// pages on our own origin keeps the whole flow off accounts.anthonyl.im,
// which some networks block.
const modes = {
  'sign-in': () => (
    <SignIn routing="hash" signUpUrl="/sign-up" fallbackRedirectUrl="/trips" signUpFallbackRedirectUrl="/trips" />
  ),
  'sign-up': () => (
    <SignUp routing="hash" signInUrl="/sign-in" fallbackRedirectUrl="/trips" signInFallbackRedirectUrl="/trips" />
  ),
}

export type AuthMode = keyof typeof modes

// A sign-in service the network blocks would hold the boot screen for ever.
// Loads beside the form, never in its way; if it cannot load, the boot
// screen's own "Reload" is still there.
const StallWatch = lazyRetry(() => import('./StallWatch').then((module) => ({ default: module.StallWatch })))
const ignoreWatchFailure = () => {}

export function AuthPage({ mode }: { mode: AuthMode }) {
  if (!CLERK_ENABLED) return <Navigate to="/" replace />
  return <AuthForm mode={mode} />
}

function AuthForm({ mode }: { mode: AuthMode }) {
  const { isLoaded } = useAuth()
  const Form = modes[mode]
  return (
    <main {...sx(authPage.shell, 'trips')}>
      {!isLoaded && <BootHold world="auth" step="auth" />}
      {!isLoaded && (
        <OverlayBoundary onError={ignoreWatchFailure}>
          <Suspense fallback={null}>
            <StallWatch />
          </Suspense>
        </OverlayBoundary>
      )}
      <Form />
    </main>
  )
}
