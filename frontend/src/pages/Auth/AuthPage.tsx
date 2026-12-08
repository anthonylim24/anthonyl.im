import { SignIn, SignUp, useAuth } from '@clerk/clerk-react'
import { Navigate } from 'react-router-dom'
import { useAuthStall } from '@/lib/authStall'
import { BootHold } from '@/lib/bootScreen'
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

export function AuthPage({ mode }: { mode: AuthMode }) {
  if (!CLERK_ENABLED) return <Navigate to="/" replace />
  return <AuthForm mode={mode} />
}

function AuthForm({ mode }: { mode: AuthMode }) {
  const { isLoaded } = useAuth()
  // A sign-in service the network blocks would hold the boot screen for ever:
  // report what is in the way, and reload once everything answers again.
  useAuthStall(isLoaded, false)
  const Form = modes[mode]
  return (
    <main {...sx(authPage.shell, 'trips')}>
      {!isLoaded && <BootHold world="auth" step="auth" />}
      <Form />
    </main>
  )
}
